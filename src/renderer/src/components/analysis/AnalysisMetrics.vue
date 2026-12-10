<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { Button } from '@shadcn/components/ui/button'
import { Input } from '@shadcn/components/ui/input'
import { createAnalysisClient } from '@api/AnalysisClient'
import { AnalysisErrorCodes, type AnalysisTask } from '@shared/analysis'
import {
  METRIC_FACT_NAMES,
  MetricDefinitionSchema,
  MetricRunInputSchema,
  type MetricDefinition,
  type MetricEntry,
  type MetricFact,
  type MetricSide
} from '@shared/analysisMetric'

const props = defineProps<{ task: AnalysisTask }>()
const emit = defineEmits<{
  updated: [task: AnalysisTask]
  report: [kind: 'run', id: string]
  files: []
}>()
const { t, locale } = useI18n()
const client = createAnalysisClient()
const bilingual = (value: { zh: string; en: string }) =>
  locale.value.startsWith('zh') ? value.zh : value.en
const query = ref('')
const selectedId = ref('')
const version = ref(0)
const resultId = ref('')
const resultsRegion = ref<HTMLElement>()
const valueId = ref('')
const page = ref(0)
const entries = computed(() => props.task.metrics ?? [])
const matches = computed(() => {
  const term = query.value.trim().toLocaleLowerCase()
  return entries.value.filter((entry) => {
    const definition = entry.versions.at(-1)!.definition
    return [entry.id, definition.name, definition.owner].some((item) =>
      item.toLocaleLowerCase().includes(term)
    )
  })
})
const entry = computed(() => entries.value.find((item) => item.id === selectedId.value))
const revision = computed(() =>
  entry.value?.versions.find((item) => item.version === version.value)
)
const results = computed(() =>
  props.task.runs.filter((run) => run.metric?.metricId === selectedId.value).toReversed()
)
const result = computed(() => results.value.find((run) => run.id === resultId.value))
const selectedFact = computed(() =>
  result.value?.values.find((value) => value.id === valueId.value)
)
const publishable = computed(
  () =>
    result.value?.metric?.current.status === 'ok' &&
    (!result.value.metric.comparison || result.value.metric.comparison.status === 'ok')
)
const factRows = computed(() =>
  Object.entries(result.value?.metric?.facts ?? {}).flatMap(([key, id]) => {
    const value = result.value?.values.find((item) => item.id === id)
    return value ? [{ key: key as MetricFact, value }] : []
  })
)

const working = ref(false)
const error = ref('')
const editing = ref(false)
const baseVersion = ref(0)
const blank = () => ({
  name: '',
  owner: '',
  unit: '',
  grain: 'entity' as MetricDefinition['grain'],
  entityField: '',
  numerator: '',
  denominator: '',
  dateField: '',
  filterField: '',
  filterValue: '',
  from: '',
  to: ''
})
const form = ref(blank())
const definition = computed(() => {
  const {
    name,
    owner,
    unit,
    grain,
    entityField,
    numerator,
    denominator,
    dateField,
    filterField,
    filterValue,
    from,
    to
  } = form.value
  return MetricDefinitionSchema.safeParse({
    name,
    owner,
    unit,
    grain,
    entityField,
    numerator,
    ...(denominator.trim() ? { denominator } : {}),
    ...(dateField.trim() ? { dateField } : {}),
    ...(filterField.trim() ? { filter: { field: filterField, value: filterValue.trim() } } : {}),
    ...(from || to ? { effective: { from, to } } : {})
  })
})
const bindings = ref<
  Record<
    MetricSide,
    { sourceId: string; sheet: string; headerRow: number; from: string; to: string }
  >
>({
  current: { sourceId: '', sheet: '', headerRow: 1, from: '', to: '' },
  baseline: { sourceId: '', sheet: '', headerRow: 1, from: '', to: '' }
})
const compare = ref(false)
const sides = computed<MetricSide[]>(() => (compare.value ? ['current', 'baseline'] : ['current']))
const available = (side: MetricSide) =>
  props.task.sources.find((source) => source.id === bindings.value[side].sourceId)?.sheets ?? []
function selectSheet(side: MetricSide) {
  const binding = bindings.value[side]
  binding.headerRow = available(side).find((item) => item.name === binding.sheet)?.firstRow ?? 1
}
function selectSource(side: MetricSide) {
  bindings.value[side].sheet = available(side)[0]?.name ?? ''
  selectSheet(side)
}
watch(
  () => props.task.sources.map((source) => [source.id, source.sha256]),
  () => {
    for (const side of ['current', 'baseline'] as const) {
      const binding = bindings.value[side]
      if (!props.task.sources.some((source) => source.id === binding.sourceId)) {
        binding.sourceId =
          (side === 'baseline' ? props.task.sources[1]?.id : undefined) ??
          props.task.sources[0]?.id ??
          ''
        selectSource(side)
      } else if (!available(side).some((sheet) => sheet.name === binding.sheet)) {
        selectSource(side)
      }
    }
  },
  { immediate: true }
)
const request = computed(() => {
  const bind = (side: MetricSide) => {
    const { sourceId, sheet, headerRow, from, to } = bindings.value[side]
    return {
      sourceId,
      sheet,
      headerRow,
      ...(revision.value?.definition.dateField && (from || to) ? { period: { from, to } } : {})
    }
  }
  return MetricRunInputSchema.safeParse({
    metricId: selectedId.value,
    version: version.value,
    current: bind('current'),
    ...(compare.value ? { baseline: bind('baseline') } : {})
  })
})

function pick(item: MetricEntry) {
  selectedId.value = item.id
  version.value = item.versions.at(-1)!.version
  resultId.value = ''
  editing.value = false
  error.value = ''
}
watch(
  entries,
  (items) => {
    if (!selectedId.value && !editing.value && items.length) pick(items[0])
  },
  { immediate: true }
)
watch(
  results,
  (items) => {
    if (!items.some((item) => item.id === resultId.value)) resultId.value = items[0]?.id ?? ''
  },
  { immediate: true }
)
watch(resultId, () => {
  valueId.value = ''
  page.value = 0
})
function edit(existing: boolean) {
  const current = existing ? entry.value?.versions.at(-1) : undefined
  baseVersion.value = current?.version ?? 0
  const d = current?.definition
  form.value = d
    ? {
        name: d.name,
        owner: d.owner,
        unit: d.unit,
        grain: d.grain,
        entityField: d.entityField,
        numerator: d.numerator,
        denominator: d.denominator ?? '',
        dateField: d.dateField ?? '',
        filterField: d.filter?.field ?? '',
        filterValue: d.filter?.value ?? '',
        from: d.effective?.from ?? '',
        to: d.effective?.to ?? ''
      }
    : blank()
  editing.value = true
  error.value = ''
}
async function perform(action: () => Promise<void>) {
  if (working.value) return
  working.value = true
  error.value = ''
  try {
    await action()
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : ''
    error.value = AnalysisErrorCodes.some((code) => code === message)
      ? t('analysis.errors.' + message)
      : t('analysis.errors.STORAGE_ERROR')
  } finally {
    working.value = false
  }
}
async function save() {
  if (!definition.value.success) return
  const parsed = definition.value.data
  await perform(async () => {
    const updated = await client.saveMetric(props.task.id, {
      ...(baseVersion.value ? { metricId: selectedId.value, baseVersion: baseVersion.value } : {}),
      definition: parsed
    })
    const saved = baseVersion.value
      ? updated.metrics?.find((item) => item.id === selectedId.value)
      : updated.metrics?.at(-1)
    if (saved) pick(saved)
    emit('updated', updated)
  })
}
async function calculate() {
  if (!request.value.success) return
  const input = request.value.data
  await perform(async () => {
    const updated = await client.runMetric(props.task.id, input)
    resultId.value = updated.runs.at(-1)?.id ?? ''
    emit('updated', updated)
    await nextTick()
    resultsRegion.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  })
}
async function publish() {
  const candidate = result.value
  if (!candidate || !publishable.value) return
  await perform(async () => {
    emit(
      'updated',
      await client.publish(props.task.id, candidate.id, candidate.answer.candidateHash)
    )
  })
}
function chooseValue(id: string) {
  valueId.value = id === valueId.value ? '' : id
  page.value = 0
}
</script>

<template>
  <section
    class="metrics-shell"
    data-testid="analysis-metrics"
    :aria-label="t('analysis.metrics.title')"
  >
    <aside class="metric-library">
      <div class="metric-library-heading">
        <h2>{{ t('analysis.metrics.title') }}</h2>
        <Button
          size="sm"
          variant="outline"
          data-testid="metric-new"
          :disabled="working"
          @click="edit(false)"
        >
          <Icon icon="lucide:plus" aria-hidden="true" />{{ t('analysis.metrics.new') }}
        </Button>
      </div>
      <Input
        v-if="entries.length"
        v-model="query"
        :aria-label="t('analysis.metrics.search')"
        :placeholder="t('analysis.metrics.search')"
      />
      <p v-if="!matches.length" class="metric-muted">
        {{ t(entries.length ? 'analysis.metrics.noMatch' : 'analysis.metrics.empty') }}
      </p>
      <ul v-else class="metric-entries">
        <li v-for="item in matches" :key="item.id">
          <button
            type="button"
            class="metric-entry"
            :aria-current="selectedId === item.id ? 'true' : undefined"
            :disabled="working"
            @click="pick(item)"
          >
            <span>{{ item.versions.at(-1)?.definition.name }}</span>
            <small
              >{{ item.versions.at(-1)?.definition.owner }} · v{{
                item.versions.at(-1)?.version
              }}</small
            >
          </button>
        </li>
      </ul>
    </aside>
    <div class="metric-main">
      <p v-if="error" class="metric-error" role="alert">{{ error }}</p>
      <form v-if="editing" class="metric-form" @submit.prevent="save">
        <h3>{{ t(baseVersion ? 'analysis.metrics.newVersion' : 'analysis.metrics.new') }}</h3>
        <div class="metric-grid">
          <label
            >{{ t('analysis.metrics.name') }}<Input v-model="form.name" required maxlength="120"
          /></label>
          <label
            >{{ t('analysis.metrics.owner') }}<Input v-model="form.owner" required maxlength="120"
          /></label>
          <label
            >{{ t('analysis.unit') }}<Input v-model="form.unit" required maxlength="30"
          /></label>
          <label
            >{{ t('analysis.metrics.grain') }}
            <select v-model="form.grain">
              <option
                v-for="grain in ['entity', 'day', 'month'] as const"
                :key="grain"
                :value="grain"
              >
                {{ t('analysis.metrics.grains.' + grain) }}
              </option>
            </select>
          </label>
          <label
            >{{ t('analysis.metrics.entityField')
            }}<Input v-model="form.entityField" required maxlength="120"
          /></label>
          <label
            >{{ t('analysis.metrics.dateField')
            }}<Input
              v-model="form.dateField"
              maxlength="120"
              :required="form.grain !== 'entity' || !!form.from || !!form.to"
          /></label>
          <label
            >{{ t('analysis.metrics.numerator')
            }}<Input v-model="form.numerator" required maxlength="120"
          /></label>
          <label
            >{{ t('analysis.metrics.denominator')
            }}<Input v-model="form.denominator" maxlength="120"
          /></label>
          <label
            >{{ t('analysis.metrics.filterField')
            }}<Input v-model="form.filterField" maxlength="120"
          /></label>
          <label
            >{{ t('analysis.metrics.filterValue')
            }}<Input
              v-model="form.filterValue"
              maxlength="240"
              :disabled="!form.filterField.trim()"
          /></label>
          <label
            >{{ t('analysis.metrics.effectiveFrom')
            }}<Input v-model="form.from" type="date" :required="!!form.to"
          /></label>
          <label
            >{{ t('analysis.metrics.effectiveTo')
            }}<Input
              v-model="form.to"
              type="date"
              :required="!!form.from"
              :min="form.from || undefined"
          /></label>
        </div>
        <p class="metric-muted">{{ t('analysis.metrics.fieldHint') }}</p>
        <div class="metric-actions">
          <Button
            type="submit"
            data-testid="metric-save"
            :disabled="working || !definition.success"
            >{{ t('analysis.save') }}</Button
          >
          <Button type="button" variant="ghost" :disabled="working" @click="editing = false">{{
            t('analysis.cancel')
          }}</Button>
        </div>
      </form>
      <template v-else-if="revision && entry">
        <header class="metric-heading">
          <div>
            <h3>{{ revision.definition.name }}</h3>
            <p class="metric-muted">
              {{ revision.definition.owner }} ·
              {{ t('analysis.metrics.grains.' + revision.definition.grain) }}
            </p>
          </div>
          <Button variant="outline" size="sm" :disabled="working" @click="edit(true)">{{
            t('analysis.metrics.newVersion')
          }}</Button>
        </header>
        <div class="metric-definition">
          <label
            >{{ t('analysis.metrics.version') }}
            <select v-model="version" data-testid="metric-version" :disabled="working">
              <option
                v-for="item in entry.versions.toReversed()"
                :key="item.version"
                :value="item.version"
              >
                v{{ item.version }}
              </option>
            </select>
          </label>
          <p class="metric-formula">
            Σ {{ revision.definition.numerator }}
            <template v-if="revision.definition.denominator">
              / Σ {{ revision.definition.denominator }}</template
            >
            <span class="metric-muted"> · {{ revision.definition.unit }}</span>
          </p>
          <p class="metric-muted">
            {{ t('analysis.metrics.entityField') }} · {{ revision.definition.entityField }}
            <template v-if="revision.definition.dateField">
              / {{ revision.definition.dateField }}</template
            >
            <template v-if="revision.definition.filter">
              · {{ revision.definition.filter.field }} =
              {{ revision.definition.filter.value }}</template
            >
            <template v-if="revision.definition.effective">
              · {{ revision.definition.effective.from }} –
              {{ revision.definition.effective.to }}</template
            >
          </p>
        </div>
        <form
          v-if="props.task.sources.length"
          class="metric-calculation"
          @submit.prevent="calculate"
        >
          <label class="metric-check"
            ><input v-model="compare" type="checkbox" :disabled="working" />{{
              t('analysis.metrics.compare')
            }}</label
          >
          <fieldset v-for="side in sides" :key="side" class="metric-source" :disabled="working">
            <legend>{{ t('analysis.metrics.' + side) }}</legend>
            <div class="metric-grid">
              <label
                >{{ t('analysis.source') }}
                <select
                  v-model="bindings[side].sourceId"
                  :data-testid="'metric-source-' + side"
                  @change="selectSource(side)"
                >
                  <option v-for="source in task.sources" :key="source.id" :value="source.id">
                    {{ source.name }}
                  </option>
                </select>
              </label>
              <label
                >{{ t('analysis.sheet') }}
                <select v-model="bindings[side].sheet" @change="selectSheet(side)">
                  <option v-for="sheet in available(side)" :key="sheet.name" :value="sheet.name">
                    {{ sheet.name }}
                  </option>
                </select>
              </label>
              <label
                >{{ t('analysis.headerRow')
                }}<Input
                  v-model.number="bindings[side].headerRow"
                  type="number"
                  required
                  min="1"
                  max="100000"
              /></label>
              <template v-if="revision.definition.dateField">
                <label
                  >{{ t('analysis.metrics.from')
                  }}<Input
                    v-model="bindings[side].from"
                    type="date"
                    :required="!!bindings[side].to || !!revision.definition.effective"
                /></label>
                <label
                  >{{ t('analysis.metrics.to')
                  }}<Input
                    v-model="bindings[side].to"
                    type="date"
                    :min="bindings[side].from || undefined"
                    :required="!!bindings[side].from || !!revision.definition.effective"
                /></label>
              </template>
            </div>
          </fieldset>
          <Button
            type="submit"
            data-testid="metric-calculate"
            :disabled="working || !request.success"
            >{{ t('analysis.calculate') }}</Button
          >
        </form>
        <Button v-else variant="outline" @click="emit('files')">{{ t('analysis.files') }}</Button>
        <div
          v-if="results.length"
          ref="resultsRegion"
          class="metric-results"
          data-testid="metric-results"
        >
          <div class="metric-heading">
            <h3>{{ t('analysis.history') }}</h3>
            <select v-model="resultId" :aria-label="t('analysis.history')" :disabled="working">
              <option v-for="run in results" :key="run.id" :value="run.id">
                v{{ run.metric?.revision.version }} · {{ new Date(run.createdAt).toLocaleString() }}
              </option>
            </select>
          </div>
          <template v-if="result?.metric">
            <p class="metric-muted">
              {{ result.metric.revision.definition.name }} · v{{ result.metric.revision.version }} ·
              {{ result.metric.revision.definition.owner }}
            </p>
            <div v-for="side in ['current', 'baseline'] as const" :key="side">
              <template v-if="result.metric[side]">
                <p>
                  <strong>{{ t('analysis.metrics.' + side) }}</strong>
                  ·
                  {{ (side === 'current' ? result.source : result.metric.baselineSource)?.name }} ·
                  {{ result.metric[side]?.binding.sheet }} ·
                  {{ t('analysis.metrics.audit.' + result.metric[side]!.status) }} ·
                  {{
                    t('analysis.metrics.rowSummary', {
                      count: result.metric[side]!.rows,
                      excluded: result.metric[side]!.excluded
                    })
                  }}
                </p>
                <ul v-if="result.metric[side]!.issues.length" class="metric-issues">
                  <li v-for="issue in result.metric[side]!.issues" :key="issue.code">
                    {{
                      t('analysis.metrics.issues.' + issue.code, {
                        count: issue.count,
                        rows: issue.rows.join(', ')
                      })
                    }}
                  </li>
                </ul>
              </template>
            </div>
            <p v-if="result.metric.comparison" role="status" class="metric-compare-note">
              {{
                t('analysis.metrics.comparison.' + result.metric.comparison.status, {
                  current: result.metric.comparison.onlyCurrent,
                  baseline: result.metric.comparison.onlyBaseline
                })
              }}
            </p>
            <p
              v-if="
                result.metric.comparison?.status === 'ok' && !result.metric.facts.relative_change
              "
              class="metric-muted"
            >
              {{ t('analysis.metrics.zeroBaseline') }}
            </p>
            <div v-if="factRows.length" class="metric-table" tabindex="0">
              <table>
                <thead>
                  <tr>
                    <th scope="col">{{ t('analysis.measure') }}</th>
                    <th scope="col">{{ t('analysis.metrics.value') }}</th>
                    <th scope="col">{{ t('analysis.metrics.formula') }}</th>
                  </tr>
                </thead>
                <tbody>
                  <tr v-for="{ key, value } in factRows" :key="key">
                    <th scope="row">
                      <button
                        class="metric-value"
                        type="button"
                        :data-testid="'metric-fact-' + key"
                        :aria-expanded="valueId === value.id"
                        @click="chooseValue(value.id)"
                      >
                        {{ bilingual(METRIC_FACT_NAMES[key]) }}
                      </button>
                    </th>
                    <td>
                      {{ value.value }}
                      {{
                        value.unit === 'pp' ? t('analysis.metrics.percentagePoints') : value.unit
                      }}
                    </td>
                    <td>
                      {{ value.formula
                      }}<template v-if="value.exact !== value.value"> · {{ value.exact }}</template>
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div v-if="selectedFact" class="metric-inputs">
              <h4>{{ t('analysis.evidence') }}</h4>
              <ul>
                <li
                  v-for="(input, index) in selectedFact.inputs.slice(page * 40, (page + 1) * 40)"
                  :key="index"
                >
                  {{
                    (input.side === 'baseline' ? result.metric.baselineSource : result.source)?.name
                  }}
                  ·
                  <code
                    >{{ result.metric[input.side ?? 'current']?.binding.sheet }}!{{
                      input.cell
                    }}</code
                  >
                  · {{ input.value }}
                  <template v-for="origin in input.origin ?? []" :key="origin.sha256 + origin.cell">
                    <small> ← {{ origin.source }} · {{ origin.sheet }}!{{ origin.cell }}</small>
                  </template>
                </li>
              </ul>
              <div class="metric-actions">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  :disabled="page === 0"
                  @click="page--"
                  >{{ t('analysis.metrics.previous') }}</Button
                >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  :disabled="(page + 1) * 40 >= selectedFact.inputs.length"
                  @click="page++"
                  >{{ t('analysis.metrics.next') }}</Button
                >
              </div>
            </div>
            <div class="metric-actions">
              <Button
                v-if="result.answer.status === 'published'"
                variant="outline"
                @click="emit('report', 'run', result.id)"
                >{{ t('analysis.reports.export') }}</Button
              >
              <Button
                v-else-if="publishable"
                data-testid="metric-publish"
                :disabled="working"
                @click="publish"
                >{{ t('analysis.publish') }}</Button
              >
            </div>
          </template>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.metrics-shell {
  display: grid;
  grid-template-columns: minmax(190px, 245px) minmax(0, 1fr);
  padding: 20px 24px;
}
.metric-library {
  padding-inline-end: 20px;
  border-inline-end: 1px solid var(--border);
}
.metric-main {
  padding-inline-start: 24px;
  min-width: 0;
}
.metric-library-heading,
.metric-heading,
.metric-actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.metric-library-heading {
  margin-block-end: 12px;
}
.metric-library-heading h2,
.metric-heading h3,
.metric-form h3 {
  font-size: 1rem;
  font-weight: 650;
  margin: 0;
}
.metric-entries,
.metric-inputs ul {
  margin: 12px 0 0;
  padding: 0;
  list-style: none;
}
.metric-entries li + li,
.metric-inputs li + li {
  border-top: 1px solid var(--border);
}
.metric-entry {
  display: grid;
  width: 100%;
  gap: 3px;
  padding: 10px 8px;
  text-align: start;
  overflow-wrap: anywhere;
}
.metric-entry[aria-current],
.metric-entry:hover {
  background: var(--accent);
}
.metric-entry small,
.metric-muted {
  color: var(--analysis-muted, var(--muted-foreground));
  font-size: 0.8125rem;
  margin-block: 4px;
}
.metric-form,
.metric-calculation,
.metric-results {
  display: grid;
  gap: 12px;
}
.metric-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 195px), 1fr));
  gap: 10px 14px;
}
.metric-grid label,
.metric-definition label {
  min-width: 0;
  display: grid;
  gap: 4px;
  font-size: 0.8125rem;
  align-content: start;
}
select {
  min-width: 0;
  max-width: 100%;
  padding: 6px 9px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--background);
  font-size: 0.8125rem;
}
.metric-definition {
  display: grid;
  grid-template-columns: auto 1fr;
  gap: 4px 12px;
  align-items: end;
  margin-block: 12px 16px;
}
.metric-definition p:last-child {
  grid-column: 1 / -1;
}
.metric-formula {
  overflow-wrap: anywhere;
}
.metric-source,
.metric-results,
.metric-inputs {
  border: 1px solid var(--border);
  padding: 10px 12px;
  min-width: 0;
}
.metric-source legend {
  font-size: 0.8125rem;
  padding-inline: 4px;
  font-weight: 600;
}
.metric-check {
  display: flex;
  flex-direction: row;
  justify-self: start;
  align-items: center;
  gap: 7px;
}
.metric-calculation > button {
  justify-self: start;
}
.metric-results {
  margin-block-start: 18px;
  font-size: 0.875rem;
}
.metric-actions {
  justify-content: flex-start;
}
.metric-error {
  color: var(--destructive);
  margin-block-end: 12px;
}
.metric-table {
  max-width: 100%;
  overflow: auto;
}
.metric-table table {
  width: 100%;
  border-collapse: collapse;
  text-align: start;
}
.metric-table th,
.metric-table td {
  padding: 7px 9px;
  border-bottom: 1px solid var(--border);
  text-align: start;
}
.metric-table td:nth-child(2) {
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}
.metric-table td:last-child,
.metric-inputs li {
  overflow-wrap: anywhere;
}
.metric-value {
  text-decoration: underline;
  text-underline-offset: 3px;
  color: var(--analysis-blue);
}
.metric-compare-note {
  padding: 5px 8px;
  border-inline-start: 2px solid var(--analysis-blue);
}
.metric-issues {
  list-style: disc;
  padding-inline-start: 21px;
}
.metric-inputs li {
  padding: 4px 0;
}
.metric-inputs h4 {
  font-weight: 600;
}
.metric-inputs .metric-actions {
  margin-block-start: 8px;
}
button:focus-visible,
select:focus-visible,
.metric-table:focus-visible {
  outline: 2px solid var(--analysis-blue);
  outline-offset: 2px;
}
@media (max-width: 940px) {
  .metrics-shell {
    grid-template-columns: minmax(0, 1fr);
    padding: 14px;
  }
  .metric-library {
    padding: 0 0 10px;
    border-inline-end: 0;
    border-bottom: 1px solid var(--border);
  }
  .metric-main {
    padding: 14px 0 0;
  }
  .metric-entries {
    max-height: 160px;
    overflow: auto;
  }
}
</style>
