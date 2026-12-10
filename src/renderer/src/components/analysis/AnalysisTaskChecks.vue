<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { Button } from '@shadcn/components/ui/button'
import { Input } from '@shadcn/components/ui/input'
import { createAnalysisClient } from '@api/AnalysisClient'
import { AnalysisErrorCodes } from '@shared/analysis'
import {
  AnalysisCheckScheduleInputSchema,
  type AnalysisCheckScheduleInput,
  type AnalysisCheckStatus
} from '@shared/analysisTaskCheck'

const props = defineProps<{ taskId: string }>()
const { t, locale } = useI18n()
const client = createAnalysisClient()
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
const initial = () => ({ time: '09:00', timezone: zone, enabled: true, notifyOnFailure: false })
const form = ref<AnalysisCheckScheduleInput>(initial())
const state = ref<AnalysisCheckStatus | null>(null)
const selectedRun = ref('')
const error = ref('')
const notice = ref('')
const working = ref(false)
const cancelling = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
let request = 0
let initialized = false
let disposed = false
const run = computed(() => {
  const runs = state.value?.runs ?? []
  return runs.find((item) => item.id === selectedRun.value) ?? runs[0]
})
const active = computed(() => state.value?.runs.find((item) => item.status === 'running'))
const parsed = computed(() => AnalysisCheckScheduleInputSchema.safeParse(form.value))
const stats = computed(() => ({
  total: state.value?.runs.length ?? 0,
  completed: state.value?.runs.filter((item) => item.status === 'completed').length ?? 0,
  failed: state.value?.runs.filter((item) => item.status === 'failed').length ?? 0
}))
function apply(next: AnalysisCheckStatus, syncForm = false) {
  if (disposed) return
  state.value = next
  if (syncForm || !initialized) {
    const schedule = next.schedule
    form.value = schedule
      ? {
          time: schedule.time,
          timezone: schedule.timezone,
          enabled: schedule.enabled,
          notifyOnFailure: schedule.notifyOnFailure
        }
      : initial()
  }
  initialized = true
}
function showError(cause: unknown) {
  const code = cause instanceof Error ? cause.message : ''
  error.value = AnalysisErrorCodes.some((item) => item === code)
    ? t('analysis.errors.' + code)
    : t('analysis.errors.STORAGE_ERROR')
}
async function load(announce = false) {
  const token = ++request
  try {
    const status = await client.taskCheckStatus(props.taskId)
    if (token === request) apply(status)
  } catch (cause) {
    if (!disposed && token === request && announce) showError(cause)
  }
}
function onToggle(event: Event) {
  if (timer) clearInterval(timer)
  timer = undefined
  if (!(event.target as HTMLDetailsElement).open) return
  void load(true)
  timer = setInterval(() => void load(), 1600)
}
onBeforeUnmount(() => {
  disposed = true
  request++
  if (timer) clearInterval(timer)
})
async function act(
  operation: () => Promise<AnalysisCheckStatus>,
  syncForm = false,
  message?: string
) {
  if (working.value) return
  error.value = ''
  notice.value = ''
  working.value = true
  try {
    const status = await operation()
    request++
    apply(status, syncForm)
    if (message) notice.value = t(message)
  } catch (cause) {
    showError(cause)
  } finally {
    working.value = false
  }
}
async function save() {
  if (!parsed.value.success) return
  const options = parsed.value.data
  await act(() => client.saveTaskCheck(props.taskId, options), true, 'analysis.checks.saved')
}
async function toggle() {
  if (!state.value?.schedule) return
  const enabled = !state.value.schedule.enabled
  await act(() => client.toggleTaskCheck(props.taskId, enabled), true)
}
async function remove() {
  await act(() => client.removeTaskCheck(props.taskId), true, 'analysis.checks.removed')
}
async function runNow() {
  selectedRun.value = ''
  await act(() => client.runTaskCheck(props.taskId))
}
async function cancel() {
  const id = active.value?.id
  if (!id || cancelling.value) return
  cancelling.value = true
  try {
    await client.cancelTaskCheck(props.taskId, id)
    await load(true)
  } catch (cause) {
    showError(cause)
  } finally {
    cancelling.value = false
  }
}
function date(timestamp: number, timeZone?: string) {
  return new Intl.DateTimeFormat(locale.value, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone
  }).format(timestamp)
}
</script>

<template>
  <details class="checks-panel" data-testid="analysis-task-checks" @toggle="onToggle">
    <summary>
      <Icon icon="lucide:calendar-clock" aria-hidden="true" />
      {{ t('analysis.checks.title') }}
      <small v-if="state?.schedule" class="check-muted">
        {{ t(state.schedule.enabled ? 'analysis.checks.on' : 'analysis.checks.paused') }}
      </small>
    </summary>
    <div class="checks-body">
      <div class="check-actions">
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-testid="check-run"
          :disabled="working || !!active"
          @click="runNow"
        >
          {{ t('analysis.checks.run') }}
        </Button>
        <Button
          v-if="active"
          type="button"
          variant="outline"
          size="sm"
          data-testid="check-cancel"
          :disabled="cancelling"
          @click="cancel"
        >
          {{ t('analysis.checks.cancel') }}
        </Button>
        <span v-if="active" role="status">{{ t('analysis.checks.status.running') }}</span>
      </div>
      <p v-if="error" class="check-error" role="alert" data-testid="check-error">{{ error }}</p>
      <p v-if="notice" role="status">{{ notice }}</p>

      <form class="check-form" @submit.prevent="save">
        <div class="check-fields">
          <label
            >{{ t('analysis.checks.time')
            }}<Input
              v-model="form.time"
              type="time"
              required
              :disabled="working"
              data-testid="check-time"
          /></label>
          <label
            >{{ t('analysis.checks.timezone')
            }}<Input
              v-model="form.timezone"
              required
              maxlength="128"
              :disabled="working"
              data-testid="check-zone"
          /></label>
        </div>
        <div class="check-actions">
          <label class="check-option"
            ><input v-model="form.enabled" type="checkbox" :disabled="working" />{{
              t('analysis.checks.enable')
            }}</label
          >
          <label class="check-option"
            ><input v-model="form.notifyOnFailure" type="checkbox" :disabled="working" />{{
              t('analysis.checks.notify')
            }}</label
          >
        </div>
        <div class="check-actions">
          <Button
            type="submit"
            size="sm"
            data-testid="check-save"
            :disabled="working || !parsed.success"
            >{{ t('analysis.checks.save') }}</Button
          >
          <Button
            v-if="state?.schedule"
            type="button"
            variant="outline"
            size="sm"
            data-testid="check-toggle"
            :disabled="working"
            @click="toggle"
          >
            {{ t(state.schedule.enabled ? 'analysis.checks.pause' : 'analysis.checks.resume') }}
          </Button>
          <Button
            v-if="state?.schedule"
            type="button"
            variant="ghost"
            size="sm"
            data-testid="check-remove"
            :disabled="working"
            @click="remove"
            >{{ t('analysis.checks.remove') }}</Button
          >
        </div>
        <p v-if="state?.schedule?.nextRunAt != null" class="check-muted" data-testid="check-next">
          {{
            t('analysis.checks.next', {
              time: date(state.schedule.nextRunAt, state.schedule.timezone),
              zone: state.schedule.timezone
            })
          }}
        </p>
        <p
          v-if="
            state?.schedule?.enabled &&
            (state.scheduler === 'stopped' || state.scheduler === 'error')
          "
          class="check-error"
          role="status"
        >
          {{ t('analysis.checks.schedulerUnavailable') }}
        </p>
      </form>

      <section v-if="state?.runs.length" class="check-history" data-testid="check-history">
        <div class="check-actions">
          <label
            >{{ t('analysis.checks.history') }}
            <select
              v-model="selectedRun"
              :aria-label="t('analysis.checks.history')"
              data-testid="check-run-select"
            >
              <option value="">{{ t('analysis.checks.latest') }}</option>
              <option v-for="record in state.runs" :key="record.id" :value="record.id">
                {{ date(record.scheduledAt) }} ·
                {{ t('analysis.checks.reason.' + record.reason) }} ·
                {{ t('analysis.checks.status.' + record.status) }}
              </option>
            </select>
          </label>
          <span class="check-muted">{{ t('analysis.checks.stats', stats) }}</span>
        </div>
        <div v-if="run" data-testid="check-run-result" :data-status="run.status">
          <p class="check-result-heading">
            <strong>{{ t('analysis.checks.status.' + run.status) }}</strong>
            · {{ t('analysis.checks.reason.' + run.reason) }} · {{ date(run.scheduledAt) }}
          </p>
          <p v-if="run.result" class="check-muted">
            {{
              t('analysis.checks.summary', {
                ...run.result.checked,
                issues: run.result.issueCount
              })
            }}
          </p>
          <p v-if="run.error && !run.result" class="check-error">
            {{ t('analysis.checks.failure.' + run.error) }}
          </p>
          <ul v-if="run.result?.issues.length" class="check-issues">
            <li v-for="issue in run.result.issues" :key="issue.kind + issue.id">
              <strong>{{ issue.name }}</strong>
              · {{ t('analysis.checks.kinds.' + issue.kind) }} ·
              {{ t('analysis.checks.issues.' + issue.code) }}
            </li>
          </ul>
          <p
            v-if="run.result && run.result.issueCount > run.result.issues.length"
            class="check-muted"
          >
            {{ t('analysis.checks.more', { count: run.result.issues.length }) }}
          </p>
        </div>
      </section>
    </div>
  </details>
</template>

<style scoped>
.checks-panel {
  margin: 0 24px;
  padding: 11px 0;
  border-bottom: 1px solid var(--border);
  font-size: 0.875rem;
}
summary {
  display: flex;
  align-items: center;
  gap: 8px;
  font-weight: 650;
  cursor: pointer;
}
summary:focus-visible {
  outline: 2px solid var(--analysis-blue);
  outline-offset: 2px;
}
.checks-body,
.check-form,
.check-history {
  display: grid;
  gap: 8px;
  padding-top: 9px;
}
.check-form,
.check-history {
  border-top: 1px solid var(--border);
}
.check-fields {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(2, minmax(0, 220px));
}
label {
  display: grid;
  gap: 4px;
  font-size: 0.8125rem;
  min-width: 0;
}
.check-option {
  display: flex;
  flex-direction: row;
  align-items: center;
  gap: 6px;
}
.check-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 12px;
  align-items: center;
}
.check-muted {
  color: var(--muted-foreground);
  font-size: 0.8125rem;
}
.check-error,
.check-issues {
  color: var(--destructive);
}
.check-issues {
  list-style: disc;
  margin: 4px 0;
  padding-inline-start: 24px;
  overflow-wrap: anywhere;
}
.check-result-heading {
  margin-top: 7px;
}
select {
  background: var(--background);
  border-radius: 5px;
  border: 1px solid var(--border);
  padding: 4px 7px;
}
@media (max-width: 850px) {
  .checks-panel {
    margin-inline: 12px;
  }
}
</style>
