<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Icon } from '@iconify/vue'
import { Button } from '@shadcn/components/ui/button'
import { createConfigClient } from '@api/ConfigClient'
import { createMcpClient } from '@api/McpClient'
import { createOcrClient } from '@api/OcrClient'
import { createPluginClient } from '@api/PluginClient'
import { createRemoteControlClient } from '@api/RemoteControlClient'
import type { OcrRuntimeStatus } from '@shared/contracts/routes/ocr.routes'
import type { DeepChatAgentConfig, PermissionMode } from '@shared/types/agent-interface'
import type { MCPServerConfig, McpServerDiagnostics } from '@shared/types/mcp'
import type { PluginListItem } from '@shared/types/plugin'
import type { RemoteChannelStatus } from '@shared/types/remote'

defineProps<{ taskId: string }>()

const AGENT_ID = 'deepchat'
const CUA_PLUGIN_ID = 'com.deepchat.plugins.cua'
const { t } = useI18n()
const router = useRouter()
const configClient = createConfigClient()
const mcpClient = createMcpClient()
const ocrClient = createOcrClient()
const pluginClient = createPluginClient()
const remoteControlClient = createRemoteControlClient()

const loading = ref(false)
const busyKey = ref<string | null>(null)
const error = ref('')
const notice = ref('')
const mcpEnabled = ref(false)
const mcpServers = ref<Record<string, MCPServerConfig>>({})
const runningServerNames = ref<Set<string>>(new Set())
const serverErrors = ref<Record<string, string>>({})
const agentConfig = ref<DeepChatAgentConfig>({})
const plugins = ref<PluginListItem[]>([])
const diagnosticsByServer = ref<Record<string, McpServerDiagnostics>>({})
const expandedDiagServer = ref('')
const ocrStatus = ref<OcrRuntimeStatus | null>(null)
const acpEnabled = ref(false)
const remoteStatuses = ref<RemoteChannelStatus[]>([])

let loadToken = 0
let disposed = false
let offServerStatus: (() => void) | undefined

const normalizeList = (items: string[] | null | undefined): string[] =>
  Array.from(new Set((items ?? []).map((item) => item.trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b)
  )

const isPluginOwned = (config: MCPServerConfig | undefined): boolean =>
  Boolean(config?.ownerPluginId || config?.source === 'plugin')

const permissionMode = computed<PermissionMode>(() => agentConfig.value.permissionMode ?? 'default')

const regularServers = computed(() =>
  Object.entries(mcpServers.value)
    .filter(([, cfg]) => !isPluginOwned(cfg))
    .map(([name, cfg]) => ({
      name,
      config: cfg,
      globallyEnabled: cfg.enabled !== false && !cfg.disable,
      running: runningServerNames.value.has(name),
      errorMessage: serverErrors.value[name] || ''
    }))
    .sort((left, right) => {
      if (left.globallyEnabled !== right.globallyEnabled) {
        return left.globallyEnabled ? -1 : 1
      }
      return left.name.localeCompare(right.name)
    })
)

const globallyAvailableServerIds = computed(() =>
  normalizeList(
    regularServers.value.filter((item) => item.globallyEnabled).map((item) => item.name)
  )
)

const authorizedServerSet = computed(() => {
  const configured = agentConfig.value.enabledMcpServerIds
  if (configured === null || configured === undefined) {
    return new Set(globallyAvailableServerIds.value)
  }
  return new Set(normalizeList(configured))
})

const cuaPlugin = computed(() => plugins.value.find((item) => item.id === CUA_PLUGIN_ID) ?? null)

const remoteEnabledCount = computed(
  () => remoteStatuses.value.filter((item) => item.enabled).length
)

const remoteErrorCount = computed(
  () => remoteStatuses.value.filter((item) => item.state === 'error').length
)

const ocrAvailable = computed(() => ocrStatus.value?.availability?.status === 'available')

const ocrUnavailableReason = computed(() =>
  ocrStatus.value?.availability?.status === 'unavailable' ? ocrStatus.value.availability.reason : ''
)

const subagentEnabled = computed(
  () => agentConfig.value.subagentEnabled === true && (agentConfig.value.subagents?.length ?? 0) > 0
)

const summaryBadge = computed(() => {
  const enabledPluginsCount = plugins.value.filter((item) => item.enabled).length
  if (!mcpEnabled.value && enabledPluginsCount === 0) {
    return t('analysis.capabilities.summaryDefault')
  }
  return t('analysis.capabilities.summaryActive', {
    mcp: mcpEnabled.value ? runningServerNames.value.size : 0,
    plugins: enabledPluginsCount
  })
})

function isServerAuthorized(serverName: string): boolean {
  return authorizedServerSet.value.has(serverName)
}

function getPluginErrors(plugin: PluginListItem): string[] {
  const errors: string[] = []
  if (plugin.activationError) errors.push(plugin.activationError)
  if (plugin.runtime?.lastError) errors.push(plugin.runtime.lastError)
  for (const server of plugin.mcpServers ?? []) {
    if (server.integrityError) errors.push(`${server.serverId}: ${server.integrityError}`)
    else if (server.lastError) errors.push(`${server.serverId}: ${server.lastError}`)
  }
  return errors
}

function reportError(cause: unknown) {
  error.value = cause instanceof Error ? cause.message : t('analysis.capabilities.loadFailed')
}

async function load(announce = false) {
  const token = ++loadToken
  loading.value = true
  if (announce) {
    error.value = ''
    notice.value = ''
  }
  try {
    const [enabled, servers, clients, resolvedAgent, pluginItems] = await Promise.all([
      mcpClient.getMcpEnabled(),
      mcpClient.getMcpServers(),
      mcpClient.getMcpClients(),
      configClient.resolveDeepChatAgentConfig(AGENT_ID),
      pluginClient.listPlugins()
    ])
    if (disposed || token !== loadToken) return
    mcpEnabled.value = Boolean(enabled)
    mcpServers.value = servers ?? {}
    runningServerNames.value = new Set(
      (clients ?? []).filter((client) => client.isRunning).map((client) => client.name)
    )
    agentConfig.value = resolvedAgent ?? {}
    plugins.value = pluginItems ?? []
    for (const serverName of runningServerNames.value) {
      delete serverErrors.value[serverName]
    }
    await loadExtensionBoundaries(token)
  } catch (cause) {
    if (!disposed && token === loadToken) {
      reportError(cause)
    }
  } finally {
    if (!disposed && token === loadToken) {
      loading.value = false
    }
  }
}

function ensureStatusSubscription() {
  if (offServerStatus || typeof mcpClient.onServerStatusChanged !== 'function') return
  offServerStatus = mcpClient.onServerStatusChanged((payload) => {
    if (disposed) return
    const serverName = payload.name ?? payload.serverName
    if (!serverName) return
    const nextRunning = new Set(runningServerNames.value)
    if (payload.isRunning) {
      nextRunning.add(serverName)
      delete serverErrors.value[serverName]
    } else {
      nextRunning.delete(serverName)
      if (payload.lifecycleStatus === 'failed' && payload.message) {
        serverErrors.value = {
          ...serverErrors.value,
          [serverName]: payload.message
        }
      }
    }
    runningServerNames.value = nextRunning
    if (expandedDiagServer.value === serverName) {
      void inspectDiagnostics(serverName, true)
    }
  })
}

function onToggle(event: Event) {
  const opened = (event.target as HTMLDetailsElement).open
  if (!opened) return
  ensureStatusSubscription()
  void load(true)
}

onBeforeUnmount(() => {
  disposed = true
  loadToken += 1
  offServerStatus?.()
  offServerStatus = undefined
})

async function runBusy(key: string, action: () => Promise<void>) {
  if (busyKey.value) return
  busyKey.value = key
  error.value = ''
  notice.value = ''
  try {
    await action()
  } catch (cause) {
    if (!disposed) reportError(cause)
  } finally {
    if (!disposed) busyKey.value = null
  }
}

async function updatePermissionMode(nextMode: PermissionMode) {
  if (nextMode === permissionMode.value) return
  await runBusy('permissionMode', async () => {
    const updated = await configClient.updateDeepChatAgent(AGENT_ID, {
      config: { permissionMode: nextMode }
    })
    if (!updated) {
      throw new Error(t('analysis.capabilities.saveFailed'))
    }
    agentConfig.value = {
      ...agentConfig.value,
      ...updated.config,
      permissionMode: nextMode
    }
    notice.value = t('analysis.capabilities.permissionSaved')
  })
}

async function toggleMcpMaster() {
  const next = !mcpEnabled.value
  await runBusy('mcpMaster', async () => {
    await mcpClient.setMcpEnabled(next)
    await load(false)
    notice.value = t(
      next ? 'analysis.capabilities.mcpEnabledNotice' : 'analysis.capabilities.mcpDisabledNotice'
    )
  })
}

async function toggleServerAuthorization(serverName: string) {
  await runBusy(`auth:${serverName}`, async () => {
    const currentPolicy = agentConfig.value.enabledMcpServerIds
    const nextSet =
      currentPolicy === null || currentPolicy === undefined
        ? new Set(globallyAvailableServerIds.value)
        : new Set(normalizeList(currentPolicy))
    const nextAllowed = !nextSet.has(serverName)
    if (nextAllowed) {
      nextSet.add(serverName)
    } else {
      nextSet.delete(serverName)
    }
    const enabledMcpServerIds = normalizeList(Array.from(nextSet))
    const updated = await configClient.updateDeepChatAgent(AGENT_ID, {
      config: { enabledMcpServerIds }
    })
    if (!updated) {
      throw new Error(t('analysis.capabilities.saveFailed'))
    }
    agentConfig.value = {
      ...agentConfig.value,
      ...updated.config,
      enabledMcpServerIds
    }
    notice.value = t(
      nextAllowed
        ? 'analysis.capabilities.serverAuthorizedNotice'
        : 'analysis.capabilities.serverRevokedNotice',
      { name: serverName }
    )
  })
}

async function inspectDiagnostics(serverName: string, keepOpen = false) {
  if (!keepOpen && expandedDiagServer.value === serverName) {
    expandedDiagServer.value = ''
    return
  }
  await runBusy(`diag:${serverName}`, async () => {
    const serverId = mcpServers.value[serverName]?.serverId
    const diag = await mcpClient.getServerDiagnostics(serverName, serverId)
    if (disposed) return
    diagnosticsByServer.value = {
      ...diagnosticsByServer.value,
      [serverName]: diag
    }
    if (diag.lastError) {
      serverErrors.value = {
        ...serverErrors.value,
        [serverName]: diag.lastError
      }
    }
    expandedDiagServer.value = serverName
  })
}

async function togglePlugin(plugin: PluginListItem) {
  await runBusy(`plugin:${plugin.id}`, async () => {
    const result = plugin.enabled
      ? await pluginClient.disablePlugin(plugin.id)
      : await pluginClient.enablePlugin(plugin.id)
    if (!result.ok) {
      throw new Error(result.error || t('settings.plugins.actionFailed'))
    }
    await load(false)
    notice.value = t(
      plugin.enabled
        ? 'analysis.capabilities.pluginDisabledNotice'
        : 'analysis.capabilities.pluginEnabledNotice',
      { name: plugin.name }
    )
  })
}

function openPluginsHub(tab: 'plugins' | 'plugins-mcp') {
  void router.push({ name: tab })
}

function openPluginDetail(pluginId: string) {
  void router.push({ name: 'plugins-detail', params: { pluginId } })
}

async function loadExtensionBoundaries(token: number) {
  const [ocrResult, acpResult, remoteResult] = await Promise.allSettled([
    typeof ocrClient.getRuntimeStatus === 'function'
      ? ocrClient.getRuntimeStatus()
      : Promise.resolve(null),
    typeof configClient.getAcpEnabled === 'function'
      ? configClient.getAcpEnabled()
      : Promise.resolve(false),
    typeof remoteControlClient.listRemoteChannels === 'function'
      ? remoteControlClient.listRemoteChannels().then(async (channels) => {
          const settled = await Promise.allSettled(
            channels.map((item) => remoteControlClient.getChannelStatus(item.id))
          )
          return settled
            .filter(
              (entry): entry is PromiseFulfilledResult<RemoteChannelStatus> =>
                entry.status === 'fulfilled'
            )
            .map((entry) => entry.value)
        })
      : Promise.resolve([] as RemoteChannelStatus[])
  ])
  if (disposed || token !== loadToken) return
  if (ocrResult.status === 'fulfilled') {
    const candidate = ocrResult.value
    ocrStatus.value =
      candidate &&
      typeof candidate === 'object' &&
      'availability' in candidate &&
      candidate.availability
        ? candidate
        : null
  }
  if (acpResult.status === 'fulfilled') {
    acpEnabled.value = Boolean(acpResult.value)
  }
  if (remoteResult.status === 'fulfilled' && Array.isArray(remoteResult.value)) {
    remoteStatuses.value = remoteResult.value
  }
}

function openSettingsRoute(
  routeName: 'settings-mcp' | 'settings-ocr' | 'settings-acp' | 'settings-remote'
) {
  void configClient.openSettings({ routeName }).catch(reportError)
}

function openMcpSettingsWindow() {
  openSettingsRoute('settings-mcp')
}
</script>

<template>
  <details class="capabilities-panel" data-testid="analysis-capabilities" @toggle="onToggle">
    <summary data-testid="capabilities-summary">
      <Icon icon="lucide:shield-check" aria-hidden="true" />
      {{ t('analysis.capabilities.title') }}
      <small class="cap-muted">{{ summaryBadge }}</small>
    </summary>

    <div class="capabilities-body">
      <div class="cap-toolbar">
        <p class="cap-muted">{{ t('analysis.capabilities.description') }}</p>
        <div class="cap-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="capabilities-refresh"
            :disabled="loading || !!busyKey"
            @click="load(true)"
          >
            {{ t('analysis.refresh') }}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="capabilities-open-plugins-hub"
            @click="openPluginsHub('plugins')"
          >
            {{ t('analysis.capabilities.openPluginsHub') }}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-testid="capabilities-open-mcp-settings"
            @click="openMcpSettingsWindow"
          >
            {{ t('analysis.capabilities.openSecuritySettings') }}
          </Button>
        </div>
      </div>

      <p v-if="error" class="cap-error" role="alert" data-testid="capabilities-error">
        {{ error }}
      </p>
      <p v-if="notice" class="cap-notice" role="status" data-testid="capabilities-notice">
        {{ notice }}
      </p>

      <!-- 默认权限模式门控 -->
      <section class="cap-section" data-testid="capabilities-permission-section">
        <div class="cap-section-header">
          <div>
            <h3>{{ t('analysis.capabilities.permissionTitle') }}</h3>
            <p class="cap-muted">{{ t('analysis.capabilities.permissionDescription') }}</p>
          </div>
          <div
            class="cap-mode-group"
            role="group"
            :aria-label="t('analysis.capabilities.permissionTitle')"
          >
            <Button
              type="button"
              size="sm"
              :variant="permissionMode === 'default' ? 'default' : 'outline'"
              data-testid="capabilities-permission-default"
              :disabled="busyKey === 'permissionMode'"
              @click="updatePermissionMode('default')"
            >
              {{ t('analysis.capabilities.permissionModes.default') }}
            </Button>
            <Button
              type="button"
              size="sm"
              :variant="permissionMode === 'full_access' ? 'default' : 'outline'"
              data-testid="capabilities-permission-full"
              :disabled="busyKey === 'permissionMode'"
              @click="updatePermissionMode('full_access')"
            >
              {{ t('analysis.capabilities.permissionModes.full_access') }}
            </Button>
          </div>
        </div>
        <p
          class="cap-badge-line"
          data-testid="capabilities-permission-mode"
          :data-mode="permissionMode"
        >
          {{
            t(
              permissionMode === 'default'
                ? 'analysis.capabilities.permissionDefaultActive'
                : 'analysis.capabilities.permissionFullActive'
            )
          }}
        </p>
      </section>

      <!-- MCP 服务门控与诊断 -->
      <section class="cap-section" data-testid="capabilities-mcp-section">
        <div class="cap-section-header">
          <div>
            <h3>{{ t('analysis.capabilities.mcpTitle') }}</h3>
            <p class="cap-muted">
              {{
                t(
                  mcpEnabled
                    ? 'analysis.capabilities.mcpMasterEnabled'
                    : 'analysis.capabilities.mcpMasterDisabled'
                )
              }}
            </p>
          </div>
          <div class="cap-actions">
            <Button
              type="button"
              size="sm"
              :variant="mcpEnabled ? 'outline' : 'default'"
              data-testid="capabilities-mcp-master-toggle"
              :disabled="busyKey === 'mcpMaster'"
              @click="toggleMcpMaster"
            >
              {{
                t(
                  mcpEnabled
                    ? 'analysis.capabilities.disableMcp'
                    : 'analysis.capabilities.enableMcp'
                )
              }}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="capabilities-open-mcp-hub"
              @click="openPluginsHub('plugins-mcp')"
            >
              {{ t('analysis.capabilities.manageMcp') }}
            </Button>
          </div>
        </div>

        <ul v-if="regularServers.length" class="cap-list" data-testid="capabilities-mcp-list">
          <li
            v-for="server in regularServers"
            :key="server.name"
            class="cap-item"
            :data-testid="`capability-mcp-row-${server.name}`"
          >
            <div class="cap-item-main">
              <div class="cap-item-title">
                <strong>{{ server.name }}</strong>
                <span class="cap-pill">{{ server.config.type }}</span>
                <span
                  class="cap-pill"
                  :class="
                    server.errorMessage
                      ? 'cap-pill--error'
                      : server.running
                        ? 'cap-pill--ok'
                        : 'cap-pill--muted'
                  "
                  :data-testid="`capability-mcp-state-${server.name}`"
                >
                  {{
                    server.errorMessage
                      ? t('settings.mcp.error')
                      : server.running
                        ? t('settings.mcp.running')
                        : t('settings.mcp.stopped')
                  }}
                </span>
                <span
                  class="cap-pill"
                  :class="isServerAuthorized(server.name) ? 'cap-pill--ok' : 'cap-pill--warn'"
                  :data-testid="`capability-mcp-auth-state-${server.name}`"
                  :data-authorized="String(isServerAuthorized(server.name))"
                >
                  {{
                    t(
                      isServerAuthorized(server.name)
                        ? 'analysis.capabilities.authorized'
                        : 'analysis.capabilities.revoked'
                    )
                  }}
                </span>
              </div>
              <p v-if="server.errorMessage" class="cap-error">{{ server.errorMessage }}</p>
            </div>
            <div class="cap-actions">
              <Button
                type="button"
                size="sm"
                :variant="isServerAuthorized(server.name) ? 'outline' : 'default'"
                :data-testid="`capability-mcp-auth-${server.name}`"
                :disabled="busyKey === `auth:${server.name}`"
                @click="toggleServerAuthorization(server.name)"
              >
                {{
                  t(
                    isServerAuthorized(server.name)
                      ? 'analysis.capabilities.revokeAccess'
                      : 'analysis.capabilities.grantAccess'
                  )
                }}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                :data-testid="`capability-mcp-diag-${server.name}`"
                :disabled="busyKey === `diag:${server.name}`"
                @click="inspectDiagnostics(server.name)"
              >
                {{ t('settings.mcp.diagnostics.title') }}
              </Button>
            </div>

            <div
              v-if="expandedDiagServer === server.name && diagnosticsByServer[server.name]"
              class="cap-diag"
              :data-testid="`capability-mcp-diag-panel-${server.name}`"
            >
              <div>
                <span>{{ t('settings.mcp.diagnostics.connectionState') }}:</span>
                <strong>
                  {{ diagnosticsByServer[server.name].connectionState }}
                  ({{ diagnosticsByServer[server.name].lifecycleStatus || '-' }})
                </strong>
              </div>
              <div>
                <span>{{ t('settings.mcp.diagnostics.transport') }}:</span>
                <span>{{ diagnosticsByServer[server.name].transport }}</span>
              </div>
              <div v-if="diagnosticsByServer[server.name].lastError" class="cap-error">
                <span>{{ t('settings.mcp.diagnostics.lastError') }}:</span>
                <span>{{ diagnosticsByServer[server.name].lastError }}</span>
              </div>
            </div>
          </li>
        </ul>
        <p v-else class="cap-muted">{{ t('analysis.capabilities.noMcpServers') }}</p>
      </section>

      <!-- 官方插件目录与生命周期 -->
      <section class="cap-section" data-testid="capabilities-plugins-section">
        <div class="cap-section-header">
          <div>
            <h3>{{ t('analysis.capabilities.pluginsTitle') }}</h3>
            <p class="cap-muted">{{ t('analysis.capabilities.pluginsDescription') }}</p>
          </div>
        </div>

        <ul v-if="plugins.length" class="cap-list" data-testid="capabilities-plugins-list">
          <li
            v-for="plugin in plugins"
            :key="plugin.id"
            class="cap-item"
            :data-testid="`capability-plugin-row-${plugin.id}`"
          >
            <div class="cap-item-main">
              <div class="cap-item-title">
                <strong>{{ plugin.name }}</strong>
                <span class="cap-pill">{{ plugin.version }}</span>
                <span
                  class="cap-pill"
                  :class="plugin.enabled ? 'cap-pill--ok' : 'cap-pill--muted'"
                  :data-testid="`capability-plugin-state-${plugin.id}`"
                  :data-enabled="String(plugin.enabled)"
                >
                  {{
                    plugin.enabled
                      ? t('settings.plugins.status.enabled')
                      : t('settings.plugins.status.disabled')
                  }}
                </span>
              </div>
              <p v-if="getPluginErrors(plugin).length" class="cap-error">
                {{ getPluginErrors(plugin).join(' · ') }}
              </p>
            </div>
            <div class="cap-actions">
              <Button
                type="button"
                size="sm"
                :variant="plugin.enabled ? 'outline' : 'default'"
                :data-testid="`capability-plugin-toggle-${plugin.id}`"
                :disabled="busyKey === `plugin:${plugin.id}`"
                @click="togglePlugin(plugin)"
              >
                {{ plugin.enabled ? t('settings.plugins.disable') : t('settings.plugins.enable') }}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                :data-testid="`capability-plugin-detail-${plugin.id}`"
                @click="openPluginDetail(plugin.id)"
              >
                {{ t('analysis.capabilities.openDetail') }}
              </Button>
            </div>
          </li>
        </ul>
        <p v-else class="cap-muted" data-testid="capabilities-plugins-empty">
          {{ t('analysis.capabilities.noPlugins') }}
        </p>
      </section>

      <!-- 扩展能力与外部渠道边界 -->
      <section class="cap-section" data-testid="capabilities-boundaries-section">
        <div class="cap-section-header">
          <div>
            <h3>{{ t('analysis.capabilities.boundariesTitle') }}</h3>
            <p class="cap-muted">{{ t('analysis.capabilities.boundariesDescription') }}</p>
          </div>
        </div>
        <ul class="cap-list">
          <li class="cap-item" data-testid="capability-boundary-ocr">
            <div class="cap-item-main">
              <div class="cap-item-title">
                <strong>{{ t('analysis.capabilities.boundaryOcr') }}</strong>
                <span
                  class="cap-pill"
                  :class="
                    ocrAvailable ? 'cap-pill--ok' : ocrStatus ? 'cap-pill--warn' : 'cap-pill--muted'
                  "
                  data-testid="capability-boundary-ocr-state"
                  :data-status="ocrStatus?.availability?.status ?? 'unknown'"
                >
                  {{
                    ocrAvailable
                      ? t('analysis.capabilities.boundaryReady')
                      : ocrUnavailableReason
                        ? t('analysis.capabilities.boundaryUnavailable', {
                            reason: ocrUnavailableReason
                          })
                        : t('analysis.capabilities.boundaryUnknown')
                  }}
                </span>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="capability-open-ocr-settings"
              @click="openSettingsRoute('settings-ocr')"
            >
              {{ t('analysis.capabilities.openSettings') }}
            </Button>
          </li>

          <li class="cap-item" data-testid="capability-boundary-cua">
            <div class="cap-item-main">
              <div class="cap-item-title">
                <strong>{{ t('analysis.capabilities.boundaryCua') }}</strong>
                <span
                  class="cap-pill"
                  :class="cuaPlugin?.enabled ? 'cap-pill--ok' : 'cap-pill--muted'"
                  data-testid="capability-boundary-cua-state"
                  :data-bundled="String(Boolean(cuaPlugin))"
                >
                  {{
                    !cuaPlugin
                      ? t('analysis.capabilities.boundaryCuaUnbundled')
                      : cuaPlugin.enabled
                        ? t('settings.plugins.status.enabled')
                        : t('settings.plugins.status.disabled')
                  }}
                </span>
              </div>
            </div>
          </li>

          <li class="cap-item" data-testid="capability-boundary-acp">
            <div class="cap-item-main">
              <div class="cap-item-title">
                <strong>{{ t('analysis.capabilities.boundaryAcp') }}</strong>
                <span
                  class="cap-pill"
                  :class="acpEnabled ? 'cap-pill--ok' : 'cap-pill--muted'"
                  data-testid="capability-boundary-acp-state"
                  :data-enabled="String(acpEnabled)"
                >
                  {{
                    t(
                      acpEnabled
                        ? 'analysis.capabilities.boundaryEnabled'
                        : 'analysis.capabilities.boundaryDisabled'
                    )
                  }}
                </span>
                <span
                  class="cap-pill"
                  :class="subagentEnabled ? 'cap-pill--ok' : 'cap-pill--muted'"
                  data-testid="capability-boundary-subagent-state"
                  :data-enabled="String(subagentEnabled)"
                >
                  {{
                    t(
                      subagentEnabled
                        ? 'analysis.capabilities.boundarySubagentEnabled'
                        : 'analysis.capabilities.boundarySubagentDisabled'
                    )
                  }}
                </span>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="capability-open-acp-settings"
              @click="openSettingsRoute('settings-acp')"
            >
              {{ t('analysis.capabilities.openSettings') }}
            </Button>
          </li>

          <li class="cap-item" data-testid="capability-boundary-remote">
            <div class="cap-item-main">
              <div class="cap-item-title">
                <strong>{{ t('analysis.capabilities.boundaryRemote') }}</strong>
                <span
                  class="cap-pill"
                  :class="
                    remoteErrorCount > 0
                      ? 'cap-pill--error'
                      : remoteEnabledCount > 0
                        ? 'cap-pill--ok'
                        : 'cap-pill--muted'
                  "
                  data-testid="capability-boundary-remote-state"
                  :data-enabled-count="String(remoteEnabledCount)"
                  :data-error-count="String(remoteErrorCount)"
                >
                  {{
                    remoteEnabledCount === 0 && remoteErrorCount === 0
                      ? t('analysis.capabilities.boundaryDisabled')
                      : t('analysis.capabilities.boundaryRemoteSummary', {
                          enabled: remoteEnabledCount,
                          errors: remoteErrorCount
                        })
                  }}
                </span>
              </div>
            </div>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              data-testid="capability-open-remote-settings"
              @click="openSettingsRoute('settings-remote')"
            >
              {{ t('analysis.capabilities.openSettings') }}
            </Button>
          </li>
        </ul>
      </section>
    </div>
  </details>
</template>

<style scoped>
.capabilities-panel {
  margin: 0 24px;
  border: 1px solid var(--analysis-line);
  border-radius: 10px;
  background: var(--analysis-surface);
}
.capabilities-panel summary {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 12px 16px;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}
.capabilities-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  padding: 0 16px 16px;
  border-top: 1px solid var(--analysis-line);
}
.cap-toolbar {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: center;
  justify-content: space-between;
  padding-top: 12px;
}
.cap-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--analysis-line);
}
.cap-section h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
}
.cap-section-header {
  display: flex;
  flex-wrap: wrap;
  gap: 10px;
  align-items: flex-start;
  justify-content: space-between;
}
.cap-actions,
.cap-mode-group {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  align-items: center;
}
.cap-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 0;
  margin: 0;
  list-style: none;
}
.cap-item {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border: 1px solid var(--analysis-line);
  border-radius: 8px;
  font-size: 12px;
}
.cap-item-main {
  flex: 1 1 260px;
  min-width: 0;
}
.cap-item-title {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  align-items: center;
}
.cap-pill {
  padding: 1px 6px;
  border: 1px solid var(--analysis-line);
  border-radius: 999px;
  font-size: 11px;
  color: var(--analysis-muted);
}
.cap-pill--ok {
  border-color: rgba(16, 185, 129, 0.45);
  color: #059669;
}
.cap-pill--warn {
  border-color: rgba(245, 158, 11, 0.45);
  color: #b45309;
}
.cap-pill--error {
  border-color: rgba(239, 68, 68, 0.5);
  color: var(--analysis-error);
}
.cap-pill--muted {
  color: var(--analysis-muted);
}
.cap-diag {
  flex: 1 0 100%;
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--analysis-bg);
  font-size: 12px;
}
.cap-badge-line,
.cap-muted,
.cap-notice,
.cap-error {
  margin: 0;
  font-size: 12px;
}
.cap-muted {
  color: var(--analysis-muted);
}
.cap-notice {
  color: var(--analysis-blue);
}
.cap-error {
  color: var(--analysis-error);
  word-break: break-word;
}
</style>
