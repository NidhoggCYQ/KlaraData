<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { Button } from '@shadcn/components/ui/button'
import { Input } from '@shadcn/components/ui/input'
import { createAnalysisClient } from '@api/AnalysisClient'
import ReportBodyEditor from './ReportBodyEditor.vue'
import type { FrozenReportBody, ReportBody } from '@shared/analysisReportBody'
import { AnalysisErrorCodes, type AnalysisTask } from '@shared/analysis'
import {
  REPORT_TEMPLATES,
  type ReportAnswer,
  type ReportExportKind,
  type ReportOptions,
  type ReportRecord,
  type ReportTemplate
} from '@shared/analysisReport'
const props = defineProps<{
  task: AnalysisTask
  initialTarget?: { kind: 'run' | 'turn'; id: string } | null
  initialReportId?: string
}>()
const { t, locale } = useI18n()
const client = createAnalysisClient()
const records = ref<ReportRecord[]>([])
const body = ref<ReportBody>([])
const bodyValid = ref(true)
const previousId = ref('')
const nextId = ref('')
const comparison = ref<{
  previous: FrozenReportBody | null
  next: FrozenReportBody | null
  previousRecord: ReportRecord
  nextRecord: ReportRecord
} | null>(null)
const readyReports = computed(() => records.value.filter((record) => record.status === 'ready'))
watch([previousId, nextId], () => {
  comparison.value = null
})
const title = ref(props.task.title)
const selected = ref('')
const format = ref<ReportOptions['format']>('a4')
const template = ref<ReportTemplate>('standard')
const reportLocale = ref<ReportOptions['locale']>(locale.value.startsWith('zh') ? 'zh-CN' : 'en-US')
const working = ref(false)
const loading = ref(true)
const error = ref('')
const notice = ref('')
const activeId = ref(props.initialReportId ?? '')
let interval: ReturnType<typeof setInterval> | undefined
let disposed = false
const answers = computed(() =>
  [
    ...props.task.turns
      .filter(
        (turn) =>
          turn.state === 'answered' && turn.review.confirmed && turn.answer.status === 'published'
      )
      .map((turn) => ({
        kind: 'turn' as const,
        id: turn.id,
        candidateHash: turn.answer.candidateHash,
        label: `${t('analysis.reports.turnKind')} · ${turn.question}`,
        publishedAt: turn.answer.publishedAt!
      })),
    ...props.task.runs
      .filter((run) => run.answer.status === 'published')
      .map((run) => ({
        kind: 'run' as const,
        id: run.id,
        candidateHash: run.answer.candidateHash,
        label: `${t('analysis.reports.runKind')} · ${run.plan.question || run.measureLabel}`,
        publishedAt: run.answer.publishedAt!
      }))
  ].sort((left, right) => right.publishedAt.localeCompare(left.publishedAt))
)
const key = (answer: { kind: string; id: string }) => `${answer.kind}:${answer.id}`
const answer = computed(() => answers.value.find((answer) => key(answer) === selected.value))
watch(
  [answers, () => props.initialTarget],
  () => {
    const initial =
      props.initialTarget &&
      answers.value.find(
        (answer) =>
          answer.kind === props.initialTarget?.kind && answer.id === props.initialTarget.id
      )
    if (initial) selected.value = key(initial)
    else if (!answers.value.some((answer) => key(answer) === selected.value))
      selected.value = answers.value[0] ? key(answers.value[0]) : ''
  },
  { immediate: true }
)
function showError(cause: unknown) {
  const code =
    cause instanceof Error &&
    AnalysisErrorCodes.includes(cause.message as (typeof AnalysisErrorCodes)[number])
      ? cause.message
      : 'STORAGE_ERROR'
  error.value = t(`analysis.errors.${code}`)
}
function poll() {
  if (interval) clearInterval(interval)
  interval = undefined
  if (records.value.some((record) => record.status === 'rendering'))
    interval = setInterval(() => {
      void load(false)
    }, 1000)
}
async function focusReport(id?: string) {
  if (!id || !records.value.some((record) => record.id === id)) return
  activeId.value = id
  await nextTick()
  document.getElementById('report-panel-' + id)?.scrollIntoView({ block: 'nearest' })
}
watch(
  () => props.initialReportId,
  (id) => {
    void focusReport(id)
  }
)
async function load(initial = true) {
  try {
    const result = await client.reports(props.task.id)
    if (disposed) return
    records.value = result
    poll()
    if (initial) await focusReport(props.initialReportId)
  } catch (cause) {
    if (!disposed) showError(cause)
  } finally {
    if (initial) loading.value = false
  }
}
async function act(action: () => Promise<void>) {
  if (working.value) return
  working.value = true
  error.value = ''
  notice.value = ''
  try {
    await action()
  } catch (cause) {
    showError(cause)
  } finally {
    working.value = false
  }
}
function upsert(record: ReportRecord) {
  activeId.value = record.id
  records.value = [record, ...records.value.filter((item) => item.id !== record.id)]
  poll()
}
async function generate() {
  if (!answer.value || !title.value.trim() || !bodyValid.value) return
  const reference: ReportAnswer = {
    kind: answer.value.kind,
    id: answer.value.id,
    candidateHash: answer.value.candidateHash
  }
  await act(async () => {
    upsert(
      await client.createReport(props.task.id, {
        requestId: crypto.randomUUID(),
        answer: reference,
        options: {
          format: format.value,
          locale: reportLocale.value,
          title: title.value.trim(),
          ...(template.value !== 'standard' ? { template: template.value } : {})
        },
        ...(body.value.length ? { body: body.value } : {})
      })
    )
  })
}
async function reuse(record: ReportRecord) {
  await act(async () => {
    if (!answers.value.some((item) => key(item) === key(record.answer)))
      throw new Error('NOT_FOUND')
    const saved = await client.reportContents(props.task.id, record.id)
    selected.value = key(record.answer)
    title.value = record.options.title
    format.value = record.options.format
    template.value = record.options.template ?? 'standard'
    reportLocale.value = record.options.locale
    body.value =
      saved.body?.map((block) => {
        if (block.kind !== 'node') return block
        const { node: _frozen, ...reference } = block
        return reference
      }) ?? []
    await nextTick()
    document.querySelector('.report-form')?.scrollIntoView({ block: 'nearest' })
  })
}
async function compareReports() {
  const previousRecord = readyReports.value.find((record) => record.id === previousId.value)
  const nextRecord = readyReports.value.find((record) => record.id === nextId.value)
  if (!previousRecord || !nextRecord || previousRecord.id === nextRecord.id) return
  await act(async () => {
    const [a, b] = await Promise.all([
      client.reportContents(props.task.id, previousRecord.id),
      client.reportContents(props.task.id, nextRecord.id)
    ])
    comparison.value = { previous: a.body, next: b.body, previousRecord, nextRecord }
  })
}
type FrozenBlock = FrozenReportBody[number]
const compareRows = computed(() => {
  const a = comparison.value?.previous ?? []
  const b = comparison.value?.next ?? []
  const ids = new Set([...a.map((block) => block.id), ...b.map((block) => block.id)])
  return [...ids].flatMap((id) => {
    const oldIndex = a.findIndex((block) => block.id === id)
    const newIndex = b.findIndex((block) => block.id === id)
    const before = a[oldIndex]
    const after = b[newIndex]
    if (oldIndex === newIndex && JSON.stringify(before) === JSON.stringify(after)) return []
    return [
      {
        id,
        before,
        after,
        oldIndex,
        newIndex,
        status: !before ? 'added' : !after ? 'removed' : 'changed'
      }
    ]
  })
})
function describeBlock(block: FrozenBlock | undefined) {
  if (!block) return '—'
  if ('text' in block) return block.text
  if (block.kind === 'node')
    return (
      'v' +
      block.graphVersion +
      ' · ' +
      [block.node.title, block.node.detail].filter(Boolean).join(' · ')
    )
  const run = props.task.runs.find((item) => item.id === block.runId)
  if (block.kind === 'fact') {
    const value = run?.values.find((item) => item.id === block.valueId)
    if (value) return [value.category, value.value, value.unit].filter(Boolean).join(' · ')
  }
  return run?.plan.question || run?.measureLabel || block.runId
}
async function retry(record: ReportRecord) {
  await act(async () => {
    upsert(await client.retryReport(props.task.id, record.id))
  })
}
async function cancel(record: ReportRecord) {
  await act(async () => {
    await client.cancelReport(props.task.id, record.id)
    await load(false)
  })
}
async function save(record: ReportRecord, kind: ReportExportKind) {
  await act(async () => {
    const path = await client.saveReport(props.task.id, record.id, kind)
    if (path) notice.value = t('analysis.reports.saved', { path })
  })
}
async function open(record: ReportRecord) {
  await act(async () => {
    await client.openReport(props.task.id, record.id)
  })
}
async function reveal(record: ReportRecord) {
  await act(async () => {
    await client.revealReport(props.task.id, record.id)
  })
}
const last = (record: ReportRecord) => record.attempts.at(-1)!
const date = (value: string) => new Date(value).toLocaleString()
const size = (bytes: number) =>
  `${(bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 })} KB`
onMounted(() => {
  void load()
})
onBeforeUnmount(() => {
  disposed = true
  if (interval) clearInterval(interval)
})
</script>
<template>
  <section
    class="analysis-reports"
    data-testid="analysis-reports"
    :aria-label="t('analysis.reports.title')"
  >
    <div class="reports-heading">
      <div>
        <h2>{{ t('analysis.reports.title') }}</h2>
        <p class="analysis-muted">{{ t('analysis.reports.intro') }}</p>
      </div>
      <button type="button" class="analysis-button" :disabled="working" @click="load(false)">
        <Icon icon="lucide:refresh-cw" aria-hidden="true" />{{ t('analysis.reports.refresh') }}
      </button>
    </div>
    <p v-if="error" class="analysis-error reports-error" role="alert" data-testid="report-error">
      {{ error }}
    </p>
    <p v-if="notice" class="analysis-notice" role="status" data-testid="report-notice">
      {{ notice }}
    </p>
    <form v-if="answers.length" class="report-form" @submit.prevent="generate">
      <label class="report-wide"
        >{{ t('analysis.reports.answer')
        }}<select v-model="selected" data-testid="report-answer" :disabled="working">
          <option v-for="item in answers" :key="key(item)" :value="key(item)">
            {{ item.label }} · {{ date(item.publishedAt) }}
          </option>
        </select></label
      >
      <label class="report-wide"
        >{{ t('analysis.reports.reportTitle')
        }}<Input v-model="title" data-testid="report-title" maxlength="160" :disabled="working"
      /></label>
      <label
        >{{ t('analysis.reports.format')
        }}<select v-model="format" data-testid="report-format" :disabled="working">
          <option value="a4">{{ t('analysis.reports.a4') }}</option>
          <option value="slides">{{ t('analysis.reports.slides') }}</option>
        </select></label
      >
      <label
        >{{ t('analysis.reports.language')
        }}<select v-model="reportLocale" data-testid="report-language" :disabled="working">
          <option value="zh-CN">简体中文</option>
          <option value="en-US">English</option>
        </select></label
      >
      <label class="report-wide"
        >{{ t('analysis.reports.template')
        }}<select v-model="template" data-testid="report-template" :disabled="working">
          <option v-for="item in REPORT_TEMPLATES" :key="item" :value="item">
            {{ t(`analysis.reports.templates.${item}`) }}
          </option>
        </select>
        <span class="analysis-muted" data-testid="report-template-hint">{{
          t(`analysis.reports.templateDescriptions.${template}`)
        }}</span></label
      >
      <ReportBodyEditor
        v-if="answer"
        v-model="body"
        class="report-wide"
        :task="task"
        :answer="answer"
        :disabled="working"
        @valid="bodyValid = $event"
      />
      <div class="report-form-actions report-wide">
        <p class="analysis-muted">{{ t('analysis.reports.freezeHint') }}</p>
        <Button
          type="submit"
          data-testid="report-create"
          :disabled="working || !answer || !title.trim() || !bodyValid"
          ><Icon
            :icon="working ? 'lucide:loader-circle' : 'lucide:file-down'"
            :class="{ spinning: working }"
            aria-hidden="true"
          />{{ t('analysis.reports.generate') }}</Button
        >
      </div>
    </form>
    <div v-else class="reports-empty" data-testid="report-no-answer">
      <Icon icon="lucide:file-check-2" aria-hidden="true" />
      <h3>{{ t('analysis.reports.needPublished') }}</h3>
      <p class="analysis-muted">{{ t('analysis.reports.needPublishedHint') }}</p>
    </div>
    <div class="reports-history-heading">
      <h3>{{ t('analysis.reports.history') }}</h3>
      <span class="analysis-muted">{{ records.length }}</span>
    </div>
    <p v-if="loading" class="analysis-muted" role="status">{{ t('analysis.working') }}</p>
    <p v-else-if="!records.length" class="analysis-muted">{{ t('analysis.reports.noReports') }}</p>
    <details v-if="readyReports.length > 1" class="report-compare">
      <summary>{{ t('analysis.reportBody.compare') }}</summary>
      <div class="report-compare-fields">
        <label
          >{{ t('analysis.reportBody.before') }}
          <select v-model="previousId" data-testid="report-compare-before" :disabled="working">
            <option value="" disabled>{{ t('analysis.reportBody.chooseReport') }}</option>
            <option v-for="record in readyReports" :key="record.id" :value="record.id">
              {{ record.options.title }} · {{ date(record.createdAt) }}
            </option>
          </select>
        </label>
        <label
          >{{ t('analysis.reportBody.after') }}
          <select v-model="nextId" data-testid="report-compare-after" :disabled="working">
            <option value="" disabled>{{ t('analysis.reportBody.chooseReport') }}</option>
            <option v-for="record in readyReports" :key="record.id" :value="record.id">
              {{ record.options.title }} · {{ date(record.createdAt) }}
            </option>
          </select>
        </label>
        <Button
          size="sm"
          type="button"
          variant="outline"
          data-testid="report-compare"
          :disabled="working || !previousId || !nextId || previousId === nextId"
          @click="compareReports"
          >{{ t('analysis.reportBody.compare') }}</Button
        >
      </div>
      <div v-if="comparison" class="report-diffs" data-testid="report-differences">
        <p
          v-if="
            comparison.previousRecord.answer.candidateHash !==
            comparison.nextRecord.answer.candidateHash
          "
        >
          {{ t('analysis.reportBody.answerChanged') }}
        </p>
        <p v-if="!compareRows.length">{{ t('analysis.reportBody.same') }}</p>
        <ol v-else class="report-diff-list">
          <li v-for="row in compareRows" :key="row.id">
            <strong
              >{{ t('analysis.reportBody.changes.' + row.status) }} ·
              {{ t('analysis.reportBody.kinds.' + (row.after ?? row.before)!.kind) }}</strong
            >
            <div class="report-compare-fields">
              <p>
                {{ t('analysis.reportBody.before') }}
                {{ row.oldIndex >= 0 ? '(' + (row.oldIndex + 1) + ')' : '' }} ·
                {{ describeBlock(row.before) }}
              </p>
              <p>
                {{ t('analysis.reportBody.after') }}
                {{ row.newIndex >= 0 ? '(' + (row.newIndex + 1) + ')' : '' }} ·
                {{ describeBlock(row.after) }}
              </p>
            </div>
          </li>
        </ol>
      </div>
    </details>
    <ol v-if="records.length" class="report-list">
      <li
        v-for="record in records"
        :key="record.id"
        class="report-entry"
        :class="{ 'report-active': activeId === record.id }"
        :id="'report-panel-' + record.id"
        :data-testid="`report-${record.id}`"
        :data-report-status="record.status"
      >
        <div class="report-entry-title">
          <h4>{{ record.options.title }}</h4>
          <span
            :class="['report-status', `status-${record.status}`]"
            :data-testid="`report-status-${record.id}`"
            role="status"
            ><Icon
              v-if="record.status === 'rendering'"
              icon="lucide:loader-circle"
              class="spinning"
              aria-hidden="true"
            />{{
              record.status === 'rendering'
                ? t(`analysis.reports.stages.${record.stage}`)
                : t(`analysis.reports.status.${record.status}`)
            }}</span
          >
        </div>
        <p class="analysis-muted report-meta">
          {{
            t(record.options.format === 'a4' ? 'analysis.reports.a4' : 'analysis.reports.slides')
          }}
          · {{ t(`analysis.reports.templates.${record.options.template ?? 'standard'}`) }} ·
          {{ date(record.createdAt)
          }}<template v-if="last(record).pages">
            · {{ t('analysis.reports.pages', { count: last(record).pages }) }} ·
            {{ size(last(record).bytes!) }}</template
          >
          · {{ t('analysis.reports.attempts', { count: record.attempts.length }) }}
        </p>
        <p
          v-if="last(record).error"
          class="analysis-notice"
          :data-testid="`report-attempt-error-${record.id}`"
        >
          {{ t(`analysis.errors.${last(record).error}`) }}
        </p>
        <p class="report-fingerprint">
          {{ t('analysis.reports.fingerprint') }} <span>{{ record.snapshotHash }}</span>
        </p>
        <div class="report-actions">
          <Button
            v-if="record.status === 'ready'"
            type="button"
            size="sm"
            variant="outline"
            :data-testid="'report-reuse-' + record.id"
            :disabled="working"
            @click="reuse(record)"
          >
            {{ t('analysis.reportBody.reuse') }}
          </Button>
          <template v-if="record.status === 'ready'"
            ><Button
              type="button"
              variant="outline"
              :data-testid="`report-open-${record.id}`"
              :disabled="working"
              @click="open(record)"
              >{{ t('analysis.reports.preview') }}</Button
            ><Button
              type="button"
              :data-testid="`report-save-${record.id}`"
              :disabled="working"
              @click="save(record, 'pdf')"
              >{{ t('analysis.reports.savePdf') }}</Button
            ><Button
              type="button"
              variant="outline"
              :data-testid="'report-bundle-' + record.id"
              :disabled="working"
              @click="save(record, 'bundle')"
              >{{ t('analysis.reports.saveBundle') }}</Button
            ><button
              type="button"
              class="analysis-button"
              :disabled="working"
              @click="reveal(record)"
            >
              {{ t('analysis.reports.reveal') }}
            </button></template
          >
          <button
            type="button"
            class="analysis-button"
            :data-testid="`report-evidence-${record.id}`"
            :disabled="working || record.status === 'rendering'"
            @click="save(record, 'evidence')"
          >
            {{ t('analysis.reports.saveEvidence') }}
          </button>
          <button
            v-if="record.status === 'rendering'"
            type="button"
            class="analysis-button"
            :data-testid="`report-cancel-${record.id}`"
            :disabled="working"
            @click="cancel(record)"
          >
            {{ t('analysis.reports.cancel') }}
          </button>
          <button
            v-else
            type="button"
            class="analysis-button"
            :data-testid="`report-retry-${record.id}`"
            :disabled="working"
            @click="retry(record)"
          >
            {{
              t(
                record.status === 'ready' ? 'analysis.reports.regenerate' : 'analysis.reports.retry'
              )
            }}
          </button>
        </div>
        <details class="report-attempts">
          <summary>{{ t('analysis.reports.attemptHistory') }}</summary>
          <ul>
            <li v-for="attempt in record.attempts" :key="attempt.number">
              <span
                >{{ t('analysis.reports.attempt', { number: attempt.number }) }} ·
                {{ date(attempt.startedAt) }} ·
                {{ t(`analysis.reports.status.${attempt.status}`) }}</span
              >
              <p v-if="attempt.error">{{ t(`analysis.errors.${attempt.error}`) }}</p>
            </li>
          </ul>
        </details>
      </li>
    </ol>
    <p class="analysis-muted reports-footer">{{ t('analysis.reports.outputHint') }}</p>
  </section>
</template>
<style scoped>
.report-compare {
  border: 1px solid var(--border);
  padding: 8px 12px;
}
.report-compare summary {
  cursor: pointer;
  font-weight: 600;
}
.report-compare-fields {
  display: flex;
  flex-wrap: wrap;
  gap: 8px 14px;
  align-items: end;
  margin-top: 8px;
}
.report-compare-fields label {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.report-compare-fields select {
  border: 1px solid var(--border);
  border-radius: 5px;
  max-width: min(320px, 75vw);
  padding: 6px;
  background: var(--background);
}
.report-diffs {
  margin-top: 8px;
  font-size: 0.875rem;
}
.report-diff-list {
  list-style: disc;
  padding-inline-start: 20px;
}
.report-diff-list li + li {
  border-top: 1px solid var(--border);
  margin-top: 6px;
  padding-top: 6px;
}
.report-diff-list p {
  flex: 1 1 220px;
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.analysis-reports {
  padding: 24px 28px 40px;
  width: 100%;
  max-width: 1340px;
  margin-inline: auto;
}
.reports-heading,
.reports-history-heading,
.report-entry-title {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}
.reports-heading {
  align-items: flex-start;
}
.reports-heading h2 {
  font-size: 18px;
  font-weight: 600;
  margin: 0 0 8px;
}
.reports-heading > button {
  flex-shrink: 0;
}
.report-form {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 18px;
  margin-top: 25px;
  padding-bottom: 25px;
  border-bottom: 1px solid var(--border);
}
.report-wide {
  grid-column: 1/-1;
}
.report-form-actions {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 18px;
}
.report-form-actions p {
  margin: 0;
  max-width: 72ch;
}
.report-form-actions button {
  flex-shrink: 0;
}
.reports-history-heading {
  margin: 28px 0 6px;
  justify-content: flex-start;
}
.reports-history-heading h3 {
  font-size: 14px;
  font-weight: 600;
}
.report-list {
  list-style: none;
  margin: 0;
  padding: 0;
}
.report-entry {
  padding: 22px 0;
  border-bottom: 1px solid var(--border);
}
.report-entry-title h4 {
  font-size: 15px;
  font-weight: 600;
  overflow-wrap: anywhere;
  margin: 0;
}
.report-status {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
  font-size: 12px;
  color: var(--analysis-muted);
}
.report-status svg {
  width: 14px;
  height: 14px;
}
.status-ready,
.status-rendering {
  color: var(--analysis-blue);
}
.report-meta {
  margin: 8px 0;
}
.report-fingerprint {
  font-size: 11px;
  color: var(--analysis-muted);
  overflow-wrap: anywhere;
  line-height: 1.7;
  margin: 10px 0 14px;
}
.report-fingerprint span {
  font-variant-numeric: tabular-nums;
}
.report-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 9px;
}
.report-attempts {
  font-size: 12px;
  color: var(--analysis-muted);
  margin-top: 15px;
}
.report-attempts summary {
  cursor: pointer;
}
.report-attempts li {
  padding-top: 10px;
}
.reports-footer {
  margin: 28px 0 0;
  max-width: 85ch;
}
.reports-empty {
  padding: 28px 0 12px;
  max-width: 70ch;
}
.reports-empty > svg {
  color: var(--analysis-blue);
  width: 25px;
  height: 25px;
  margin-bottom: 14px;
}
.reports-empty h3 {
  font-size: 16px;
  font-weight: 600;
}
.reports-error {
  padding-inline: 0;
}
.report-active {
  scroll-margin-top: 16px;
  outline: 1px solid var(--analysis-blue);
  outline-offset: -1px;
}
@media (max-width: 900px) {
  .analysis-reports {
    padding-inline: 20px;
  }
  .report-form {
    grid-template-columns: 1fr;
  }
  .report-form-actions {
    align-items: flex-start;
    flex-direction: column;
  }
  .report-entry-title {
    align-items: flex-start;
  }
  .report-status {
    white-space: normal;
  }
  .reports-heading {
    flex-wrap: wrap;
  }
}
</style>
