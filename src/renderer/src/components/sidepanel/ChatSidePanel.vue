<template>
  <div
    data-testid="chat-side-panel-shell"
    class="chat-side-panel-shell h-full min-h-0 overflow-hidden"
    :class="[
      isSidepanelFullscreenActive ? 'absolute inset-0 w-full' : 'relative shrink-0',
      { 'chat-side-panel-shell--resizing': isResizing }
    ]"
    :style="shellStyle"
    :data-workspace-fullscreen="String(isWorkspaceFullscreenActive)"
    :data-browser-fullscreen="String(isBrowserFullscreenActive)"
    :data-tape-inspector-fullscreen="String(isTapeInspectorFullscreenActive)"
  >
    <aside
      v-if="shouldShow || layoutWidth > 0"
      class="chat-side-panel-surface absolute inset-y-0 flex h-full min-h-0 w-full origin-right flex-col bg-background"
      :class="[
        isSidepanelFullscreenActive
          ? 'inset-x-0 border shadow-xl'
          : 'right-0 border-l border-border/70',
        panelVisible
          ? 'translate-x-0 opacity-100'
          : 'pointer-events-none translate-x-3 opacity-0 shadow-none',
        {
          'chat-side-panel-surface--fullscreen-enter': fullscreenMotionState === 'expanding',
          'chat-side-panel-surface--fullscreen-exit': fullscreenMotionState === 'collapsing'
        }
      ]"
    >
      <button
        v-if="panelVisible && !isSidepanelFullscreenActive"
        data-testid="chat-side-panel-resize-handle"
        class="absolute inset-y-0 left-0 w-1 -translate-x-1/2 cursor-col-resize"
        type="button"
        @mousedown="startResize"
      ></button>

      <div class="flex h-11 items-center justify-between border-b border-border/70 px-3">
        <div class="flex items-center gap-1">
          <button
            class="inline-flex h-7 items-center gap-1.5 rounded-md border-b-2 px-2.5 text-xs transition-colors"
            :class="
              sidepanelStore.activeTab === 'workspace'
                ? 'border-foreground text-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            "
            type="button"
            @click="sidepanelStore.openWorkspace(props.sessionId)"
          >
            <Icon icon="lucide:folder" class="size-3.5" />
            <span>{{ t('analysis.file') }}</span>
          </button>
          <button
            v-if="props.sessionId"
            class="inline-flex h-7 items-center gap-1.5 rounded-md border-b-2 px-2.5 text-xs transition-colors"
            :class="
              sidepanelStore.activeTab === 'browser'
                ? 'border-foreground text-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            "
            type="button"
            @click="sidepanelStore.openBrowser()"
          >
            <span>{{ t('common.browser.name') }}</span>
          </button>
          <button
            v-if="props.sessionId && sidepanelStore.mcpAppPreviewOwnerId"
            data-testid="mcp-app-sidepanel-tab"
            class="inline-flex h-7 items-center gap-1.5 rounded-md border-b-2 px-2.5 text-xs transition-colors"
            :class="
              sidepanelStore.activeTab === 'mcp-app'
                ? 'border-foreground text-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            "
            type="button"
            @click="sidepanelStore.openMcpAppPreview(sidepanelStore.mcpAppPreviewOwnerId)"
          >
            <span>{{ t('mcp.apps.title') }}</span>
          </button>
          <button
            v-if="props.sessionId && uiSettingsStore.traceDebugEnabled"
            data-testid="tape-inspector-sidepanel-tab"
            class="inline-flex h-7 items-center gap-1.5 rounded-md border-b-2 px-2.5 text-xs transition-colors"
            :class="
              sidepanelStore.activeTab === 'tape-inspector'
                ? 'border-foreground text-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            "
            type="button"
            @click="sidepanelStore.openTapeInspector(props.sessionId)"
          >
            <span>{{ t('tapeInspector.title') }}</span>
          </button>
        </div>

        <DcButton
          variant="ghost"
          size="icon"
          icon="lucide:x"
          :label="t('common.close')"
          :tooltip="t('common.close')"
          class="h-7 w-7 text-muted-foreground hover:text-foreground"
          @click="sidepanelStore.closePanel()"
        />
      </div>

      <Transition
        name="panel-content"
        mode="out-in"
        @before-leave="panelContentLeaving = true"
        @after-leave="panelContentLeaving = false"
        @leave-cancelled="panelContentLeaving = false"
      >
        <WorkspacePanel
          v-if="props.sessionId && sidepanelStore.activeTab === 'workspace'"
          :session-id="props.sessionId"
          :workspace-path="props.workspacePath"
          :is-fullscreen="isWorkspaceFullscreenActive"
          @toggle-fullscreen="toggleWorkspaceFullscreen"
          @insert-file-reference="handleWorkspaceInsertFileReference"
        />
        <div
          v-else-if="!props.sessionId && sidepanelStore.activeTab === 'workspace'"
          data-testid="draft-workspace-panel"
          class="flex min-h-0 flex-1 flex-col"
        >
          <div
            class="flex items-center justify-between border-b border-border/60 px-4 py-2.5 text-xs"
          >
            <div class="flex items-center gap-1.5 font-medium text-foreground">
              <Icon icon="lucide:folder-tree" class="size-3.5 text-muted-foreground" />
              <span>{{ t('analysis.file') }}</span>
            </div>
            <button
              type="button"
              class="inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              @click="openDraftWorkspaceFolder"
            >
              <Icon icon="lucide:folder-open" class="size-3.5" />
              <span>{{ t('common.project.openFolder') }}</span>
            </button>
          </div>
          <div class="flex-1 p-4 text-xs text-muted-foreground">
            <p v-if="props.workspacePath" class="truncate text-foreground/80">
              {{ props.workspacePath }}
            </p>
            <p class="mt-2">{{ t('chat.workspace.files.empty') }}</p>
          </div>
        </div>
        <BrowserPanel
          v-else-if="props.sessionId && sidepanelStore.activeTab === 'browser'"
          :session-id="props.sessionId"
          :is-fullscreen="isBrowserFullscreenActive"
          @toggle-fullscreen="toggleBrowserFullscreen"
        />
        <TapeInspectorPanel
          v-else-if="
            props.sessionId &&
            sidepanelStore.activeTab === 'tape-inspector' &&
            uiSettingsStore.traceDebugEnabled &&
            shouldShow
          "
          :session-id="props.sessionId"
          :open-request="sidepanelStore.tapeInspectorOpenRequest"
          :is-fullscreen="isTapeInspectorFullscreenActive"
          @toggle-fullscreen="toggleTapeInspectorFullscreen"
          @open-message-diagnostics="inspectorDiagnosticsTarget = $event"
        />
      </Transition>
      <div
        v-show="sidepanelStore.activeTab === 'mcp-app' && !panelContentLeaving"
        id="mcp-app-sidepanel-outlet"
        data-testid="mcp-app-sidepanel-outlet"
        class="min-h-0 flex-1"
      />
    </aside>
    <TraceDialog
      :message-id="inspectorDiagnosticsTarget?.messageId ?? null"
      :request-seq="inspectorDiagnosticsTarget?.requestSeq"
      @close="inspectorDiagnosticsTarget = null"
    />
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { DcButton } from '@dc-ui/components/button'
import { createBrowserClient } from '@api/BrowserClient'
import { createProjectClient } from '@api/ProjectClient'
import { useProjectStore } from '@/stores/ui/project'
import BrowserPanel from './BrowserPanel.vue'
import WorkspacePanel from './WorkspacePanel.vue'
import TapeInspectorPanel from '@/components/tape-inspector/TapeInspectorPanel.vue'
import type { TapeInspectorMessageDiagnosticsTarget } from '@/components/tape-inspector/model'
import TraceDialog from '@/components/trace/TraceDialog.vue'
import { WORKSPACE_EVENTS } from '@/events'
import { useSidepanelStore } from '@/stores/ui/sidepanel'
import { useUiSettingsStore } from '@/stores/uiSettingsStore'

const props = defineProps<{
  sessionId: string | null
  workspacePath: string | null
}>()

const { t } = useI18n()
const sidepanelStore = useSidepanelStore()
const uiSettingsStore = useUiSettingsStore()
const browserClient = createBrowserClient()
const projectClient = createProjectClient()
const projectStore = useProjectStore()
const PANEL_MOTION_MS = 220
const FULLSCREEN_MOTION_MS = 180
let stopBrowserOpenRequestedListener: (() => void) | null = null
let resizeCleanup: (() => void) | null = null
let pendingResizeWidth: number | null = null
let resizeFrame: number | null = null
let panelMotionTimer: number | null = null
let panelMotionFrame: number | null = null
let fullscreenMotionTimer: number | null = null

const shouldShow = computed(
  () =>
    sidepanelStore.open && (Boolean(props.sessionId) || sidepanelStore.activeTab === 'workspace')
)

const openDraftWorkspaceFolder = async () => {
  if (props.workspacePath) {
    await projectClient.openDirectory(props.workspacePath).catch(() => undefined)
    return
  }
  const picked = await projectClient.selectDirectory().catch(() => null)
  if (picked) {
    await projectStore.selectProject(picked, 'manual')
  }
}
const layoutWidth = ref(shouldShow.value ? sidepanelStore.width : 0)
const panelVisible = ref(shouldShow.value)
const isResizing = ref(false)
const panelContentLeaving = ref(false)
const isWorkspaceFullscreen = ref(false)
const isBrowserFullscreen = ref(false)
const isTapeInspectorFullscreen = ref(false)
const inspectorDiagnosticsTarget = ref<TapeInspectorMessageDiagnosticsTarget | null>(null)
const fullscreenMotionState = ref<'expanding' | 'collapsing' | null>(null)

const isWorkspaceFullscreenActive = computed(() => {
  return isWorkspaceFullscreen.value && shouldShow.value && sidepanelStore.activeTab === 'workspace'
})
const isBrowserFullscreenActive = computed(() => {
  return isBrowserFullscreen.value && shouldShow.value && sidepanelStore.activeTab === 'browser'
})
const isTapeInspectorFullscreenActive = computed(() => {
  return (
    isTapeInspectorFullscreen.value &&
    shouldShow.value &&
    sidepanelStore.activeTab === 'tape-inspector'
  )
})
const isSidepanelFullscreenActive = computed(
  () =>
    isWorkspaceFullscreenActive.value ||
    isBrowserFullscreenActive.value ||
    isTapeInspectorFullscreenActive.value
)

const shellStyle = computed(() => {
  return {
    width: isSidepanelFullscreenActive.value ? '100%' : `${layoutWidth.value}px`,
    ...(isSidepanelFullscreenActive.value ? { zIndex: 'var(--dc-z-sidepanel)' } : {})
  }
})

const handleBrowserOpenRequested = (payload: {
  sessionId: string
  windowId: number
  url: string
  source: 'agent' | 'user'
  runId?: string
  version: number
}) => {
  if (!props.sessionId || payload.sessionId !== props.sessionId) {
    return
  }

  if (payload.source !== 'agent' || sidepanelStore.open) {
    sidepanelStore.openBrowser()
  }
}

const clearPanelMotionHandles = () => {
  if (panelMotionTimer !== null) {
    window.clearTimeout(panelMotionTimer)
    panelMotionTimer = null
  }

  if (panelMotionFrame !== null) {
    window.cancelAnimationFrame(panelMotionFrame)
    panelMotionFrame = null
  }
}

const clearFullscreenMotionHandle = () => {
  if (fullscreenMotionTimer !== null) {
    window.clearTimeout(fullscreenMotionTimer)
    fullscreenMotionTimer = null
  }

  fullscreenMotionState.value = null
}

const applyPendingResize = () => {
  resizeFrame = null
  if (pendingResizeWidth === null) {
    return
  }

  sidepanelStore.setWidth(pendingResizeWidth)
  pendingResizeWidth = null
}

const stopResizeTracking = () => {
  resizeCleanup?.()
  resizeCleanup = null

  if (resizeFrame !== null) {
    window.cancelAnimationFrame(resizeFrame)
    resizeFrame = null
  }

  if (pendingResizeWidth !== null) {
    sidepanelStore.setWidth(pendingResizeWidth)
    pendingResizeWidth = null
  }
}

const resetWorkspaceFullscreen = () => {
  isWorkspaceFullscreen.value = false
  clearFullscreenMotionHandle()
}

const resetBrowserFullscreen = () => {
  isBrowserFullscreen.value = false
  clearFullscreenMotionHandle()
}

const resetTapeInspectorFullscreen = () => {
  isTapeInspectorFullscreen.value = false
  clearFullscreenMotionHandle()
}

const toggleWorkspaceFullscreen = () => {
  if (!shouldShow.value || sidepanelStore.activeTab !== 'workspace') {
    return
  }

  clearFullscreenMotionHandle()
  fullscreenMotionState.value = isWorkspaceFullscreen.value ? 'collapsing' : 'expanding'
  fullscreenMotionTimer = window.setTimeout(() => {
    fullscreenMotionTimer = null
    fullscreenMotionState.value = null
  }, FULLSCREEN_MOTION_MS)
  isWorkspaceFullscreen.value = !isWorkspaceFullscreen.value
}

const toggleBrowserFullscreen = () => {
  if (!shouldShow.value || sidepanelStore.activeTab !== 'browser') {
    return
  }

  clearFullscreenMotionHandle()
  fullscreenMotionState.value = isBrowserFullscreen.value ? 'collapsing' : 'expanding'
  fullscreenMotionTimer = window.setTimeout(() => {
    fullscreenMotionTimer = null
    fullscreenMotionState.value = null
  }, FULLSCREEN_MOTION_MS)
  isBrowserFullscreen.value = !isBrowserFullscreen.value
}

const toggleTapeInspectorFullscreen = () => {
  if (!shouldShow.value || sidepanelStore.activeTab !== 'tape-inspector') {
    return
  }

  clearFullscreenMotionHandle()
  fullscreenMotionState.value = isTapeInspectorFullscreen.value ? 'collapsing' : 'expanding'
  fullscreenMotionTimer = window.setTimeout(() => {
    fullscreenMotionTimer = null
    fullscreenMotionState.value = null
  }, FULLSCREEN_MOTION_MS)
  isTapeInspectorFullscreen.value = !isTapeInspectorFullscreen.value
}

const handleWorkspaceInsertFileReference = (filePath: string) => {
  const sessionId = props.sessionId?.trim()
  const targetPath = filePath.trim()
  if (!sessionId || !targetPath) {
    return
  }

  window.dispatchEvent(
    new CustomEvent(WORKSPACE_EVENTS.INSERT_REFERENCE_REQUESTED, {
      detail: {
        sessionId,
        filePath: targetPath
      }
    })
  )
}

const startResize = (event: MouseEvent) => {
  event.preventDefault()

  if (isSidepanelFullscreenActive.value) {
    return
  }

  stopResizeTracking()
  isResizing.value = true

  const startX = event.clientX
  const startWidth = sidepanelStore.width

  const onMouseMove = (moveEvent: MouseEvent) => {
    pendingResizeWidth = startWidth - (moveEvent.clientX - startX)

    if (resizeFrame === null) {
      resizeFrame = window.requestAnimationFrame(applyPendingResize)
    }
  }

  const onMouseUp = () => {
    isResizing.value = false
    stopResizeTracking()
  }

  window.addEventListener('mousemove', onMouseMove, { passive: true })
  window.addEventListener('mouseup', onMouseUp, { once: true })
  resizeCleanup = () => {
    window.removeEventListener('mousemove', onMouseMove)
    window.removeEventListener('mouseup', onMouseUp)
    isResizing.value = false
  }
}

watch(shouldShow, (visible) => {
  clearPanelMotionHandles()
  stopResizeTracking()

  if (!visible) {
    resetWorkspaceFullscreen()
    resetBrowserFullscreen()
    resetTapeInspectorFullscreen()
  }

  if (visible) {
    layoutWidth.value = sidepanelStore.width
    panelMotionFrame = window.requestAnimationFrame(() => {
      panelMotionFrame = null
      panelVisible.value = true
    })
    return
  }

  panelVisible.value = false
  panelMotionTimer = window.setTimeout(() => {
    panelMotionTimer = null
    if (!shouldShow.value) {
      layoutWidth.value = 0
    }
  }, PANEL_MOTION_MS)
})

watch(
  () => sidepanelStore.activeTab,
  (activeTab) => {
    if (activeTab !== 'workspace') {
      resetWorkspaceFullscreen()
    }
    if (activeTab !== 'browser') {
      resetBrowserFullscreen()
    }
    if (activeTab !== 'tape-inspector') {
      resetTapeInspectorFullscreen()
    }
  }
)

watch(
  () => [uiSettingsStore.traceDebugEnabled, props.sessionId, sidepanelStore.activeTab] as const,
  ([enabled, sessionId, activeTab]) => {
    if (activeTab !== 'tape-inspector') return
    if (!sessionId) {
      sidepanelStore.closePanel()
      return
    }
    if (!enabled && sidepanelStore.open) sidepanelStore.openWorkspace(sessionId)
  },
  { immediate: true }
)

watch(
  () => props.sessionId,
  (sessionId, previousSessionId) => {
    if (!sessionId || sessionId !== previousSessionId) {
      resetWorkspaceFullscreen()
      resetBrowserFullscreen()
      resetTapeInspectorFullscreen()
      inspectorDiagnosticsTarget.value = null
    }
  }
)

watch(
  () => sidepanelStore.width,
  (width) => {
    if (shouldShow.value || layoutWidth.value > 0) {
      layoutWidth.value = width
    }
  }
)

onMounted(() => {
  stopBrowserOpenRequestedListener = browserClient.onOpenRequestedForCurrentWindow(
    handleBrowserOpenRequested
  )
})

onBeforeUnmount(() => {
  clearPanelMotionHandles()
  clearFullscreenMotionHandle()
  stopResizeTracking()
  stopBrowserOpenRequestedListener?.()
  stopBrowserOpenRequestedListener = null
})
</script>

<style scoped>
.chat-side-panel-shell {
  contain: layout style paint;
}

.chat-side-panel-surface {
  backface-visibility: hidden;
  transform: translateZ(0);
  transition-duration: var(--dc-motion-default);
  transition-property: transform, opacity;
  transition-timing-function: var(--dc-ease-out-express);
  will-change: transform, opacity;
}

.chat-side-panel-surface--fullscreen-enter {
  animation: workspace-panel-fullscreen-enter 180ms var(--dc-ease-out-express);
}

.chat-side-panel-surface--fullscreen-exit {
  animation: workspace-panel-fullscreen-exit 180ms var(--dc-ease-out-express);
}

.chat-side-panel-shell--resizing .chat-side-panel-surface {
  transition: none;
}

.panel-content-enter-active,
.panel-content-leave-active {
  transition: opacity var(--dc-motion-fast) var(--dc-ease-out-soft);
}

.panel-content-enter-from,
.panel-content-leave-to {
  opacity: 0;
}

@keyframes workspace-panel-fullscreen-enter {
  from {
    opacity: 0.94;
    transform: translateZ(0) scale(0.985);
  }

  to {
    opacity: 1;
    transform: translateZ(0) scale(1);
  }
}

@keyframes workspace-panel-fullscreen-exit {
  from {
    opacity: 1;
    transform: translateZ(0) scale(1);
  }

  to {
    opacity: 0.94;
    transform: translateZ(0) scale(0.985);
  }
}

@media (prefers-reduced-motion: reduce) {
  .chat-side-panel-surface {
    transition: none;
  }

  .panel-content-enter-active,
  .panel-content-leave-active {
    transition: none;
  }

  .chat-side-panel-surface--fullscreen-enter,
  .chat-side-panel-surface--fullscreen-exit {
    animation: none;
  }
}
</style>
