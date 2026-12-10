import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'

const routerPush = vi.fn()
const mcpClientMock = {
  getMcpEnabled: vi.fn(),
  getMcpServers: vi.fn(),
  getMcpClients: vi.fn(),
  setMcpEnabled: vi.fn(),
  getServerDiagnostics: vi.fn(),
  onServerStatusChanged: vi.fn(() => () => undefined)
}
const configClientMock = {
  resolveDeepChatAgentConfig: vi.fn(),
  updateDeepChatAgent: vi.fn(),
  getAcpEnabled: vi.fn(),
  openSettings: vi.fn()
}
const ocrClientMock = {
  getRuntimeStatus: vi.fn()
}
const remoteControlClientMock = {
  listRemoteChannels: vi.fn(),
  getChannelStatus: vi.fn()
}
const pluginClientMock = {
  listPlugins: vi.fn(),
  enablePlugin: vi.fn(),
  disablePlugin: vi.fn()
}

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key
  })
}))

vi.mock('vue-router', () => ({
  useRouter: () => ({
    push: routerPush
  })
}))

vi.mock('@iconify/vue', () => ({
  Icon: defineComponent({
    name: 'Icon',
    template: '<span />'
  })
}))

vi.mock('@shadcn/components/ui/button', () => ({
  Button: defineComponent({
    name: 'Button',
    template: '<button type="button"><slot /></button>'
  })
}))

vi.mock('@api/McpClient', () => ({
  createMcpClient: () => mcpClientMock
}))

vi.mock('@api/ConfigClient', () => ({
  createConfigClient: () => configClientMock
}))

vi.mock('@api/PluginClient', () => ({
  createPluginClient: () => pluginClientMock
}))

vi.mock('@api/OcrClient', () => ({
  createOcrClient: () => ocrClientMock
}))

vi.mock('@api/RemoteControlClient', () => ({
  createRemoteControlClient: () => remoteControlClientMock
}))

describe('AnalysisCapabilities', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mcpClientMock.getMcpEnabled.mockResolvedValue(false)
    mcpClientMock.getMcpServers.mockResolvedValue({
      'local-echo': {
        type: 'stdio',
        command: 'node',
        args: ['echo.mjs'],
        env: {},
        descriptions: 'Local Echo',
        icons: '🔧',
        enabled: true,
        serverId: 'srv-local-echo'
      }
    })
    mcpClientMock.getMcpClients.mockResolvedValue([])
    mcpClientMock.setMcpEnabled.mockResolvedValue(undefined)
    mcpClientMock.getServerDiagnostics.mockResolvedValue({
      serverId: 'srv-local-echo',
      serverName: 'local-echo',
      owner: 'deepchat',
      transport: 'stdio',
      connectionState: 'error',
      lifecycleStatus: 'failed',
      lastError: 'The MCP server process disconnected unexpectedly',
      era: 'unknown',
      probe: { outcome: 'not-run' },
      extensions: [],
      clientExtensions: [],
      cacheState: 'unknown',
      subscriptions: [],
      auth: { state: 'not_required' },
      updatedAt: Date.now()
    })
    let persistedAgentConfig: {
      permissionMode: 'default' | 'full_access'
      enabledMcpServerIds: string[]
    } = {
      permissionMode: 'default',
      enabledMcpServerIds: ['local-echo']
    }
    configClientMock.resolveDeepChatAgentConfig.mockImplementation(async () => ({
      ...persistedAgentConfig
    }))
    configClientMock.updateDeepChatAgent.mockImplementation(async (_agentId, updates) => {
      persistedAgentConfig = {
        ...persistedAgentConfig,
        ...(updates.config ?? {})
      }
      return {
        id: 'deepchat',
        type: 'deepchat',
        name: 'DeepChat',
        enabled: true,
        config: { ...persistedAgentConfig }
      }
    })
    configClientMock.openSettings.mockResolvedValue(undefined)
    configClientMock.getAcpEnabled.mockResolvedValue(false)
    ocrClientMock.getRuntimeStatus.mockResolvedValue({
      platform: 'win32',
      arch: 'x64',
      availability: {
        status: 'available',
        lightOcrVersion: '0.5.5',
        bundleId: 'ppocrv6-small-native'
      },
      process: null,
      cache: null
    })
    remoteControlClientMock.listRemoteChannels.mockResolvedValue([
      { id: 'telegram', supportsCronDelivery: true }
    ])
    remoteControlClientMock.getChannelStatus.mockResolvedValue({
      channel: 'telegram',
      enabled: false,
      state: 'disabled',
      lastError: null
    })
    pluginClientMock.listPlugins.mockResolvedValue([
      {
        id: 'com.deepchat.plugins.feishu',
        name: 'Feishu/Lark Integration',
        version: '0.1.0',
        publisher: 'DeepChat',
        enabled: false,
        sourceType: 'package'
      }
    ])
    pluginClientMock.enablePlugin.mockResolvedValue({ ok: true })
    pluginClientMock.disablePlugin.mockResolvedValue({ ok: true })
  })

  it('shows default permission gate, revokes MCP server access, inspects diagnostics, and toggles official plugins', async () => {
    const AnalysisCapabilities = (
      await import('../../../src/renderer/src/components/analysis/AnalysisCapabilities.vue')
    ).default

    const wrapper = mount(AnalysisCapabilities, {
      props: { taskId: 'task-1' }
    })

    const details = wrapper.get('[data-testid="analysis-capabilities"]')
    ;(details.element as HTMLDetailsElement).open = true
    await details.trigger('toggle')
    await flushPromises()

    expect(
      wrapper.get('[data-testid="capabilities-permission-mode"]').attributes('data-mode')
    ).toBe('default')
    expect(
      wrapper
        .get('[data-testid="capability-mcp-auth-state-local-echo"]')
        .attributes('data-authorized')
    ).toBe('true')

    await wrapper.get('[data-testid="capability-mcp-auth-local-echo"]').trigger('click')
    await flushPromises()

    expect(configClientMock.updateDeepChatAgent).toHaveBeenCalledTimes(1)
    expect(configClientMock.updateDeepChatAgent).toHaveBeenCalledWith('deepchat', {
      config: { enabledMcpServerIds: [] }
    })
    expect(
      wrapper
        .get('[data-testid="capability-mcp-auth-state-local-echo"]')
        .attributes('data-authorized')
    ).toBe('false')

    await wrapper.get('[data-testid="capability-mcp-diag-local-echo"]').trigger('click')
    await flushPromises()

    const diagPanel = wrapper.get('[data-testid="capability-mcp-diag-panel-local-echo"]')
    expect(diagPanel.text()).toContain('The MCP server process disconnected unexpectedly')

    await wrapper
      .get('[data-testid="capability-plugin-toggle-com.deepchat.plugins.feishu"]')
      .trigger('click')
    await flushPromises()
    expect(pluginClientMock.enablePlugin).toHaveBeenCalledWith('com.deepchat.plugins.feishu')

    await wrapper
      .get('[data-testid="capability-plugin-detail-com.deepchat.plugins.feishu"]')
      .trigger('click')
    expect(routerPush).toHaveBeenCalledWith({
      name: 'plugins-detail',
      params: { pluginId: 'com.deepchat.plugins.feishu' }
    })

    expect(
      wrapper.get('[data-testid="capability-boundary-ocr-state"]').attributes('data-status')
    ).toBe('available')
    expect(
      wrapper.get('[data-testid="capability-boundary-cua-state"]').attributes('data-bundled')
    ).toBe('false')
    expect(
      wrapper.get('[data-testid="capability-boundary-acp-state"]').attributes('data-enabled')
    ).toBe('false')
    expect(
      wrapper
        .get('[data-testid="capability-boundary-remote-state"]')
        .attributes('data-enabled-count')
    ).toBe('0')

    await wrapper.get('[data-testid="capability-open-remote-settings"]').trigger('click')
    expect(configClientMock.openSettings).toHaveBeenCalledWith({ routeName: 'settings-remote' })
  })
})
