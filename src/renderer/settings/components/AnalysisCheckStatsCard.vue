<template>
  <Card data-testid="analysis-checks-card" class="overflow-hidden border-none bg-card shadow-none">
    <CardHeader class="pb-4">
      <div class="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div class="space-y-1">
          <CardTitle>{{ t('settings.dashboard.analysisChecks.title') }}</CardTitle>
          <CardDescription>
            {{ t('settings.dashboard.analysisChecks.description') }}
          </CardDescription>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <DcBadge
            v-if="stats"
            data-testid="analysis-checks-scheduled-badge"
            variant="secondary"
            class="border-border/60 text-muted-foreground"
          >
            {{
              t('settings.dashboard.analysisChecks.scheduledBadge', {
                count: stats.summary.scheduledTaskCount
              })
            }}
          </DcBadge>
          <DcBadge
            v-if="stats && stats.summary.activeRuns > 0"
            data-testid="analysis-checks-active-badge"
            variant="secondary"
            class="border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300"
          >
            {{
              t('settings.dashboard.analysisChecks.activeBadge', {
                count: stats.summary.activeRuns
              })
            }}
          </DcBadge>
        </div>
      </div>
    </CardHeader>

    <CardContent class="space-y-4">
      <div
        v-if="errorMessage"
        data-testid="analysis-checks-error"
        class="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive"
      >
        {{ errorMessage }}
      </div>

      <div
        v-if="isLoading && !stats"
        class="h-24 animate-pulse rounded-lg bg-muted/60"
        data-testid="analysis-checks-loading"
      ></div>

      <template v-else-if="stats">
        <div
          v-if="
            stats.summary.scheduledTaskCount > 0 &&
            (stats.scheduler === 'stopped' || stats.scheduler === 'error')
          "
          class="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-xs text-destructive"
          role="status"
        >
          {{ t('analysis.checks.schedulerUnavailable') }}
        </div>

        <div class="dashboard-checks-summary-grid grid gap-3">
          <div data-testid="analysis-checks-total" class="rounded-lg bg-muted/35 px-4 py-3">
            <p class="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
              {{ t('settings.dashboard.analysisChecks.summary.totalRuns') }}
            </p>
            <p class="mt-1 text-lg font-bold tabular-nums tracking-tight">
              {{ formatCount(stats.summary.totalRuns) }}
            </p>
          </div>

          <div data-testid="analysis-checks-completed" class="rounded-lg bg-muted/35 px-4 py-3">
            <p class="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
              {{ t('settings.dashboard.analysisChecks.summary.completedRuns') }}
            </p>
            <p
              class="mt-1 text-lg font-bold tabular-nums tracking-tight text-emerald-700 dark:text-emerald-300"
            >
              {{ formatCount(stats.summary.completedRuns) }}
            </p>
          </div>

          <div data-testid="analysis-checks-failed" class="rounded-lg bg-muted/35 px-4 py-3">
            <p class="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
              {{ t('settings.dashboard.analysisChecks.summary.failedRuns') }}
            </p>
            <p class="mt-1 text-lg font-bold tabular-nums tracking-tight text-destructive">
              {{ formatCount(stats.summary.failedRuns) }}
            </p>
          </div>

          <div data-testid="analysis-checks-cancelled" class="rounded-lg bg-muted/35 px-4 py-3">
            <p class="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
              {{ t('settings.dashboard.analysisChecks.summary.cancelledRuns') }}
            </p>
            <p class="mt-1 text-lg font-bold tabular-nums tracking-tight text-muted-foreground">
              {{ formatCount(stats.summary.cancelledRuns) }}
            </p>
          </div>
        </div>

        <div
          v-if="stats.tasks.length === 0"
          data-testid="analysis-checks-empty"
          class="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground"
        >
          {{ t('settings.dashboard.analysisChecks.empty') }}
        </div>

        <div v-else data-testid="analysis-checks-task-list" class="divide-y divide-border">
          <div
            v-for="item in stats.tasks"
            :key="item.taskId"
            data-testid="analysis-checks-task-row"
            :data-task-id="item.taskId"
            class="flex flex-col gap-3 py-3 md:flex-row md:items-center md:justify-between"
          >
            <div class="min-w-0 flex-1 space-y-1">
              <div class="flex flex-wrap items-center gap-2">
                <p class="truncate text-sm font-medium text-foreground" :title="item.taskTitle">
                  {{ item.taskTitle }}
                </p>
                <DcBadge
                  variant="secondary"
                  :class="scheduleBadgeClass(item.schedule)"
                  data-testid="analysis-checks-task-schedule"
                >
                  {{ scheduleBadgeText(item.schedule) }}
                </DcBadge>
                <DcBadge
                  v-if="item.lastRun"
                  variant="secondary"
                  :class="runStatusBadgeClass(item.lastRun.status)"
                  data-testid="analysis-checks-task-last-status"
                >
                  {{ t('analysis.checks.status.' + item.lastRun.status) }}
                </DcBadge>
              </div>
              <p class="text-xs text-muted-foreground">
                {{
                  t('settings.dashboard.analysisChecks.taskCounts', {
                    total: formatCount(item.counts.total),
                    completed: formatCount(item.counts.completed),
                    failed: formatCount(item.counts.failed),
                    cancelled: formatCount(item.counts.cancelled)
                  })
                }}
                <template v-if="item.lastRun">
                  ·
                  {{
                    t('settings.dashboard.analysisChecks.lastRunAt', {
                      time: formatDateTime(item.lastRun.scheduledAt)
                    })
                  }}
                </template>
                <template v-else>
                  · {{ t('settings.dashboard.analysisChecks.neverRun') }}
                </template>
              </p>
            </div>

            <div class="shrink-0">
              <DcButton
                type="button"
                variant="outline"
                size="sm"
                data-testid="analysis-checks-inspect"
                :aria-expanded="selectedTaskId === item.taskId"
                @click="void toggleTaskHistory(item.taskId)"
              >
                {{
                  selectedTaskId === item.taskId
                    ? t('settings.dashboard.analysisChecks.actions.hideHistory')
                    : t('settings.dashboard.analysisChecks.actions.viewHistory')
                }}
              </DcButton>
            </div>
          </div>
        </div>

        <section
          v-if="selectedTask"
          data-testid="analysis-checks-history-panel"
          :data-task-id="selectedTask.taskId"
          class="space-y-3 rounded-lg border border-border bg-muted/20 p-4"
        >
          <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div class="min-w-0">
              <h4 class="truncate text-sm font-semibold text-foreground">
                {{
                  t('settings.dashboard.analysisChecks.historyTitle', {
                    task: selectedTask.taskTitle
                  })
                }}
              </h4>
              <p
                v-if="selectedTask.schedule?.nextRunAt != null"
                class="text-xs text-muted-foreground"
              >
                {{
                  t('analysis.checks.next', {
                    time: formatDateTime(
                      selectedTask.schedule.nextRunAt,
                      selectedTask.schedule.timezone
                    ),
                    zone: selectedTask.schedule.timezone
                  })
                }}
              </p>
            </div>
            <DcButton
              type="button"
              variant="ghost"
              size="sm"
              data-testid="analysis-checks-history-close"
              @click="closeTaskHistory"
            >
              {{ t('settings.dashboard.analysisChecks.actions.hideHistory') }}
            </DcButton>
          </div>

          <div
            v-if="detailError"
            data-testid="analysis-checks-history-error"
            class="text-xs text-destructive"
          >
            {{ detailError }}
          </div>
          <div
            v-else-if="isDetailLoading && !selectedStatus"
            class="h-16 animate-pulse rounded-md bg-muted/60"
          ></div>
          <div
            v-else-if="!selectedStatus || selectedStatus.runs.length === 0"
            data-testid="analysis-checks-history-empty"
            class="text-xs text-muted-foreground"
          >
            {{ t('settings.dashboard.analysisChecks.historyEmpty') }}
          </div>
          <ul v-else class="space-y-2">
            <li
              v-for="run in selectedStatus.runs"
              :key="run.id"
              data-testid="analysis-checks-history-item"
              :data-status="run.status"
              :data-reason="run.reason"
              class="space-y-1.5 rounded-md border border-border/80 bg-card px-3 py-2.5 text-xs"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="flex flex-wrap items-center gap-2">
                  <DcBadge variant="secondary" :class="runStatusBadgeClass(run.status)">
                    {{ t('analysis.checks.status.' + run.status) }}
                  </DcBadge>
                  <span class="text-muted-foreground">
                    {{ t('analysis.checks.reason.' + run.reason) }}
                  </span>
                </div>
                <span class="tabular-nums text-muted-foreground">
                  {{ formatDateTime(run.scheduledAt) }}
                </span>
              </div>

              <p v-if="run.result" class="text-muted-foreground">
                {{
                  t('analysis.checks.summary', {
                    ...run.result.checked,
                    issues: run.result.issueCount
                  })
                }}
              </p>
              <p v-if="run.error && !run.result" class="text-destructive">
                {{ t('analysis.checks.failure.' + run.error) }}
              </p>
              <ul
                v-if="run.result?.issues.length"
                class="list-disc space-y-0.5 pl-5 text-destructive"
              >
                <li v-for="issue in run.result.issues" :key="issue.kind + issue.id">
                  <strong>{{ issue.name }}</strong>
                  · {{ t('analysis.checks.kinds.' + issue.kind) }} ·
                  {{ t('analysis.checks.issues.' + issue.code) }}
                </li>
              </ul>
              <p
                v-if="run.result && run.result.issueCount > run.result.issues.length"
                class="text-muted-foreground"
              >
                {{ t('analysis.checks.more', { count: run.result.issues.length }) }}
              </p>
            </li>
          </ul>
        </section>
      </template>
    </CardContent>
  </Card>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { DcButton } from '@dc-ui/components/button'
import { DcBadge } from '@dc-ui/components/badge'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@shadcn/components/ui/card'
import { createAnalysisClient } from '@api/AnalysisClient'
import type {
  AnalysisCheckRun,
  AnalysisCheckStats,
  AnalysisCheckStatus
} from '@shared/analysisTaskCheck'

const props = defineProps<{
  formatCount?: (value: number) => string
}>()

const { t, locale } = useI18n()
const analysisClient = createAnalysisClient()

const isLoading = shallowRef(true)
const errorMessage = shallowRef('')
const stats = shallowRef<AnalysisCheckStats | null>(null)
const selectedTaskId = shallowRef<string | null>(null)
const selectedStatus = shallowRef<AnalysisCheckStatus | null>(null)
const isDetailLoading = shallowRef(false)
const detailError = shallowRef('')

let disposed = false
let statsToken = 0
let detailToken = 0

const selectedTask = computed(() => {
  if (!selectedTaskId.value || !stats.value) return null
  return stats.value.tasks.find((item) => item.taskId === selectedTaskId.value) ?? null
})

function formatCount(value: number): string {
  return props.formatCount ? props.formatCount(value) : String(value)
}

function formatDateTime(timestamp: number, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat(locale.value, {
      dateStyle: 'medium',
      timeStyle: 'short',
      timeZone
    }).format(timestamp)
  } catch {
    return new Intl.DateTimeFormat(locale.value, {
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(timestamp)
  }
}

function scheduleBadgeText(schedule: AnalysisCheckStatus['schedule']): string {
  if (!schedule) {
    return t('settings.dashboard.analysisChecks.schedule.manualOnly')
  }
  return schedule.enabled
    ? t('settings.dashboard.analysisChecks.schedule.enabled', { time: schedule.time })
    : t('settings.dashboard.analysisChecks.schedule.paused', { time: schedule.time })
}

function scheduleBadgeClass(schedule: AnalysisCheckStatus['schedule']): string {
  if (!schedule) {
    return 'border-border/60 text-muted-foreground'
  }
  if (schedule.enabled) {
    return 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  }
  return 'border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300'
}

function runStatusBadgeClass(status: AnalysisCheckRun['status']): string {
  if (status === 'completed') {
    return 'border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
  }
  if (status === 'failed') {
    return 'border-destructive/20 bg-destructive/10 text-destructive'
  }
  if (status === 'running' || status === 'queued') {
    return 'border-amber-500/20 bg-amber-500/10 text-amber-700 dark:text-amber-300'
  }
  return 'border-border/60 text-muted-foreground'
}

async function loadTaskHistory(taskId: string): Promise<void> {
  const token = ++detailToken
  isDetailLoading.value = true
  detailError.value = ''
  try {
    const nextStatus = await analysisClient.taskCheckStatus(taskId)
    if (disposed || token !== detailToken || selectedTaskId.value !== taskId) {
      return
    }
    selectedStatus.value = nextStatus
  } catch {
    if (disposed || token !== detailToken || selectedTaskId.value !== taskId) {
      return
    }
    detailError.value = t('settings.dashboard.analysisChecks.loadError')
  } finally {
    if (!disposed && token === detailToken) {
      isDetailLoading.value = false
    }
  }
}

async function loadStats(): Promise<void> {
  const token = ++statsToken
  isLoading.value = true
  errorMessage.value = ''
  try {
    const nextStats = await analysisClient.taskCheckStats()
    if (disposed || token !== statsToken) {
      return
    }
    stats.value = nextStats
    if (selectedTaskId.value) {
      const stillPresent = nextStats.tasks.some((item) => item.taskId === selectedTaskId.value)
      if (!stillPresent) {
        closeTaskHistory()
      } else {
        await loadTaskHistory(selectedTaskId.value)
      }
    }
  } catch {
    if (disposed || token !== statsToken) {
      return
    }
    errorMessage.value = t('settings.dashboard.analysisChecks.loadError')
  } finally {
    if (!disposed && token === statsToken) {
      isLoading.value = false
    }
  }
}

async function toggleTaskHistory(taskId: string): Promise<void> {
  if (selectedTaskId.value === taskId) {
    closeTaskHistory()
    return
  }
  selectedTaskId.value = taskId
  selectedStatus.value = null
  await loadTaskHistory(taskId)
}

function closeTaskHistory(): void {
  detailToken += 1
  selectedTaskId.value = null
  selectedStatus.value = null
  detailError.value = ''
  isDetailLoading.value = false
}

defineExpose({
  refresh: loadStats
})

onMounted(() => {
  void loadStats()
})

onBeforeUnmount(() => {
  disposed = true
  statsToken += 1
  detailToken += 1
})
</script>

<style scoped>
.dashboard-checks-summary-grid {
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 10rem), 1fr));
}
</style>
