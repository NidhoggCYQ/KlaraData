import { z } from 'zod'
import { decimal, decimalString } from './analysisDecimal'
import {
  StudyChartSchema,
  studyChartValueIds,
  type ChartKind,
  type StudyChart
} from './analysisStudy'

const PlotValueSchema = z.object({
  id: z.string().min(1),
  value: z.string().regex(/^[+-]?\d+(?:\.\d*)?(?:e[+-]?\d+)?$/i),
  exact: z.string().min(1)
})
export type PlotValue = z.infer<typeof PlotValueSchema>
export const AnalysisViewSpecSchema = z.object({
  version: z.literal('analysis-view/1'),
  chart: StudyChartSchema,
  values: z.array(PlotValueSchema),
  axes: z.object({
    x: z.enum(['category', 'period', 'number']),
    y: z.enum(['value', 'percent', 'percentage-point'])
  }),
  missing: z.literal('gap'),
  theme: z.enum(['light', 'dark']),
  motion: z.literal('static')
})
export type AnalysisViewSpec = z.infer<typeof AnalysisViewSpecSchema>

function unitFormat(unit: string): AnalysisViewSpec['axes']['y'] {
  const label = unit.trim().toLowerCase()
  if (['百分点', 'percentage point', 'percentage points', 'pp'].includes(label))
    return 'percentage-point'
  if (['%', '％', 'percent', '百分比'].includes(label)) return 'percent'
  return 'value'
}

export function buildAnalysisView(chart: StudyChart, values: PlotValue[], dark = false) {
  const references = new Set(studyChartValueIds(chart))
  const byId = new Map(values.map((value) => [value.id, value]))
  const result = AnalysisViewSpecSchema.safeParse({
    version: 'analysis-view/1',
    chart,
    values: [...references].map((id) => byId.get(id)),
    axes: {
      x: chart.points.some((point) => point.xId)
        ? 'number'
        : chart.points.length && chart.points.every((point) => point.time)
          ? 'period'
          : 'category',
      y: chart.kind === 'gauge' ? 'percent' : unitFormat(chart.unit)
    },
    missing: 'gap',
    theme: dark ? 'dark' : 'light',
    motion: 'static'
  })
  return result.success ? result.data : null
}

export function buildBasicAnalysisView(
  kind: ChartKind,
  values: (PlotValue & { category: string })[],
  options: { label: string; unit: string; dark?: boolean }
) {
  const periods = kind === 'line' ? calendarPositions(values.map(({ category }) => category)) : null
  return buildAnalysisView(
    {
      kind,
      points: values.map((value, index) => ({
        label: value.category,
        valueId: value.id,
        ...(periods ? { time: periods[index].time, breakBefore: periods[index].gap } : {})
      })),
      xLabel: '',
      yLabel: options.label,
      unit: options.unit,
      note: { zh: '', en: '' }
    },
    values,
    options.dark
  )
}

function calendarPositions(labels: string[]) {
  const monthly =
    labels.length > 0 && labels.every((label) => /^\d{4}-(0[1-9]|1[0-2])$/.test(label))
  const daily = labels.length > 0 && labels.every((label) => /^\d{4}-\d{2}-\d{2}$/.test(label))
  if (!monthly && !daily) return null
  const periods = labels.map((label) => {
    const time = monthly ? label + '-01' : label
    const millis = Date.parse(time)
    const key = monthly
      ? Number(label.slice(0, 4)) * 12 + Number(label.slice(5))
      : millis / 86400000
    return { time, millis, key }
  })
  if (
    periods.some(
      ({ time, millis }, index) =>
        !Number.isFinite(millis) ||
        new Date(millis).toISOString().slice(0, 10) !== time ||
        (index > 0 && millis <= periods[index - 1].millis)
    )
  )
    return null
  return periods.map(({ time, key }, index) => ({
    time,
    gap: index > 0 && key !== periods[index - 1].key + 1
  }))
}

export function viewLinePositions(view: AnalysisViewSpec) {
  const points = view.chart.points
  if (view.axes.x !== 'period')
    return points.map((_, index) => index / Math.max(1, points.length - 1))
  const times = points.map((point) => Date.parse(point.time!))
  const start = Math.min(...times)
  const distance = Math.max(1, Math.max(...times) - start)
  return times.map((time) => (time - start) / distance)
}

export function lineSegments<T>(
  points: readonly { breakBefore?: boolean }[],
  map: (index: number) => T
) {
  const segments: T[][] = []
  points.forEach((point, index) => {
    if (index === 0 || point.breakBefore) segments.push([])
    segments[segments.length - 1].push(map(index))
  })
  return segments
}

export function makeViewAxis(values: string[], includeZero = true) {
  if (!values.length) return null
  try {
    const parsed = values.map(decimal)
    const scale = Math.max(...parsed.map((number) => number.scale))
    const numbers = parsed.map((number) => number.coefficient * 10n ** BigInt(scale - number.scale))
    let min = includeZero ? 0n : numbers[0]
    let max = min
    for (const number of numbers) {
      if (number < min) min = number
      if (number > max) max = number
    }
    const distance = max - min || 1n
    const fraction = (number: bigint) =>
      Number(((number - min) * 1000000000n) / distance) / 1000000000
    const ticks = Array.from({ length: 5 }, (_, i) => ({
      position: i / 4,
      label: decimalString({
        coefficient: (min * 4n + distance * BigInt(i)) * 25n,
        scale: scale + 2
      })
    }))
    return {
      positions: numbers.map(fraction),
      zero: min >= 0n ? 0 : max <= 0n ? 1 : fraction(0n),
      ticks
    }
  } catch {
    return null
  }
}

export function viewAxisLabel(value: string, locale = 'en-US') {
  if (value.length <= 8) return value
  const number = Number(value)
  if (Number.isFinite(number) && number !== 0) {
    if (Math.abs(number) < 1) return value.length <= 16 ? value : number.toExponential(3)
    return Number(number.toPrecision(4)).toLocaleString(locale, {
      maximumSignificantDigits: 4,
      notation: 'compact'
    })
  }
  return value.length <= 16 ? value : value.slice(0, 15) + '…'
}
