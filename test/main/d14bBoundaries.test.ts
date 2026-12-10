import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
  return {
    ...actual,
    default: actual
  }
})

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((key: string) =>
      key === 'temp' ? os.tmpdir() : path.join(os.tmpdir(), 'semapath-d14b-userdata')
    ),
    getAppPath: vi.fn(() => os.tmpdir()),
    getVersion: vi.fn(() => '0.1.0-beta.1'),
    isPackaged: false
  },
  session: {
    defaultSession: { on: vi.fn(), removeListener: vi.fn() },
    fromPartition: vi.fn(() => ({ on: vi.fn(), removeListener: vi.fn() }))
  },
  BrowserWindow: {
    getAllWindows: vi.fn(() => []),
    fromId: vi.fn(() => null)
  },
  shell: { openPath: vi.fn(), openExternal: vi.fn() }
}))

vi.mock('electron-store', () => ({
  default: class MockStore<T extends Record<string, unknown>> {
    private data: Record<string, unknown>
    constructor(options?: { defaults?: T }) {
      this.data = structuredClone(options?.defaults ?? {})
    }
    get(key: string) {
      return this.data[key]
    }
    set(key: string, value: unknown) {
      this.data[key] = value
    }
  }
}))

import { OcrRuntimeAssetResolver } from '../../src/main/ocr/ocrRuntimeAssetResolver'
import { YoBrowserPresenter } from '../../src/main/desktop/browser/YoBrowserPresenter'
import { PluginService } from '../../src/main/plugin'
import { RemoteService } from '../../src/main/remote'

describe('D14-B main boundaries (OCR fallback, Browser URL gate, CUA missing runtime, Remote Weixin gate)', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })))
    tempDirs.length = 0
    vi.restoreAllMocks()
  })

  it('OCR resolver falls back to sibling resources/app.asar.unpacked when directory mode lacks nested junction', async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'semapath-ocr-fallback-'))
    tempDirs.push(root)
    const resourcesDir = path.join(root, 'resources')
    const appDir = path.join(resourcesDir, 'app')
    const siblingUnpacked = path.join(resourcesDir, 'app.asar.unpacked')
    await fs.mkdir(appDir, { recursive: true })
    await fs.mkdir(path.join(siblingUnpacked, 'runtime', 'ocr'), { recursive: true })
    await fs.writeFile(
      path.join(siblingUnpacked, 'runtime', 'ocr', 'manifest.json'),
      JSON.stringify({
        schemaVersion: 3,
        supported: false,
        platform: process.platform,
        arch: process.arch,
        facadeVersion: '0.5.5',
        bundleId: 'ppocrv6-small-native',
        reason: 'unsupported_platform'
      }),
      'utf8'
    )

    const resolver = new OcrRuntimeAssetResolver({
      isPackaged: true,
      appPath: appDir,
      platform: process.platform,
      arch: process.arch
    })
    const status = await resolver.resolve()
    // Reads the sibling manifest instead of failing with assets_missing
    expect(status.status).toBe('unavailable')
    if (status.status === 'unavailable') {
      expect(status.reason).not.toBe('assets_missing')
    }
  })

  it('YoBrowserPresenter rejects file: and javascript: protocols before creating a browser view', async () => {
    const presenter = new YoBrowserPresenter(
      {
        getAllWindows: vi.fn(() => []),
        getFocusedWindow: vi.fn(() => null),
        getMainWindow: vi.fn(() => null),
        sendToWindow: vi.fn(),
        show: vi.fn()
      } as any,
      vi.fn(),
      { register: vi.fn(() => () => {}) } as any
    )

    await expect(presenter.loadUrl('session-1', 'file:///C:/Windows/win.ini')).rejects.toThrow(
      'Unsupported browser URL protocol'
    )
    await expect(presenter.loadUrl('session-1', 'javascript:alert(1)')).rejects.toThrow(
      'Unsupported browser URL protocol'
    )
  })

  it('PluginService blocks enabling CUA when its native runtime binary is missing and rolls back enabled state', async () => {
    const service = new PluginService({
      mcpSettings: {
        getMcpServers: vi.fn().mockResolvedValue({}),
        addMcpServer: vi.fn().mockResolvedValue(true),
        removeMcpServer: vi.fn().mockResolvedValue(true),
        updateMcpServer: vi.fn().mockResolvedValue(undefined)
      } as any,
      mcpService: {
        isReady: () => false,
        isServerRunning: vi.fn().mockResolvedValue(false),
        isServerActive: vi.fn().mockResolvedValue(false),
        getServerLastError: vi.fn(() => undefined),
        stopServer: vi.fn().mockResolvedValue(undefined),
        revokeMcpAppsByServer: vi.fn()
      } as any,
      skillService: {
        registerPluginSkills: vi.fn().mockResolvedValue(undefined),
        unregisterPluginSkillsByOwner: vi.fn().mockResolvedValue(undefined)
      } as any,
      settingsWindow: {
        open: vi.fn(),
        close: vi.fn(),
        closeAll: vi.fn()
      } as any,
      runtimeSupervisor: {
        attachSafetyStore: vi.fn(),
        registerServer: vi.fn(),
        commitPluginRegistration: vi.fn(),
        reconcilePlugin: vi.fn().mockResolvedValue(undefined),
        unregisterPlugin: vi.fn().mockResolvedValue(undefined),
        getServerStatus: vi.fn(() => null),
        getState: vi.fn(() => null)
      } as any,
      platform: 'win32',
      arch: 'x64',
      appPath: process.cwd(),
      isPackaged: false,
      resourcesPath: process.cwd()
    })

    const result = await service.enablePlugin('com.deepchat.plugins.cua')
    expect(result.ok).toBe(false)
    expect(result.error).toContain('not installed or bundled')

    const plugin = await service.getPlugin('com.deepchat.plugins.cua')
    expect(plugin?.enabled).toBe(false)
    expect(plugin?.runtime?.state).toBe('missing')
    expect(plugin?.runtime?.lastError).toContain('not installed or bundled')
  })

  it('RemoteService keeps all channels disabled by default and surfaces readable error for Weixin iLink enabled without login', async () => {
    const storeData = new Map<string, unknown>()
    const providerSettings = {
      get: vi.fn((key: string) => storeData.get(key)),
      set: vi.fn((key: string, value: unknown) => {
        storeData.set(key, value)
      })
    } as any

    const service = new RemoteService({
      settings: providerSettings,
      catalog: {
        listAgents: vi.fn().mockResolvedValue([{ agentId: 'deepchat', agentType: 'deepchat' }]),
        getAgentType: vi.fn().mockResolvedValue('deepchat'),
        getAcpAgents: vi.fn().mockResolvedValue([])
      } as any,
      lifecycle: {} as any,
      turn: {} as any,
      assignment: {} as any,
      projection: {} as any,
      desktop: { openSession: vi.fn() },
      notifications: { showNotification: vi.fn() }
    } as any)

    const initialStatus = await service.getWeixinIlinkStatus()
    expect(initialStatus.enabled).toBe(false)
    expect(initialStatus.state).toBe('disabled')

    await service.saveWeixinIlinkSettings({
      remoteEnabled: true,
      defaultAgentId: 'deepchat',
      defaultWorkdir: '',
      accounts: []
    })
    const enabledWithoutLogin = await service.getWeixinIlinkStatus()
    expect(enabledWithoutLogin.enabled).toBe(true)
    expect(enabledWithoutLogin.state).toBe('error')
    expect(enabledWithoutLogin.lastError).toContain('login is required')

    await service.saveWeixinIlinkSettings({
      remoteEnabled: false,
      defaultAgentId: 'deepchat',
      defaultWorkdir: '',
      accounts: []
    })
    const disabledStatus = await service.getWeixinIlinkStatus()
    expect(disabledStatus.enabled).toBe(false)
    expect(disabledStatus.state).toBe('disabled')
    expect(disabledStatus.lastError).toBeNull()
  })
})
