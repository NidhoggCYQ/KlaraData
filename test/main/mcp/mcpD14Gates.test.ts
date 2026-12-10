import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { MCPServerConfig, McpServerAuthStatus } from '@shared/types/mcp'

const mockClients = new Map<string, any>()

vi.mock('@modelcontextprotocol/sdk/client/index.js', () => ({
  Client: vi.fn()
}))

vi.mock('@modelcontextprotocol/sdk/client/stdio.js', () => ({
  StdioClientTransport: vi.fn(),
  getDefaultEnvironment: vi.fn(() => ({}))
}))

vi.mock('@modelcontextprotocol/sdk/client/sse.js', () => ({
  SSEClientTransport: vi.fn()
}))

vi.mock('@modelcontextprotocol/sdk/client/streamableHttp.js', () => ({
  StreamableHTTPClientTransport: vi.fn()
}))

vi.mock('@modelcontextprotocol/sdk/client/auth.js', () => ({
  UnauthorizedError: class UnauthorizedError extends Error {}
}))

vi.mock('@/platform/runtimeHelper', () => ({
  RuntimeHelper: {
    getInstance: () => ({
      initializeRuntimes: vi.fn(),
      expandPath: (input: string) => input,
      getDefaultPaths: () => [],
      getNodeRuntimePath: () => null,
      getUvRuntimePath: () => null
    })
  }
}))

vi.mock('@/toolchains/service', () => ({
  ToolchainService: {
    getInstance: () => ({
      rewriteCommand: (command: string, args: string[]) => ({ command, args }),
      resolve: () => ({ rootDir: null }),
      resolvedBinDirs: () => []
    })
  }
}))

import { ToolManager } from '../../../src/main/mcp/toolManager'
import { McpClient } from '../../../src/main/mcp/mcpClient'

function createToolManagerFixture(options?: {
  mcpEnabled?: boolean
  serverConfig?: Partial<MCPServerConfig>
  pluginOwned?: boolean
  pluginAvailable?: boolean
}) {
  let mcpEnabled = options?.mcpEnabled ?? true
  let serverConfig: MCPServerConfig = {
    type: 'stdio',
    command: 'node',
    args: ['fixture.mjs'],
    env: {},
    descriptions: 'Fixture MCP',
    icons: '🔧',
    enabled: true,
    disable: false,
    serverId: 'srv-fixture-1',
    configGeneration: 1,
    bindingHash: 'hash-1',
    ...options?.serverConfig
  }

  const liveClient = {
    serverName: 'fixture-mcp',
    serverConfig,
    isServerRunning: vi.fn(() => true),
    listTools: vi.fn().mockResolvedValue([
      {
        name: 'echo_metric',
        description: 'Echo a metric',
        inputSchema: { type: 'object', properties: { value: { type: 'string' } } }
      }
    ]),
    callTool: vi.fn().mockResolvedValue({
      content: [{ type: 'text', text: 'ok' }],
      isError: false
    })
  }

  const mcpSettings = {
    getMcpEnabled: vi.fn(async () => mcpEnabled),
    getMcpServers: vi.fn(async () => ({ 'fixture-mcp': serverConfig }))
  }

  const serverManager = {
    getRunningClients: vi.fn(async () => [liveClient]),
    getClient: vi.fn((name: string) => (name === 'fixture-mcp' ? liveClient : undefined)),
    clearServerLastError: vi.fn(),
    setServerLastError: vi.fn(),
    getServerLastError: vi.fn(() => undefined)
  }

  const agentSettings = {
    getAcpAgents: vi.fn(async () => []),
    getAgentMcpSelections: vi.fn(async () => [])
  }

  let pluginAvailable = options?.pluginAvailable ?? true
  const pluginOwnership = {
    ownsServer: vi.fn(() => Boolean(options?.pluginOwned)),
    isServerAvailable: vi.fn(() => Boolean(options?.pluginOwned) && pluginAvailable),
    getOwnerPluginId: vi.fn(() =>
      options?.pluginOwned ? 'com.deepchat.plugins.feishu' : undefined
    ),
    getAvailableToolCatalogs: vi.fn(() => []),
    getAvailableToolServerNames: vi.fn(() =>
      Boolean(options?.pluginOwned) && pluginAvailable ? ['fixture-mcp'] : []
    ),
    ensureRunning: vi.fn(async () => undefined)
  }

  const manager = new ToolManager(
    agentSettings as any,
    mcpSettings as any,
    serverManager as any,
    { publish: vi.fn(), recover: vi.fn() } as any,
    vi.fn(),
    pluginOwnership
  )

  return {
    manager,
    liveClient,
    setMcpEnabled(next: boolean) {
      mcpEnabled = next
    },
    setServerEnabled(next: boolean) {
      serverConfig = { ...serverConfig, enabled: next }
    },
    setPluginAvailable(next: boolean) {
      pluginAvailable = next
    }
  }
}

describe('D14-A MCP permission gates and disconnect diagnostics', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockClients.clear()
  })

  it('blocks non-plugin MCP tool calls when global MCP is disabled', async () => {
    const fixture = createToolManagerFixture({ mcpEnabled: true })
    await fixture.manager.getAllToolDefinitions()

    fixture.setMcpEnabled(false)
    const response = await fixture.manager.callTool({
      id: 'call-disabled-global',
      type: 'function',
      function: { name: 'echo_metric', arguments: '{"value":"1"}' },
      server: { name: 'fixture-mcp', icons: '🔧', description: 'Fixture MCP' }
    })

    expect(response.isError).toBe(true)
    expect(String(response.content)).toContain('MCP functionality is disabled')
    expect(fixture.liveClient.callTool).not.toHaveBeenCalled()
  })

  it('blocks non-plugin MCP tool calls when the target server is disabled', async () => {
    const fixture = createToolManagerFixture({ mcpEnabled: true })
    await fixture.manager.getAllToolDefinitions()

    fixture.setServerEnabled(false)
    const response = await fixture.manager.callTool({
      id: 'call-disabled-server',
      type: 'function',
      function: { name: 'echo_metric', arguments: '{"value":"1"}' },
      server: { name: 'fixture-mcp', icons: '🔧', description: 'Fixture MCP' }
    })

    expect(response.isError).toBe(true)
    expect(String(response.content)).toContain("MCP server 'fixture-mcp' is disabled")
    expect(fixture.liveClient.callTool).not.toHaveBeenCalled()
  })

  it('blocks tool calls after agent-level server authorization is revoked', async () => {
    const fixture = createToolManagerFixture({ mcpEnabled: true })
    await fixture.manager.getAllToolDefinitions()

    const allowed = await fixture.manager.callTool(
      {
        id: 'call-allowed',
        type: 'function',
        function: { name: 'echo_metric', arguments: '{"value":"ok"}' },
        server: { name: 'fixture-mcp', icons: '🔧', description: 'Fixture MCP' }
      },
      { agentId: 'deepchat', enabledServerIds: ['fixture-mcp'] }
    )
    expect(allowed.isError).toBe(false)
    expect(fixture.liveClient.callTool).toHaveBeenCalledTimes(1)

    const revoked = await fixture.manager.callTool(
      {
        id: 'call-revoked',
        type: 'function',
        function: { name: 'echo_metric', arguments: '{"value":"blocked"}' },
        server: { name: 'fixture-mcp', icons: '🔧', description: 'Fixture MCP' }
      },
      { agentId: 'deepchat', enabledServerIds: [] }
    )
    expect(revoked.isError).toBe(true)
    expect(String(revoked.content)).toContain("MCP server 'fixture-mcp' is not allowed")
    expect(fixture.liveClient.callTool).toHaveBeenCalledTimes(1)
  })

  it('blocks plugin-owned MCP tool calls immediately after plugin disable', async () => {
    const fixture = createToolManagerFixture({
      mcpEnabled: false,
      pluginOwned: true,
      pluginAvailable: true,
      serverConfig: { ownerPluginId: 'com.deepchat.plugins.feishu', source: 'plugin' }
    })
    await fixture.manager.getAllToolDefinitions()

    fixture.setPluginAvailable(false)
    const blocked = await fixture.manager.callTool({
      id: 'call-plugin-disabled',
      type: 'function',
      function: { name: 'echo_metric', arguments: '{}' },
      server: { name: 'fixture-mcp', icons: 'plugin', description: 'Feishu' }
    })

    expect(blocked.isError).toBe(true)
    expect(String(blocked.content)).toContain('is no longer available')
    expect(fixture.liveClient.callTool).not.toHaveBeenCalled()
  })

  it('records unexpected MCP process disconnect as failed with diagnostic lastError and invalidates registry', () => {
    const onRegistryChanged = vi.fn()
    const publishEvent = vi.fn()
    const client = new McpClient(
      'crash-server',
      {
        type: 'stdio',
        command: 'node',
        args: ['crash.mjs'],
        serverId: 'srv-crash-1'
      },
      null,
      null,
      undefined,
      undefined,
      {
        sampling: { handleSamplingRequest: vi.fn() } as any,
        elicitation: { handleElicitationRequest: vi.fn() } as any,
        completion: { generateCompletionStandalone: vi.fn() } as any,
        config: { getProviderModels: vi.fn(), getCustomModels: vi.fn() } as any
      },
      onRegistryChanged,
      publishEvent
    )

    const fakeSdkClient: {
      onclose?: () => void
      onerror?: (error: Error) => void
      getServerCapabilities: () => undefined
      getServerVersion: () => undefined
      getProtocolEra: () => 'modern'
      getNegotiatedProtocolVersion: () => string
    } = {
      getServerCapabilities: () => undefined,
      getServerVersion: () => undefined,
      getProtocolEra: () => 'modern',
      getNegotiatedProtocolVersion: () => '2025-06-18'
    }

    ;(client as any).client = fakeSdkClient
    ;(client as any).isConnected = true
    ;(client as any).lifecycleStatus = 'connected'
    fakeSdkClient.onerror = (error: Error) => {
      ;(client as any).lastError = error.message
    }
    fakeSdkClient.onclose = () => {
      ;(client as any).client = null
      ;(client as any).transport = null
      ;(client as any).isConnected = false
      const message =
        (client as any).lastError || 'The MCP server process disconnected unexpectedly'
      ;(client as any).lastError = message
      ;(client as any).emitServerStatusChanged('failed', {
        reason: 'connect-error',
        message
      })
    }

    fakeSdkClient.onerror(new Error('child process exited with code 137'))
    fakeSdkClient.onclose()

    const auth: McpServerAuthStatus = {
      serverId: 'srv-crash-1',
      serverName: 'crash-server',
      state: 'not_required',
      authenticated: true,
      mode: 'none'
    }
    const diagnostics = client.getDiagnostics(auth)
    expect(diagnostics.connectionState).toBe('error')
    expect(diagnostics.lifecycleStatus).toBe('failed')
    expect(diagnostics.lastError).toContain('child process exited with code 137')
    expect(onRegistryChanged).toHaveBeenCalledTimes(1)
    expect(publishEvent).toHaveBeenCalledWith(
      'mcp.server.status.changed',
      expect.objectContaining({
        name: 'crash-server',
        lifecycleStatus: 'failed',
        isRunning: false,
        message: 'child process exited with code 137'
      })
    )
  })
})
