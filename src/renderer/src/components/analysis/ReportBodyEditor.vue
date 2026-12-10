<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@shadcn/components/ui/button'
import type { AnalysisRun, AnalysisTask } from '@shared/analysis'
import type { ReportAnswer } from '@shared/analysisReport'
import { ReportBodySchema, type ReportBody } from '@shared/analysisReportBody'

const props = defineProps<{
  task: AnalysisTask
  answer: ReportAnswer
  disabled: boolean
}>()
const emit = defineEmits<{ valid: [value: boolean] }>()
const blocks = defineModel<ReportBody>({ required: true })
const { t } = useI18n()
type Block = ReportBody[number]
const kind = ref<Block['kind']>('paragraph')
const runOptions = computed(() => {
  if (props.answer.kind === 'run') {
    const run = props.task.runs.find((item) => item.id === props.answer.id)
    return run ? [{ run, chart: run.chart.kind !== 'table' }] : []
  }
  const turn = props.task.turns.find((item) => item.id === props.answer.id)
  return (turn?.queryRuns ?? []).flatMap((reference) => {
    const run = props.task.runs.find((item) => item.id === reference.runId)
    return run
      ? [
          {
            run,
            chart: !!turn?.plan?.views.some(
              (view) => view.queryKey === reference.key && view.chart !== 'table'
            )
          }
        ]
      : []
  })
})
const runs = (kind: Block['kind']) =>
  runOptions.value
    .filter(({ run, chart }) =>
      kind === 'chart' ? chart : kind === 'table' ? run.values.length <= 200 : !!run.values.length
    )
    .map(({ run }) => run)
const selectedRun = (runId: string) => runOptions.value.find(({ run }) => run.id === runId)?.run
const graphOptions = computed(() =>
  (props.task.businessGraphs ?? [])
    .toReversed()
    .flatMap((graph) =>
      graph.nodes
        .filter(
          (node) =>
            node.reference &&
            runOptions.value.some(
              ({ run }) =>
                node.reference!.runId === run.id &&
                node.reference!.candidateHash === run.answer.candidateHash &&
                run.values.some((value) => value.id === node.reference!.valueId)
            )
        )
        .map((node) => ({ version: graph.version, id: node.id, title: node.title }))
    )
)
function valid() {
  if (!blocks.value.length) return true
  if (!ReportBodySchema.safeParse(blocks.value).success) return false
  return blocks.value.every((block) => {
    if ('text' in block) return true
    if (block.kind === 'node')
      return graphOptions.value.some(
        (node) => node.version === block.graphVersion && node.id === block.nodeId
      )
    return runs(block.kind).some(
      (run) =>
        run.id === block.runId &&
        (block.kind !== 'fact' || run.values.some((value) => value.id === block.valueId))
    )
  })
}
watch(
  () => valid(),
  (value) => emit('valid', value),
  { immediate: true }
)
const canAdd = computed(
  () =>
    blocks.value.length < 24 &&
    (kind.value === 'node'
      ? graphOptions.value.length
      : kind.value === 'paragraph' || kind.value === 'action' || runs(kind.value).length)
)
function add() {
  if (!canAdd.value) return
  const id = crypto.randomUUID()
  const type = kind.value
  let block: Block
  if (type === 'paragraph' || type === 'action') block = { kind: type, id, text: '' }
  else if (type === 'node') {
    const node = graphOptions.value[0]
    block = { kind: type, id, graphVersion: node.version, nodeId: node.id }
  } else {
    const run = runs(type)[0]
    block =
      type === 'fact'
        ? { kind: type, id, runId: run.id, valueId: run.values[0].id }
        : { kind: type, id, runId: run.id }
  }
  blocks.value = [...blocks.value, block]
}
function move(index: number, offset: number) {
  const result = [...blocks.value]
  const target = index + offset
  if (target < 0 || target >= result.length) return
  const [block] = result.splice(index, 1)
  result.splice(target, 0, block)
  blocks.value = result
}
function changeNode(block: Extract<Block, { kind: 'node' }>, value: string) {
  const node = graphOptions.value.find((item) => String(item.version) + '/' + item.id === value)
  if (!node) return
  block.graphVersion = node.version
  block.nodeId = node.id
}
const runLabel = (run: AnalysisRun) => run.plan.question || run.measureLabel || run.plan.sheet
</script>
<template>
  <details class="report-body" :open="blocks.length ? true : undefined">
    <summary data-testid="report-body-editor">{{ t('analysis.reportBody.title') }}</summary>
    <ol v-if="blocks.length">
      <li v-for="(block, index) in blocks" :key="block.id">
        <div class="body-row">
          <strong>{{ t('analysis.reportBody.kinds.' + block.kind) }}</strong>
          <div class="body-controls">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              :aria-label="t('analysis.reportBody.up')"
              :disabled="disabled || !index"
              @click="move(index, -1)"
              >↑</Button
            >
            <Button
              type="button"
              size="sm"
              variant="ghost"
              :aria-label="t('analysis.reportBody.down')"
              :disabled="disabled || index >= blocks.length - 1"
              @click="move(index, 1)"
              >↓</Button
            >
            <Button
              type="button"
              size="sm"
              variant="ghost"
              :disabled="disabled"
              @click="blocks = blocks.filter((item) => item.id !== block.id)"
              >{{ t('analysis.reportBody.remove') }}</Button
            >
          </div>
        </div>
        <textarea
          v-if="'text' in block"
          v-model="block.text"
          :aria-label="t('analysis.reportBody.kinds.' + block.kind)"
          rows="3"
          maxlength="1200"
          :disabled="disabled"
        />
        <label v-else-if="block.kind === 'node'"
          >{{ t('analysis.graph.chooseNode') }}
          <select
            :value="block.graphVersion + '/' + block.nodeId"
            :aria-label="t('analysis.graph.chooseNode')"
            :disabled="disabled"
            @change="changeNode(block, ($event.target as HTMLSelectElement).value)"
          >
            <option
              v-for="node in graphOptions"
              :key="node.version + '/' + node.id"
              :value="node.version + '/' + node.id"
            >
              v{{ node.version }} · {{ node.title }}
            </option>
          </select>
        </label>
        <template v-else>
          <label
            >{{ t('analysis.reportBody.result') }}
            <select
              v-model="block.runId"
              :disabled="disabled"
              @change="
                block.kind === 'fact' &&
                (block.valueId = selectedRun(block.runId)?.values[0]?.id ?? '')
              "
            >
              <option v-for="run in runs(block.kind)" :key="run.id" :value="run.id">
                {{ runLabel(run) }}
              </option>
            </select>
          </label>
          <label v-if="block.kind === 'fact'"
            >{{ t('analysis.graph.chooseValue') }}
            <select v-model="block.valueId" :disabled="disabled">
              <option
                v-for="value in selectedRun(block.runId)?.values ?? []"
                :key="value.id"
                :value="value.id"
              >
                {{ value.category }} · {{ value.value }}
              </option>
            </select>
          </label>
        </template>
      </li>
    </ol>
    <p v-else class="body-muted">{{ t('analysis.reportBody.default') }}</p>
    <div class="body-controls">
      <select
        v-model="kind"
        :aria-label="t('analysis.reportBody.blockKind')"
        data-testid="report-block-kind"
        :disabled="disabled"
      >
        <option
          v-for="item in ['paragraph', 'fact', 'table', 'chart', 'node', 'action'] as const"
          :key="item"
          :value="item"
        >
          {{ t('analysis.reportBody.kinds.' + item) }}
        </option>
      </select>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="report-add-block"
        :disabled="disabled || !canAdd"
        @click="add"
        >{{ t('analysis.reportBody.add') }}</Button
      >
    </div>
    <p v-if="!valid()" class="body-muted">{{ t('analysis.reportBody.incomplete') }}</p>
  </details>
</template>
<style scoped>
.report-body {
  border: 1px solid var(--border);
  padding: 8px 12px;
  min-width: 0;
}
.report-body summary {
  cursor: pointer;
  font-weight: 600;
}
.report-body ol {
  list-style: decimal;
  margin: 8px 0;
  padding-inline-start: 23px;
}
.report-body li {
  padding: 7px 0;
  border-bottom: 1px solid var(--border);
}
.body-row,
.body-controls {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 5px 8px;
}
.body-row {
  justify-content: space-between;
}
.body-muted {
  font-size: 0.8125rem;
  color: var(--muted-foreground);
  margin-block: 6px;
}
.report-body textarea,
.report-body select {
  background: var(--background);
  border: 1px solid var(--border);
  border-radius: 5px;
  padding: 6px 9px;
  min-width: 0;
  max-width: 100%;
}
.report-body textarea {
  width: 100%;
}
.report-body label {
  display: inline-grid;
  gap: 4px;
  max-width: 100%;
  margin: 4px 12px 4px 0;
  min-width: 0;
}
</style>
