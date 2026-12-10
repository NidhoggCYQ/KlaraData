<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AnalysisRun } from '@shared/analysis'
import type { ChartKind } from '@shared/analysisStudy'
import {
  buildBasicAnalysisView,
  lineSegments,
  makeViewAxis,
  viewAxisLabel,
  viewLinePositions
} from '@shared/analysisView'
import { useThemeStore } from '@/stores/theme'
type ChartPoint = { id: string; category: string; value: string; exact: string; included?: number }
const props = defineProps<{
  run: AnalysisRun
  points?: ChartPoint[]
  initialKind?: ChartKind
  metricLabel?: string
  unit?: string
}>()
const metric = computed(() => props.metricLabel ?? props.run.measureLabel)
const chartUnit = computed(() => props.unit ?? props.run.plan.unit)
const values = computed(() => props.points ?? props.run.values)
const emit = defineEmits<{ select: [index: number] }>()
const { t, locale } = useI18n()
const theme = useThemeStore()
const kind = ref<'bar' | 'line' | 'table'>(
  props.initialKind === 'line' || props.initialKind === 'table' ? props.initialKind : 'bar'
)
const view = computed(() =>
  buildBasicAnalysisView(kind.value, values.value, {
    label: metric.value,
    unit: chartUnit.value,
    dark: theme.isDark
  })
)
const axis = computed(() =>
  view.value ? makeViewAxis(values.value.map((value) => value.value)) : null
)
const plottable = computed(() => !!axis.value)
const numbers = computed(() => axis.value?.positions ?? [])
const zero = computed(() => axis.value?.zero ?? 0)
const scaleX = (position: number) => 180 + position * 440
const scaleY = (position: number) => 220 - position * 185
const horizontal = computed(() => (view.value ? viewLinePositions(view.value) : []))
const lineX = (index: number) => 80 + (horizontal.value[index] ?? 0) * 540
const lines = computed(() =>
  view.value && axis.value
    ? lineSegments(
        view.value.chart.points,
        (index) => lineX(index) + ',' + scaleY(numbers.value[index])
      )
        .filter((segment) => segment.length > 1)
        .map((segment) => segment.join(' '))
    : []
)
const ticks = computed(() => axis.value?.ticks ?? [])
const label = (index: number) =>
  values.value[index].category ||
  t(props.run.plan.groupBy ? 'analysis.blankGroup' : 'analysis.allRows')
const tickText = (value: string) => viewAxisLabel(value, locale.value)
</script>

<template>
  <section class="result-chart" :aria-label="t('analysis.chart')">
    <div class="analysis-section-heading">
      <h3>
        {{ metric || t('analysis.chart') }}<span v-if="chartUnit"> · {{ chartUnit }}</span>
      </h3>
      <div class="segmented" :aria-label="t('analysis.chart')">
        <button
          v-for="type in ['bar', 'line', 'table'] as const"
          :key="type"
          type="button"
          :aria-pressed="kind === type"
          @click="kind = type"
        >
          {{ t(`analysis.${type}`) }}
        </button>
      </div>
    </div>
    <p class="analysis-muted">
      {{ t(plottable ? 'analysis.chartNotice' : 'analysis.natural.dataOnlyChart') }}
    </p>
    <div
      v-if="kind === 'bar' && plottable"
      class="chart-scroll"
      :data-view-version="view?.version"
      :data-value-unit="view?.axes.y"
    >
      <svg
        :viewBox="`0 0 800 ${Math.max(160, values.length * 40 + 45)}`"
        role="img"
        :aria-label="`${metric} ${chartUnit}`"
        class="bar-svg"
      >
        <g v-for="tick in ticks" :key="tick.position">
          <line
            :x1="scaleX(tick.position)"
            :x2="scaleX(tick.position)"
            y1="15"
            :y2="values.length * 40 + 15"
            class="chart-grid"
          />
          <text
            :x="scaleX(tick.position)"
            :y="values.length * 40 + 35"
            text-anchor="middle"
            class="chart-tick"
          >
            {{ tickText(tick.label) }}
          </text>
        </g>
        <line
          :x1="scaleX(zero)"
          :x2="scaleX(zero)"
          y1="15"
          :y2="values.length * 40 + 15"
          class="chart-zero"
        />
        <g
          v-for="(value, index) in values"
          :key="value.id"
          tabindex="0"
          role="button"
          :aria-label="`${label(index)}: ${value.value}`"
          @click="emit('select', index)"
          @keydown.enter="emit('select', index)"
          @keydown.space.prevent="emit('select', index)"
        >
          <title>{{ label(index) }}: {{ value.exact }}</title>
          <text x="165" :y="index * 40 + 34" text-anchor="end" class="chart-label">
            {{ label(index).length > 16 ? label(index).slice(0, 15) + '…' : label(index) }}
          </text>
          <rect
            :x="Math.min(scaleX(zero), scaleX(numbers[index]))"
            :y="index * 40 + 18"
            :width="Math.max(1, Math.abs(scaleX(numbers[index]) - scaleX(zero)))"
            height="23"
            rx="3"
            class="chart-bar"
          />
          <text x="640" :y="index * 40 + 34" class="chart-label">{{ value.value }}</text>
        </g>
      </svg>
    </div>
    <div
      v-else-if="kind === 'line' && plottable"
      class="chart-scroll"
      :data-view-version="view?.version"
      :data-value-unit="view?.axes.y"
    >
      <svg viewBox="0 0 800 265" role="img" :aria-label="t('analysis.line')" class="line-svg">
        <g v-for="tick in ticks" :key="tick.position">
          <line
            x1="80"
            x2="620"
            :y1="scaleY(tick.position)"
            :y2="scaleY(tick.position)"
            class="chart-grid"
          />
          <text x="65" :y="scaleY(tick.position) + 4" text-anchor="end" class="chart-tick">
            {{ tickText(tick.label) }}
          </text>
        </g>
        <polyline
          v-for="(segment, index) in lines"
          :key="index"
          :points="segment"
          fill="none"
          class="chart-line"
        />
        <g
          v-for="(value, index) in values"
          :key="value.id"
          tabindex="0"
          role="button"
          :aria-label="`${label(index)}: ${value.value}`"
          @click="emit('select', index)"
          @keydown.enter="emit('select', index)"
          @keydown.space.prevent="emit('select', index)"
        >
          <title>{{ label(index) }}: {{ value.exact }}</title>
          <circle :cx="lineX(index)" :cy="scaleY(numbers[index])" r="5" class="chart-point" />
          <text
            v-if="values.length <= 8 || index === 0 || index === values.length - 1"
            :x="lineX(index)"
            y="245"
            text-anchor="middle"
            class="chart-tick"
          >
            {{ label(index).slice(0, 14) }}
          </text>
        </g>
      </svg>
    </div>
    <div v-else class="analysis-table-wrap">
      <table>
        <thead>
          <tr>
            <th>{{ t('analysis.category') }}</th>
            <th>
              {{ t('analysis.value') }}<span v-if="chartUnit"> ({{ chartUnit }})</span>
            </th>
            <th>{{ t('analysis.included') }}</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="(value, index) in values" :key="value.id">
            <td>{{ label(index) }}</td>
            <td>
              <button type="button" class="evidence-link" @click="emit('select', index)">
                {{ value.value }}
              </button>
            </td>
            <td>{{ value.included ?? '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </section>
</template>

<style scoped>
.chart-scroll {
  max-height: 430px;
  overflow: auto;
}
.bar-svg,
.line-svg {
  width: 100%;
  min-width: 620px;
}
.chart-grid {
  stroke: var(--border);
  stroke-width: 1;
}
.chart-zero {
  stroke: var(--analysis-muted);
  stroke-opacity: 0.5;
}
.chart-bar,
.chart-point {
  fill: var(--analysis-blue);
}
.chart-line {
  stroke: var(--analysis-blue);
  stroke-width: 2.5;
}
.chart-label {
  font-size: 13px;
  fill: var(--foreground);
  font-variant-numeric: tabular-nums;
}
.chart-tick {
  font-size: 11px;
  fill: var(--analysis-muted);
}
svg g[role='button'] {
  cursor: pointer;
  outline-offset: -2px;
}
svg g[role='button']:hover .chart-bar,
svg g[role='button']:focus-visible .chart-bar {
  opacity: 0.75;
}
</style>
