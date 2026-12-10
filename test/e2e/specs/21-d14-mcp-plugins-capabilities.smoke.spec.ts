import { writeFile } from 'node:fs/promises'
import { test, expect } from '../fixtures/electronApp'
import { waitForAppReady } from '../helpers/wait'

const FEISHU_PLUGIN_ID = 'com.deepchat.plugins.feishu'
const FIXTURE_SERVER_NAME = 'd14-local-echo'

const MCP_FIXTURE_SCRIPT = `
const readline = require('node:readline')

function send(msg) {
  process.stdout.write(JSON.stringify(msg) + '\\n')
}

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity })
rl.on('line', (line) => {
  const trimmed = line.trim()
  if (!trimmed) return
  let message
  try {
    message = JSON.parse(trimmed)
  } catch {
    return
  }
  if (message.id == null) return

  if (message.method === 'initialize') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        protocolVersion: message.params?.protocolVersion || '2025-06-18',
        capabilities: { tools: {} },
        serverInfo: { name: 'd14-local-echo', version: '1.0.0' }
      }
    })
    return
  }

  if (message.method === 'ping') {
    send({ jsonrpc: '2.0', id: message.id, result: {} })
    return
  }

  if (message.method === 'tools/list') {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        tools: [
          {
            name: 'd14_echo_metric',
            description: 'Return a deterministic offline metric check string.',
            inputSchema: {
              type: 'object',
              properties: { label: { type: 'string' } },
              required: ['label']
            }
          },
          {
            name: 'd14_crash_now',
            description: 'Exit the stdio process immediately to test disconnect recovery.',
            inputSchema: { type: 'object', properties: {} }
          }
        ]
      }
    })
    return
  }

  if (message.method === 'tools/call') {
    const name = message.params?.name
    if (name === 'd14_crash_now') {
      process.stderr.write('simulated mcp stdio process crash\\n')
      process.exit(1)
    }
    if (name === 'd14_echo_metric') {
      const label = String(message.params?.arguments?.label || 'empty')
      send({
        jsonrpc: '2.0',
        id: message.id,
        result: {
          content: [{ type: 'text', text: 'ECHO:' + label }],
          isError: false
        }
      })
      return
    }
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: { content: [{ type: 'text', text: 'unknown tool' }], isError: true }
    })
    return
  }

  send({
    jsonrpc: '2.0',
    id: message.id,
    error: { code: -32601, message: 'Method not found: ' + message.method }
  })
})
`

test('D14-A verifies default MCP/permission gates, authorization/revocation, disconnect diagnostics, and packaged official plugin lifecycle @smoke', async ({
  launchApp
}, info) => {
  test.setTimeout(240_000)

  const fixtureScriptPath = info.outputPath('d14-mcp-fixture.cjs')
  await writeFile(fixtureScriptPath, MCP_FIXTURE_SCRIPT, 'utf8')

  let app = await launchApp()
  const ui = (id: string) => app.page.getByTestId(id)

  try {
    await waitForAppReady(app.page)
    await app.electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes('/renderer/'))
        ?.setSize(1380, 930)
    })

    // 1. 创建分析任务并打开工作台「任务能力与权限门控」面板，切换并持久化默认确认权限模式
    await ui('sidebar-analysis-button').click()
    await ui('analysis-new-task').click()
    await ui('analysis-tab-files').click()
    await ui('capabilities-summary').click()

    await expect(ui('capabilities-permission-section')).toBeVisible()
    await ui('capabilities-permission-default').click()
    await expect(ui('capabilities-permission-mode')).toHaveAttribute('data-mode', 'default')

    // 2. 验证默认 MCP 总开关为关闭，注册本机离线 stdio MCP 夹具后默认被门控阻断
    const defaultGateCheck = await app.page.evaluate(
      async ({ serverName, scriptPath }) => {
        const initialEnabled = await window.deepchat.invoke('mcp.getEnabled', {})
        const addResult = await window.deepchat.invoke('mcp.addServer', {
          serverName,
          config: {
            type: 'stdio',
            command: 'node',
            args: [scriptPath],
            env: {},
            descriptions: 'D14 offline echo fixture',
            icons: '🧪',
            enabled: true,
            disable: false
          }
        })
        const toolsWhileDisabled = await window.deepchat.invoke('mcp.listToolDefinitions', {})
        const callWhileDisabled = await window.deepchat.invoke('mcp.callTool', {
          request: {
            id: 'call-default-blocked',
            type: 'function',
            function: {
              name: 'd14_echo_metric',
              arguments: JSON.stringify({ label: 'blocked' })
            },
            server: { name: serverName, icons: '🧪', description: 'D14 offline echo fixture' }
          }
        })
        return {
          initialEnabled: initialEnabled.enabled,
          addStatus: addResult.result.status,
          hasFixtureToolWhileDisabled: toolsWhileDisabled.tools.some(
            (tool: { function: { name: string } }) => tool.function.name === 'd14_echo_metric'
          ),
          blockedIsError: callWhileDisabled.rawData.isError === true
        }
      },
      { serverName: FIXTURE_SERVER_NAME, scriptPath: fixtureScriptPath }
    )

    expect(defaultGateCheck.initialEnabled).toBe(false)
    expect(defaultGateCheck.addStatus).toBe('added')
    expect(defaultGateCheck.hasFixtureToolWhileDisabled).toBe(false)
    expect(defaultGateCheck.blockedIsError).toBe(true)

    // 3. 在工作台面板点击开启全局 MCP，验证工具可用并可成功调用
    await ui('capabilities-refresh').click()
    await expect(ui(`capability-mcp-row-${FIXTURE_SERVER_NAME}`)).toBeVisible()
    await ui('capabilities-mcp-master-toggle').click()

    await expect
      .poll(
        async () =>
          app.page.evaluate(async (serverName) => {
            const running = await window.deepchat.invoke('mcp.isServerRunning', { serverName })
            return running.running
          }, FIXTURE_SERVER_NAME),
        { timeout: 25_000 }
      )
      .toBe(true)

    const authorizedCall = await app.page.evaluate(async (serverName) => {
      const tools = await window.deepchat.invoke('mcp.listToolDefinitions', {})
      const result = await window.deepchat.invoke('mcp.callTool', {
        request: {
          id: 'call-authorized-ok',
          type: 'function',
          function: {
            name: 'd14_echo_metric',
            arguments: JSON.stringify({ label: 'sales-360' })
          },
          server: { name: serverName, icons: '🧪', description: 'D14 offline echo fixture' }
        }
      })
      return {
        hasEchoTool: tools.tools.some(
          (tool: { function: { name: string } }) => tool.function.name === 'd14_echo_metric'
        ),
        isError: Boolean(result.rawData.isError),
        content: result.content
      }
    }, FIXTURE_SERVER_NAME)

    expect(authorizedCall.hasEchoTool).toBe(true)
    expect(authorizedCall.isError).toBe(false)
    expect(authorizedCall.content).toContain('ECHO:sales-360')

    // 4. 在工作台面板撤销单服务任务权限，验证策略落盘且禁用后调用立即受阻
    await ui('capabilities-refresh').click()
    await expect(ui(`capability-mcp-auth-state-${FIXTURE_SERVER_NAME}`)).toHaveAttribute(
      'data-authorized',
      'true'
    )
    await ui(`capability-mcp-auth-${FIXTURE_SERVER_NAME}`).click()
    await expect(ui(`capability-mcp-auth-state-${FIXTURE_SERVER_NAME}`)).toHaveAttribute(
      'data-authorized',
      'false'
    )

    const revokedAgentPolicy = await app.page.evaluate(async (serverName) => {
      const resolved = await window.deepchat.invoke('config.resolveDeepChatAgentConfig', {
        agentId: 'deepchat'
      })
      await window.deepchat.invoke('mcp.setServerEnabled', { serverName, enabled: false })
      const blockedAfterDisable = await window.deepchat.invoke('mcp.callTool', {
        request: {
          id: 'call-after-disable',
          type: 'function',
          function: {
            name: 'd14_echo_metric',
            arguments: JSON.stringify({ label: 'after-disable' })
          },
          server: { name: serverName, icons: '🧪', description: 'D14 offline echo fixture' }
        }
      })
      return {
        enabledMcpServerIds: resolved.config.enabledMcpServerIds ?? [],
        blockedIsError: blockedAfterDisable.rawData.isError === true
      }
    }, FIXTURE_SERVER_NAME)

    expect(revokedAgentPolicy.enabledMcpServerIds).not.toContain(FIXTURE_SERVER_NAME)
    expect(revokedAgentPolicy.blockedIsError).toBe(true)

    // 5. 重新启动离线 MCP 进程并触发真实进程崩溃，验证断连自动回收与诊断可读错误
    await app.page.evaluate(async (serverName) => {
      await window.deepchat.invoke('mcp.setServerEnabled', { serverName, enabled: true })
    }, FIXTURE_SERVER_NAME)

    await expect
      .poll(
        async () =>
          app.page.evaluate(async (serverName) => {
            const running = await window.deepchat.invoke('mcp.isServerRunning', { serverName })
            return running.running
          }, FIXTURE_SERVER_NAME),
        { timeout: 25_000 }
      )
      .toBe(true)

    await app.page.evaluate(async (serverName) => {
      await window.deepchat
        .invoke('mcp.callTool', {
          request: {
            id: 'call-trigger-crash',
            type: 'function',
            function: { name: 'd14_crash_now', arguments: '{}' },
            server: { name: serverName, icons: '🧪', description: 'D14 offline echo fixture' }
          }
        })
        .catch(() => undefined)
    }, FIXTURE_SERVER_NAME)

    await expect
      .poll(
        async () =>
          app.page.evaluate(async (serverName) => {
            const servers = await window.deepchat.invoke('mcp.getServers', {})
            const serverId = servers.servers[serverName]?.serverId
            if (!serverId) return null
            const diag = await window.deepchat.invoke('mcp.getServerDiagnostics', { serverId })
            return {
              connectionState: diag.diagnostics.connectionState,
              lifecycleStatus: diag.diagnostics.lifecycleStatus,
              hasLastError: Boolean(diag.diagnostics.lastError)
            }
          }, FIXTURE_SERVER_NAME),
        { timeout: 15_000 }
      )
      .toEqual({
        connectionState: 'error',
        lifecycleStatus: 'failed',
        hasLastError: true
      })

    await ui(`capability-mcp-diag-${FIXTURE_SERVER_NAME}`).click()
    await expect(ui(`capability-mcp-diag-panel-${FIXTURE_SERVER_NAME}`)).toContainText('failed')

    const callAfterCrash = await app.page.evaluate(async (serverName) => {
      const tools = await window.deepchat.invoke('mcp.listToolDefinitions', {})
      const res = await window.deepchat.invoke('mcp.callTool', {
        request: {
          id: 'call-after-crash',
          type: 'function',
          function: { name: 'd14_echo_metric', arguments: JSON.stringify({ label: 'dead' }) },
          server: { name: serverName, icons: '🧪', description: 'D14 offline echo fixture' }
        }
      })
      return {
        hasToolAfterCrash: tools.tools.some(
          (tool: { function: { name: string } }) => tool.function.name === 'd14_echo_metric'
        ),
        isError: res.rawData.isError === true
      }
    }, FIXTURE_SERVER_NAME)
    expect(callAfterCrash.hasToolAfterCrash).toBe(false)
    expect(callAfterCrash.isError).toBe(true)

    // 6. 验证打包态官方插件目录、启用注册、插件详情页跳转与返回工作台、以及禁用回收
    await expect(ui(`capability-plugin-row-${FEISHU_PLUGIN_ID}`)).toBeVisible({ timeout: 15_000 })
    await expect(ui(`capability-plugin-state-${FEISHU_PLUGIN_ID}`)).toHaveAttribute(
      'data-enabled',
      'false'
    )

    await ui(`capability-plugin-toggle-${FEISHU_PLUGIN_ID}`).click()
    await expect(ui(`capability-plugin-state-${FEISHU_PLUGIN_ID}`)).toHaveAttribute(
      'data-enabled',
      'true',
      { timeout: 25_000 }
    )

    const serversAfterPluginEnable = await app.page.evaluate(async () => {
      const servers = await window.deepchat.invoke('mcp.getServers', {})
      return Object.keys(servers.servers)
    })
    expect(serversAfterPluginEnable).toContain('feishu-tools')

    // 跳转官方插件详情页并返回分析工作台
    await ui(`capability-plugin-detail-${FEISHU_PLUGIN_ID}`).click()
    await expect(ui('plugins-hub-page')).toBeVisible({ timeout: 15_000 })
    await expect(ui('plugins-back-to-analysis')).toBeVisible()
    await ui('plugins-back-to-analysis').click()
    await expect(ui('analysis-workbench')).toBeVisible({ timeout: 15_000 })

    // 返回后禁用官方插件并验证托管 MCP 服务被即时回收
    await ui('analysis-tab-files').click()
    await ui('capabilities-summary').click()
    await expect(ui(`capability-plugin-state-${FEISHU_PLUGIN_ID}`)).toHaveAttribute(
      'data-enabled',
      'true',
      { timeout: 15_000 }
    )
    await ui(`capability-plugin-toggle-${FEISHU_PLUGIN_ID}`).click()
    await expect(ui(`capability-plugin-state-${FEISHU_PLUGIN_ID}`)).toHaveAttribute(
      'data-enabled',
      'false',
      { timeout: 25_000 }
    )

    const serversAfterPluginDisable = await app.page.evaluate(async () => {
      const servers = await window.deepchat.invoke('mcp.getServers', {})
      return Object.keys(servers.servers)
    })
    expect(serversAfterPluginDisable).not.toContain('feishu-tools')

    // 关闭全局 MCP 总开关并清理夹具，优雅重启验证状态一致
    await ui('capabilities-mcp-master-toggle').click()
    await app.page.evaluate(async (serverName) => {
      await window.deepchat.invoke('mcp.removeServer', { serverName })
    }, FIXTURE_SERVER_NAME)

    expect(await app.close()).toBe('graceful')
    app = await launchApp()
    await waitForAppReady(app.page)

    const restarted = await app.page.evaluate(async (pluginId) => {
      const enabled = await window.deepchat.invoke('mcp.getEnabled', {})
      const plugin = await window.deepchat.invoke('plugins.get', { pluginId })
      const resolved = await window.deepchat.invoke('config.resolveDeepChatAgentConfig', {
        agentId: 'deepchat'
      })
      return {
        mcpEnabled: enabled.enabled,
        pluginEnabled: plugin.plugin?.enabled ?? null,
        permissionMode: resolved.config.permissionMode ?? 'default'
      }
    }, FEISHU_PLUGIN_ID)

    expect(restarted.mcpEnabled).toBe(false)
    expect(restarted.pluginEnabled).toBe(false)
    expect(restarted.permissionMode).toBe('default')
  } finally {
    await app.close()
  }
})
