<template>
  <section class="flex flex-col gap-3">
    <div class="flex items-center gap-3 h-10">
      <div
        class="flex items-center gap-2 text-sm font-medium shrink-0 min-w-[220px]"
        :dir="langStore.dir"
      >
        <Icon icon="lucide:file-text" class="w-4 h-4 text-muted-foreground" />
        <span class="truncate">{{ t('settings.common.loggingEnabled') }}</span>
        <DcButton
          variant="ghost"
          size="sm"
          class="shrink-0 ltr:ml-2 rtl:mr-2"
          :dir="langStore.dir"
          @click="openLogFolder"
        >
          <Icon icon="lucide:external-link" class="w-4 h-4 text-muted-foreground" />
          <span class="text-sm font-medium">{{ t('settings.common.openLogFolder') }}</span>
        </DcButton>
      </div>
      <Switch
        id="logging-switch"
        class="ml-auto"
        :model-value="loggingEnabled"
        @update:model-value="handleLoggingChange"
      />
    </div>

    <div
      data-testid="logging-diagnostics-card"
      class="flex flex-col gap-3 rounded-lg border border-border/60 bg-card/30 p-3.5 text-xs"
      :dir="langStore.dir"
    >
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2">
          <Icon icon="lucide:shield-check" class="h-4 w-4 shrink-0 text-muted-foreground" />
          <span class="text-sm font-medium">{{ t('settings.common.loggingAudit.title') }}</span>
          <DcBadge
            v-if="diagnostics"
            data-testid="logging-audit-status"
            :data-status="diagnostics.auditStatus"
            variant="secondary"
            :class="auditBadgeClass"
          >
            {{ t('settings.common.loggingAudit.status.' + diagnostics.auditStatus) }}
          </DcBadge>
        </div>
        <DcButton
          variant="outline"
          size="sm"
          data-testid="logging-refresh-diagnostics"
          :disabled="isLoadingDiagnostics"
          @click="void loadDiagnostics()"
        >
          <Icon icon="lucide:refresh-cw" class="h-3.5 w-3.5 text-muted-foreground" />
          <span>{{ t('settings.common.loggingAudit.refresh') }}</span>
        </DcButton>
      </div>

      <p class="leading-5 text-muted-foreground">
        {{ t('settings.common.loggingAudit.policyDescription') }}
      </p>

      <p v-if="diagnosticsError" data-testid="logging-audit-error" class="text-destructive">
        {{ diagnosticsError }}
      </p>

      <div v-else-if="diagnostics" class="grid gap-2">
        <div class="grid gap-1 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-start">
          <span class="text-muted-foreground">{{
            t('settings.common.loggingAudit.profileIsolation')
          }}</span>
          <span
            data-testid="logging-profile-isolation"
            :class="
              diagnostics.isolatedProfile
                ? 'font-medium text-emerald-700 dark:text-emerald-300'
                : 'font-medium text-destructive'
            "
          >
            {{
              diagnostics.isolatedProfile
                ? t('settings.common.loggingAudit.isolatedOk')
                : t('settings.common.loggingAudit.isolatedAttention')
            }}
          </span>
        </div>

        <div class="grid gap-1 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-start">
          <span class="text-muted-foreground">{{
            t('settings.common.loggingAudit.privacyMode')
          }}</span>
          <span data-testid="logging-privacy-mode" class="text-foreground">
            {{
              diagnostics.privacyModeEnabled
                ? t('settings.common.loggingAudit.enabled')
                : t('settings.common.loggingAudit.disabled')
            }}
          </span>
        </div>

        <div class="grid gap-1 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-start">
          <span class="text-muted-foreground">{{
            t('settings.common.loggingAudit.userDataDir')
          }}</span>
          <code
            data-testid="logging-userdata-dir"
            class="break-all rounded bg-muted/60 px-1.5 py-0.5 text-[11px] text-foreground"
            >{{ diagnostics.userDataDir }}</code
          >
        </div>

        <div class="grid gap-1 sm:grid-cols-[9rem_minmax(0,1fr)] sm:items-start">
          <span class="text-muted-foreground">{{ t('settings.common.loggingAudit.logsDir') }}</span>
          <code
            data-testid="logging-logs-dir"
            class="break-all rounded bg-muted/60 px-1.5 py-0.5 text-[11px] text-foreground"
            >{{ diagnostics.logsDir }}</code
          >
        </div>

        <div
          data-testid="logging-files-list"
          class="mt-1 divide-y divide-border/70 rounded-md border border-border/70 bg-background/60"
        >
          <div
            v-for="file in diagnostics.files"
            :key="file.name"
            :data-testid="'logging-file-' + file.name"
            class="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
          >
            <span class="font-mono text-[11px] font-medium text-foreground">{{ file.name }}</span>
            <span v-if="!file.exists" class="text-muted-foreground">
              {{ t('settings.common.loggingAudit.fileMissing') }}
            </span>
            <span v-else class="text-muted-foreground">
              {{
                t('settings.common.loggingAudit.fileSummary', {
                  size: formatBytes(file.bytes),
                  valid: file.validRecordCount,
                  invalid: file.invalidLineCount,
                  sensitive: file.sensitivePatternHits
                })
              }}
            </span>
          </div>
        </div>
      </div>
    </div>

    <Dialog v-model:open="isLoggingDialogOpen" @update:open="cancelLoggingChange">
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{{ t('settings.common.loggingDialogTitle') }}</DialogTitle>
          <DialogDescription>
            <div class="space-y-2">
              <p>
                {{
                  newLoggingValue
                    ? t('settings.common.loggingEnableDesc')
                    : t('settings.common.loggingDisableDesc')
                }}
              </p>
              <p>{{ t('settings.common.loggingRestartNotice') }}</p>
            </div>
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <DcButton variant="outline" @click="cancelLoggingChange">{{
            t('common.cancel')
          }}</DcButton>
          <DcButton @click="confirmLoggingChange">{{ t('common.confirm') }}</DcButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  </section>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { DcBadge } from '@dc-ui/components/badge'
import { DcButton } from '@dc-ui/components/button'
import { Switch } from '@shadcn/components/ui/switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@shadcn/components/ui/dialog'
import { createConfigClient } from '@api/ConfigClient'
import type { LoggingDiagnostics } from '@shared/contracts/routes'
import { useUiSettingsStore } from '@/stores/uiSettingsStore'
import { useLanguageStore } from '@/stores/language'

const { t } = useI18n()
const configClient = createConfigClient()
const uiSettingsStore = useUiSettingsStore()
const langStore = useLanguageStore()

const loggingEnabled = computed(() => uiSettingsStore.loggingEnabled)
const isLoggingDialogOpen = ref(false)
const newLoggingValue = ref(false)
const diagnostics = shallowRef<LoggingDiagnostics | null>(null)
const isLoadingDiagnostics = ref(false)
const diagnosticsError = ref('')
let disposed = false
let diagnosticsToken = 0

const auditBadgeClass = computed(() => {
  const status = diagnostics.value?.auditStatus
  if (status === 'clean') {
    return 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  }
  if (status === 'attention') {
    return 'border-destructive/30 bg-destructive/10 text-destructive'
  }
  return 'border-border/60 text-muted-foreground'
})

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1024)} KB`
}

async function loadDiagnostics(): Promise<void> {
  const token = ++diagnosticsToken
  isLoadingDiagnostics.value = true
  diagnosticsError.value = ''
  try {
    const result = await configClient.getLoggingDiagnostics()
    if (disposed || token !== diagnosticsToken) return
    diagnostics.value = result
  } catch {
    if (disposed || token !== diagnosticsToken) return
    diagnosticsError.value = t('settings.common.loggingAudit.loadError')
  } finally {
    if (!disposed && token === diagnosticsToken) {
      isLoadingDiagnostics.value = false
    }
  }
}

const handleLoggingChange = (value: boolean) => {
  newLoggingValue.value = value
  isLoggingDialogOpen.value = true
}

const cancelLoggingChange = () => {
  isLoggingDialogOpen.value = false
}

const confirmLoggingChange = () => {
  uiSettingsStore.setLoggingEnabled(newLoggingValue.value)
  isLoggingDialogOpen.value = false
}

const openLogFolder = () => {
  void configClient.openLoggingFolder()
}

onMounted(() => {
  void loadDiagnostics()
})

onBeforeUnmount(() => {
  disposed = true
  diagnosticsToken += 1
})
</script>
