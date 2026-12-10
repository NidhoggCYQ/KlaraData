import { writeFile } from 'node:fs/promises'
import { test, expect } from '../fixtures/electronApp'
import { waitForAppReady } from '../helpers/wait'

const REMOTE_CHANNELS = ['telegram', 'feishu', 'qqbot', 'discord', 'weixin-ilink'] as const

test('D14-B verifies attachment, OCR, browser, CUA, ACP/subagent, and remote channel boundaries @smoke', async ({
  launchApp
}, info) => {
  test.setTimeout(240_000)

  const emptyTxtPath = info.outputPath('empty.txt')
  const unsupportedExePath = info.outputPath('blocked.exe')
  const corruptedPdfPath = info.outputPath('corrupted.pdf')
  const validTxtPath = info.outputPath('valid.txt')

  await writeFile(emptyTxtPath, '', 'utf8')
  await writeFile(unsupportedExePath, 'MZ-FAKE-EXE', 'utf8')
  await writeFile(corruptedPdfPath, 'NOT-A-VALID-PDF', 'utf8')
  await writeFile(validTxtPath, 'SemaPath D14-B valid text attachment', 'utf8')

  let app = await launchApp()
  const ui = (id: string) => app.page.getByTestId(id)

  try {
    await waitForAppReady(app.page)
    await app.electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes('/renderer/'))
        ?.setSize(1380, 930)
    })

    // 1. 高级输入与附件边界：空文件、不支持类型、损坏 PDF 被明确拦截，合法文本正常通过
    const attachmentBoundary = await app.page.evaluate(
      async ({ emptyTxtPath, unsupportedExePath, corruptedPdfPath, validTxtPath }) => {
        const invokeExpectError = async (path: string, mimeType: string) => {
          try {
            await window.deepchat.invoke('file.prepareFile', { path, mimeType })
            return { ok: true, error: '' }
          } catch (error) {
            return {
              ok: false,
              error: error instanceof Error ? error.message : String(error)
            }
          }
        }

        const emptyRes = await invokeExpectError(emptyTxtPath, 'text/plain')
        const unsupportedRes = await invokeExpectError(
          unsupportedExePath,
          'application/x-msdownload'
        )
        const corruptedPdfRes = await invokeExpectError(corruptedPdfPath, 'application/pdf')
        const validRes = await window.deepchat.invoke('file.prepareFile', {
          path: validTxtPath,
          mimeType: 'text/plain'
        })

        return {
          emptyRes,
          unsupportedRes,
          corruptedPdfRes,
          validContent: validRes.file?.content ?? ''
        }
      },
      { emptyTxtPath, unsupportedExePath, corruptedPdfPath, validTxtPath }
    )

    expect(attachmentBoundary.emptyRes.ok).toBe(false)
    expect(attachmentBoundary.emptyRes.error).toContain('[FILE_EMPTY]')
    expect(attachmentBoundary.unsupportedRes.ok).toBe(false)
    expect(attachmentBoundary.unsupportedRes.error).toContain('[FILE_UNSUPPORTED]')
    expect(attachmentBoundary.corruptedPdfRes.ok).toBe(false)
    expect(attachmentBoundary.corruptedPdfRes.error).toContain('[FILE_CORRUPTED]')
    expect(attachmentBoundary.validContent).toContain('SemaPath D14-B valid text attachment')

    // 2. OCR 本机识别边界 + 桌面控制 (CUA) 未打包拦截 + ACP/子智能体默认禁用
    const coreBoundaries = await app.page.evaluate(async () => {
      const ocr = await window.deepchat.invoke('ocr.getRuntimeStatus', {})
      const plugins = await window.deepchat.invoke('plugins.list', {})
      const cuaEnable = await window.deepchat.invoke('plugins.enable', {
        pluginId: 'com.deepchat.plugins.cua'
      })
      const acpState = await window.deepchat.invoke('config.getAcpState', {})
      await window.deepchat.invoke('config.updateDeepChatAgent', {
        agentId: 'deepchat',
        updates: { config: { subagentEnabled: false } }
      })
      const deepchatAgent = await window.deepchat.invoke('config.resolveDeepChatAgentConfig', {
        agentId: 'deepchat'
      })
      return {
        ocrStatus: ocr.availability?.status ?? 'unknown',
        hasBundledCua: (plugins.plugins ?? []).some(
          (item: { id: string }) => item.id === 'com.deepchat.plugins.cua'
        ),
        cuaEnableOk: cuaEnable.result?.ok,
        cuaEnableError: cuaEnable.result?.error ?? '',
        acpEnabled: acpState.enabled,
        acpAgentCount: (acpState.agents ?? []).length,
        subagentEnabledAfterDisable: Boolean(deepchatAgent.config?.subagentEnabled)
      }
    })

    expect(coreBoundaries.ocrStatus).toBe('available')
    expect(coreBoundaries.hasBundledCua).toBe(false)
    expect(coreBoundaries.cuaEnableOk).toBe(false)
    expect(coreBoundaries.cuaEnableError.length).toBeGreaterThan(0)
    expect(coreBoundaries.acpEnabled).toBe(false)
    expect(coreBoundaries.acpAgentCount).toBe(0)
    expect(coreBoundaries.subagentEnabledAfterDisable).toBe(false)

    // 3. 浏览器控制边界：非法协议拦截 + 停用工具即时回收会话并阻断后续调用
    const browserBoundary = await app.page.evaluate(async () => {
      const created = await window.deepchat.invoke('sessions.create', {
        agentId: 'deepchat',
        message: '',
        providerId: 'openai',
        modelId: 'gpt-4o-mini'
      })
      const sessionId = created.session.id

      const tryLoad = async (url: string) => {
        try {
          const loaded = await window.deepchat.invoke('browser.loadUrl', {
            sessionId,
            url,
            timeoutMs: 15_000
          })
          return { ok: true, initialized: Boolean(loaded.status?.initialized), error: '' }
        } catch (error) {
          return {
            ok: false,
            initialized: false,
            error: error instanceof Error ? error.message : String(error)
          }
        }
      }

      try {
        const fileProtocol = await tryLoad('file:///C:/Windows/win.ini')
        const jsProtocol = await tryLoad('javascript:alert(1)')
        const dataPage = await tryLoad(
          `data:text/html;charset=utf-8,${encodeURIComponent('<title>D14B</title><p>ok</p>')}`
        )
        const beforeDisable = await window.deepchat.invoke('browser.getStatus', { sessionId })

        await window.deepchat.invoke('sessions.updateDisabledAgentTools', {
          sessionId,
          disabledAgentTools: ['yobrowser']
        })
        const afterDisable = await window.deepchat.invoke('browser.getStatus', { sessionId })
        const blockedAfterDisable = await tryLoad(
          `data:text/html;charset=utf-8,${encodeURIComponent('<p>blocked</p>')}`
        )

        return {
          fileProtocol,
          jsProtocol,
          dataPage,
          initializedBeforeDisable: Boolean(beforeDisable.status?.initialized),
          initializedAfterDisable: Boolean(afterDisable.status?.initialized),
          blockedAfterDisable
        }
      } finally {
        await window.deepchat.invoke('browser.destroy', { sessionId }).catch(() => undefined)
        await window.deepchat.invoke('sessions.delete', { sessionId }).catch(() => undefined)
      }
    })

    expect(browserBoundary.fileProtocol.ok).toBe(false)
    expect(browserBoundary.fileProtocol.error).toContain('Unsupported browser URL protocol')
    expect(browserBoundary.jsProtocol.ok).toBe(false)
    expect(browserBoundary.jsProtocol.error).toContain('Unsupported browser URL protocol')
    expect(browserBoundary.dataPage.ok).toBe(true)
    expect(browserBoundary.initializedBeforeDisable).toBe(true)
    expect(browserBoundary.initializedAfterDisable).toBe(false)
    expect(browserBoundary.blockedAfterDisable.ok).toBe(false)
    expect(browserBoundary.blockedAfterDisable.error).toContain('Browser control is disabled')

    // 4. 远程渠道边界：5 渠道默认禁用；无凭据/未登录启用返回可读诊断且不建连；关闭即回 disabled
    const remoteBoundary = await app.page.evaluate(async (channels) => {
      const initialStatuses = []
      for (const channel of channels) {
        const status = await window.deepchat.invoke('remoteControl.getChannelStatus', { channel })
        initialStatuses.push({
          channel,
          enabled: status.status?.enabled,
          state: status.status?.state
        })
      }

      const telegramBase = await window.deepchat.invoke('remoteControl.getChannelSettings', {
        channel: 'telegram'
      })
      await window.deepchat.invoke('remoteControl.saveChannelSettings', {
        channel: 'telegram',
        settings: {
          ...telegramBase.settings,
          botToken: '',
          remoteEnabled: true
        }
      })
      const telegramMissingToken = await window.deepchat.invoke('remoteControl.getChannelStatus', {
        channel: 'telegram'
      })
      await window.deepchat.invoke('remoteControl.saveChannelSettings', {
        channel: 'telegram',
        settings: {
          ...telegramBase.settings,
          botToken: '',
          remoteEnabled: false
        }
      })
      const telegramDisabled = await window.deepchat.invoke('remoteControl.getChannelStatus', {
        channel: 'telegram'
      })

      const weixinBase = await window.deepchat.invoke('remoteControl.getChannelSettings', {
        channel: 'weixin-ilink'
      })
      await window.deepchat.invoke('remoteControl.saveChannelSettings', {
        channel: 'weixin-ilink',
        settings: {
          ...weixinBase.settings,
          remoteEnabled: true
        }
      })
      const weixinNoLogin = await window.deepchat.invoke('remoteControl.getChannelStatus', {
        channel: 'weixin-ilink'
      })
      await window.deepchat.invoke('remoteControl.saveChannelSettings', {
        channel: 'weixin-ilink',
        settings: {
          ...weixinBase.settings,
          remoteEnabled: false
        }
      })
      const weixinDisabled = await window.deepchat.invoke('remoteControl.getChannelStatus', {
        channel: 'weixin-ilink'
      })

      return {
        initialStatuses,
        telegramMissingToken: telegramMissingToken.status,
        telegramDisabled: telegramDisabled.status,
        weixinNoLogin: weixinNoLogin.status,
        weixinDisabled: weixinDisabled.status
      }
    }, REMOTE_CHANNELS)

    for (const item of remoteBoundary.initialStatuses) {
      expect(item.enabled).toBe(false)
      expect(item.state).toBe('disabled')
    }
    expect(remoteBoundary.telegramMissingToken?.state).toBe('error')
    expect(String(remoteBoundary.telegramMissingToken?.lastError ?? '')).toContain('Bot token')
    expect(remoteBoundary.telegramDisabled?.state).toBe('disabled')

    expect(remoteBoundary.weixinNoLogin?.state).toBe('error')
    expect(String(remoteBoundary.weixinNoLogin?.lastError ?? '')).toContain('login is required')
    expect(remoteBoundary.weixinDisabled?.state).toBe('disabled')

    // 5. 工作台「扩展能力与外部渠道边界」产品入口速览验证
    await ui('sidebar-analysis-button').click()
    await ui('analysis-new-task').click()
    await ui('analysis-tab-files').click()
    await ui('capabilities-summary').click()

    await expect(ui('capabilities-boundaries-section')).toBeVisible({ timeout: 15_000 })
    await expect(ui('capability-boundary-ocr-state')).toHaveAttribute('data-status', 'available')
    await expect(ui('capability-boundary-cua-state')).toHaveAttribute('data-bundled', 'false')
    await expect(ui('capability-boundary-acp-state')).toHaveAttribute('data-enabled', 'false')
    await expect(ui('capability-boundary-subagent-state')).toHaveAttribute('data-enabled', 'false')
    await expect(ui('capability-boundary-remote-state')).toHaveAttribute('data-enabled-count', '0')

    // 6. 优雅重启，验证门控状态一致
    expect(await app.close()).toBe('graceful')
    app = await launchApp()
    await waitForAppReady(app.page)

    const restarted = await app.page.evaluate(async () => {
      const acp = await window.deepchat.invoke('config.getAcpState', {})
      const deepchatAgent = await window.deepchat.invoke('config.resolveDeepChatAgentConfig', {
        agentId: 'deepchat'
      })
      const tg = await window.deepchat.invoke('remoteControl.getChannelStatus', {
        channel: 'telegram'
      })
      const wx = await window.deepchat.invoke('remoteControl.getChannelStatus', {
        channel: 'weixin-ilink'
      })
      return {
        acpEnabled: acp.enabled,
        subagentEnabled: Boolean(deepchatAgent.config?.subagentEnabled),
        tgState: tg.status?.state,
        wxState: wx.status?.state
      }
    })
    expect(restarted).toEqual({
      acpEnabled: false,
      subagentEnabled: false,
      tgState: 'disabled',
      wxState: 'disabled'
    })
  } finally {
    await app.close()
  }
})
