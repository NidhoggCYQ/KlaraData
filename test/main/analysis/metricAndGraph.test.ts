import * as XLSX from 'xlsx'
import { randomUUID } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { AnalysisRunSchema, type AnalysisSource, type AnalysisTask } from '@shared/analysis'
import type { BusinessNode, BusinessReference } from '@shared/analysisBusinessGraph'
import type { MetricDefinition, MetricRunInput } from '@shared/analysisMetric'
import { calculateMetric } from '@/analysis/metricEngine'
import { calculateWorkbook } from '@/analysis/workbook'
import { appendBusinessGraph } from '@/analysis/businessGraph'
import { candidateHash } from '@/analysis/integrity'
import { freezeReportAnswer } from '@/analysis/reports/snapshot'
import { buildReportDocument } from '@/analysis/reports/document'

const time = '2026-12-02T00:00:00.000Z'
const metricId = randomUUID()
const definition: MetricDefinition = {
  name: '门店达成率',
  owner: '经营组',
  unit: '%',
  grain: 'entity',
  entityField: '地区',
  dateField: '日期',
  numerator: '实际',
  denominator: '目标',
  filter: { field: '渠道', value: '门店' }
}
const date = (month: string) => '2026-' + month + '-01'
function source(rows: string[][], month: string, endDay = '31', sha256 = '1'.repeat(64)) {
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ['日期', '地区', '实际', '目标', '修订实际', '渠道'],
      ...rows.map(([region, value, target, revised, channel]) => [
        date(month),
        region,
        value,
        target,
        revised ?? value,
        channel ?? '门店'
      ])
    ]),
    '业务'
  )
  const metadata: AnalysisSource = {
    id: randomUUID(),
    name: month + '.xlsx',
    path: 'historical/' + month + '.xlsx',
    bytes: 10,
    sha256,
    modifiedAt: time,
    boundAt: time,
    sheets: [{ name: '业务', firstRow: 1, lastRow: rows.length + 1, columnCount: 6 }]
  }
  const binding: MetricRunInput['current'] = {
    sourceId: metadata.id,
    sheet: '业务',
    headerRow: 1,
    period: { from: date(month), to: '2026-' + month + '-' + endDay }
  }
  return { loaded: { book, source: metadata }, source: metadata, binding }
}
const current = () =>
  source(
    [
      ['East', '128', '150', '130'],
      ['South', '132', '150', '136'],
      ['North', '100', '150', '110'],
      ['East', '999', '999', '999', 'Online']
    ],
    '02',
    '28'
  )
const baseline = () =>
  source(
    [
      ['East', '108', '150'],
      ['South', '72', '150'],
      ['North', '90', '100']
    ],
    '01',
    '31',
    '2'.repeat(64)
  )
function published() {
  const run = AnalysisRunSchema.parse(
    calculateMetric({ version: 1, createdAt: time, definition }, metricId, current(), baseline())
  )
  run.answer = { status: 'published', candidateHash: candidateHash(run), publishedAt: time }
  const task: AnalysisTask = {
    id: randomUUID(),
    version: 1,
    title: 'Business review',
    createdAt: time,
    updatedAt: time,
    sources: [run.source, run.metric!.baselineSource!],
    runs: [run],
    turns: []
  }
  const reference = (fact: 'current' | 'difference'): BusinessReference => ({
    runId: run.id,
    candidateHash: run.answer.candidateHash,
    valueId: run.metric!.facts[fact]!
  })
  return { task, run, reference }
}

describe('D09 metric definitions and comparable scopes', () => {
  it('retains exact contributions, both source versions and the earlier formula', () => {
    const { run } = published()
    const facts = Object.fromEntries(
      Object.entries(run.metric!.facts).map(([key, id]) => [
        key,
        run.values.find((value) => value.id === id)
      ])
    )
    expect(facts.current?.value).toBe('80')
    expect(facts.baseline?.value).toBe('67.5')
    expect(facts.difference).toMatchObject({ value: '12.5', unit: 'pp' })
    expect(facts.numerator_effect?.value).toBe('22.5')
    expect(facts.denominator_effect?.value).toBe('-10')
    expect(facts.residual?.value).toBe('0')
    expect(new Set(facts.difference?.inputs.map((item) => item.side))).toEqual(
      new Set(['current', 'baseline'])
    )
    expect(run.metric?.current).toMatchObject({ rows: 3, excluded: 1, keys: 3 })

    const revised = calculateMetric(
      { version: 2, createdAt: time, definition: { ...definition, numerator: '修订实际' } },
      metricId,
      current(),
      baseline()
    )
    expect(revised.values.find((value) => value.id === revised.metric?.facts.current)?.exact).toBe(
      '752 / 9'
    )
    expect(run.metric?.revision).toMatchObject({ version: 1, definition: { numerator: '实际' } })
  })

  it('reports invalid rows, zero denominators and incompatible coverage without making a delta', () => {
    const revision = { version: 1, createdAt: time, definition }
    const duplicate = calculateMetric(
      revision,
      metricId,
      source(
        [
          ['East', '2', '1'],
          ['East', '4', '1'],
          ['', '5', '1'],
          ['North', '', '1']
        ],
        '03'
      ),
      baseline()
    )
    expect(duplicate.metric?.current.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'duplicate_key', rows: [3, 2] }),
        expect.objectContaining({ code: 'missing_key', rows: [4] }),
        expect.objectContaining({ code: 'missing_value', rows: [5] })
      ])
    )
    expect(duplicate.metric?.facts.difference).toBeUndefined()
    expect(duplicate.metric?.facts.baseline).toBeDefined()
    const zero = calculateMetric(revision, metricId, source([['East', '2', '0']], '03'))
    expect(zero.metric?.current.status).toBe('zero_denominator')
    expect(zero.metric?.facts.current).toBeUndefined()
    expect(
      zero.values.find((value) => value.id === zero.metric?.facts.current_denominator)?.value
    ).toBe('0')
    const mismatch = calculateMetric(
      revision,
      metricId,
      source(
        [
          ['East', '2', '1'],
          ['Central', '4', '1']
        ],
        '03'
      ),
      baseline()
    )
    expect(mismatch.metric?.comparison).toEqual({
      status: 'coverage_mismatch',
      onlyBaseline: 2,
      onlyCurrent: 1
    })
    expect(mismatch.metric?.facts.difference).toBeUndefined()
  })
})

describe('D10 business graph and composed report', () => {
  it('isolates scope across intermediate nodes and permits explicit cross-links', () => {
    const { task, reference } = published()
    const root: BusinessNode = {
      id: randomUUID(),
      kind: 'question',
      title: 'Root',
      detail: '',
      reference: reference('current')
    }
    const middle: BusinessNode = {
      id: randomUUID(),
      kind: 'finding',
      title: 'Middle',
      detail: '',
      parentId: root.id
    }
    const child: BusinessNode = {
      id: randomUUID(),
      kind: 'evidence',
      title: 'Child',
      detail: '',
      parentId: middle.id,
      reference: reference('difference')
    }
    expect(() =>
      appendBusinessGraph(task, { baseVersion: 0, nodes: [root, middle, child], edges: [] })
    ).toThrow('GRAPH_SCOPE')
    const nodes = [root, middle, { ...child, parentId: undefined }]
    expect(
      appendBusinessGraph(task, {
        baseVersion: 0,
        nodes,
        edges: [{ from: middle.id, to: child.id, kind: 'supports' }]
      })
    ).toBe(true)
    expect(() => appendBusinessGraph(task, { baseVersion: 0, nodes, edges: [] })).toThrow(
      'WORKSPACE_CONFLICT'
    )
    expect(() =>
      appendBusinessGraph(task, {
        baseVersion: 1,
        nodes: [{ ...root, parentId: middle.id }, middle],
        edges: []
      })
    ).toThrow('GRAPH_STRUCTURE')
    expect(task.businessGraphs?.map((graph) => graph.version)).toEqual([1])
  })

  it('composes a numeric fact and chart from the published calculation', () => {
    const { task } = published()
    const input = current()
    const run = AnalysisRunSchema.parse(
      calculateWorkbook(input.loaded, input.source, {
        sourceId: input.source.id,
        sheet: '业务',
        headerRow: 1,
        operation: 'sum',
        measure: 'C',
        groupBy: 'B',
        filters: [{ column: 'F', operator: 'eq', value: '门店' }],
        question: '分区域金额',
        unit: '元',
        period: '2026-02'
      })
    )
    run.answer = { status: 'published', candidateHash: candidateHash(run), publishedAt: time }
    task.runs.push(run)
    const body = [
      { kind: 'fact' as const, id: randomUUID(), runId: run.id, valueId: run.values[0].id },
      { kind: 'chart' as const, id: randomUUID(), runId: run.id }
    ]
    const frozen = freezeReportAnswer(
      task,
      {
        kind: 'run',
        id: run.id,
        candidateHash: run.answer.candidateHash
      },
      body
    )
    const html = buildReportDocument(
      frozen,
      { format: 'a4', locale: 'zh-CN', title: '分区域金额' },
      'hash'
    )
    expect(html).toContain('href="#E1.1"')
    expect(html).toContain('<svg')
    expect(html).toContain(run.values[0].value)
  })

  it('freezes graph text and both source fingerprints and links back to the exact cited value', () => {
    const { task, run, reference } = published()
    const node: BusinessNode = {
      id: randomUUID(),
      title: '调整前后对照 <重点>',
      kind: 'finding',
      detail: '保留报告正文',
      reference: reference('difference')
    }
    appendBusinessGraph(task, { baseVersion: 0, nodes: [node], edges: [] })
    const answer = { kind: 'run' as const, id: run.id, candidateHash: run.answer.candidateHash }
    const frozen = freezeReportAnswer(task, answer, [
      { kind: 'node', id: randomUUID(), graphVersion: 1, nodeId: node.id },
      { kind: 'action', id: randomUUID(), text: '复核分母' }
    ])
    appendBusinessGraph(task, {
      baseVersion: 1,
      nodes: [{ ...node, title: '名称改变' }],
      edges: []
    })
    expect(frozen.body?.[0]).toMatchObject({ node: { title: node.title } })
    expect(frozen.runs[0].metric?.baselineSource).toHaveProperty('sha256', '2'.repeat(64))
    expect(frozen.runs[0].metric?.baselineSource).not.toHaveProperty('path')
    const html = buildReportDocument(
      frozen,
      { format: 'a4', locale: 'zh-CN', title: '测试' },
      'report-hash'
    )
    const index = run.values.findIndex((value) => value.id === node.reference!.valueId) + 1
    expect(html).toContain('调整前后对照 &lt;重点&gt;')
    expect(html).toContain('href="#E1.' + index + '"')
    expect(html).toContain('id="E1.' + index + '"')
    expect(html).toContain('复核分母')
    expect(() =>
      freezeReportAnswer(task, answer, [
        { kind: 'fact', id: randomUUID(), runId: randomUUID(), valueId: 'invalid' }
      ])
    ).toThrow('REPORT_INVALID_SNAPSHOT')
  })
})
