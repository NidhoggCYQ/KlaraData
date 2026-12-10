import { describe, expect, it } from 'vitest'
import { renderStudyCharts } from '@shared/analysisChartSvg'
import {
  buildAnalysisView,
  buildBasicAnalysisView,
  lineSegments,
  makeViewAxis,
  viewLinePositions
} from '@shared/analysisView'
import type { StudyChart } from '@shared/analysisStudy'

const nums = [
  { id: 'large', value: '9007199254740993', exact: '9007199254740993', category: '订单 A' },
  { id: 'tiny', value: '0.0000000001', exact: '0.0000000001', category: '订单 B' }
]
const note = { zh: '', en: '' }

describe('Shared analysis view contract', () => {
  it('keeps the exact evidence and decimals separate from the geometry', () => {
    const view = buildBasicAnalysisView('bar', nums, { label: '金额', unit: '元' })!
    expect(view.values).toEqual(nums.map(({ category: _, ...point }) => point))
    expect(view.chart.points.map((point) => point.valueId)).toEqual(['large', 'tiny'])
    expect(makeViewAxis(['9007199254740992', '9007199254740993'], false)?.positions).toEqual([0, 1])
    expect(makeViewAxis(['-0.0000000001', '0', '0.0000000001'])).toMatchObject({
      positions: [0, 0.5, 1],
      zero: 0.5
    })
  })

  it('rejects missing references, distinguishes ratios and percentage points', () => {
    const chart: StudyChart = {
      kind: 'bar',
      xLabel: '组',
      yLabel: '差值',
      unit: '百分点',
      note,
      points: [{ valueId: 'tiny', label: '差值' }]
    }
    expect(buildAnalysisView(chart, [])).toBeNull()
    expect(buildAnalysisView(chart, nums)?.axes.y).toBe('percentage-point')
    expect(buildAnalysisView({ ...chart, unit: '%' }, nums)?.axes.y).toBe('percent')
  })

  it('uses period spacing and breaks the line over a missing month', () => {
    const points = ['2026-01', '2026-03', '2026-04'].map((category, index) => ({
      id: String(index),
      category,
      value: String(index + 1),
      exact: String(index + 1)
    }))
    const view = buildBasicAnalysisView('line', points, { label: '收入', unit: '元' })!
    expect(view).toMatchObject({ missing: 'gap', motion: 'static', axes: { x: 'period' } })
    expect(viewLinePositions(view)).toEqual([0, 59 / 90, 1])
    expect(lineSegments(view.chart.points, (index) => index)).toEqual([[0], [1, 2]])
  })

  it('retains exact SVG labels in two themes and preserves configured series roles', () => {
    const base: StudyChart = {
      kind: 'bar',
      xLabel: '组',
      yLabel: '差值',
      unit: '百分点',
      note,
      points: nums.map((point) => ({ valueId: point.id, label: point.category }))
    }
    for (const dark of [false, true]) {
      const svg = renderStudyCharts(base, nums, { dark, reference: (id) => 'ref-' + id }).join('')
      expect(svg).toContain('data-view-version="analysis-view/1"')
      expect(svg).toContain('data-value-unit="percentage-point"')
      expect(svg).toContain('9007199254740993')
      expect(svg).toContain('0.0000000001')
      expect(svg).toContain('href="#ref-large"')
      expect(svg).toContain(dark ? '#e8eef7' : '#172638')
      expect(svg).not.toMatch(/NaN|Infinity/)
    }
    const chart: StudyChart = {
      ...base,
      kind: 'line',
      seriesRoles: { 计划: 'target', 实际: 'actual' },
      points: ['计划', '实际'].flatMap((series) =>
        nums.map((point, i) => ({
          valueId: point.id,
          label: point.category,
          series,
          time: '2026-01-0' + (i + 1)
        }))
      )
    }
    const line = renderStudyCharts(chart, nums).join('')
    expect(line).toContain('data-series-role="actual"')
    expect(line).toContain('data-series-role="target" stroke-dasharray="5 4"')
  })
})
