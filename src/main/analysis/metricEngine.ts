import { randomUUID } from 'node:crypto'
import { AnalysisPlanSchema, type AnalysisRun, type AnalysisSource } from '@shared/analysis'
import {
  METRIC_FACT_NAMES,
  MetricPeriodSchema,
  type MetricAudit,
  type MetricDefinition,
  type MetricFact,
  type MetricIssue,
  type MetricResult,
  type MetricRunInput,
  type MetricSide,
  type MetricVersion
} from '@shared/analysisMetric'
import { AnalysisError } from './errors'
import { datasetTable, type LoadedWorkbook } from './workbook'
import { minus, over, plus, q, renderQ, times, total, type Q } from './studyMath'

type Binding = MetricRunInput['current']
type Context = { loaded: LoadedWorkbook; source: AnalysisSource; binding: Binding }
type Evidence = AnalysisRun['values'][number]['inputs']
const days = (date: string) => Date.parse(date) / 86_400_000
const months = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7))
const fullMonths = (period: NonNullable<Binding['period']>) =>
  period.from.endsWith('-01') && new Date(Date.parse(period.to) + 86_400_000).getUTCDate() === 1

function alignPeriods(
  current: Binding,
  baseline: Binding | undefined,
  grain: MetricDefinition['grain']
) {
  if (!baseline) return 'same'
  const a = current.period
  const b = baseline.period
  if (!a && !b) return 'same'
  if (!a || !b) return 'mismatch'
  if (a.from === b.from && a.to === b.to) return 'same'
  if (a.from <= b.to && b.from <= a.to) return 'mismatch'
  const equalDays = days(a.to) - days(a.from) === days(b.to) - days(b.from)
  const equalMonths =
    fullMonths(a) &&
    fullMonths(b) &&
    months(a.to) - months(a.from) === months(b.to) - months(b.from)
  return (grain === 'day' ? equalDays : grain === 'month' ? equalMonths : equalDays || equalMonths)
    ? 'relative'
    : 'mismatch'
}

function collect(
  context: Context,
  definition: MetricDefinition,
  side: MetricSide,
  relative: boolean
) {
  const { loaded, source, binding } = context
  const { sheet, headerRow, period } = binding
  if (
    (period && !definition.dateField) ||
    (definition.effective &&
      (!period || period.from < definition.effective.from || period.to > definition.effective.to))
  )
    throw new AnalysisError('METRIC_PERIOD')
  const { columns, rows } = datasetTable(loaded, source, sheet, headerRow)
  const resolve = (field: string | undefined) => {
    if (!field) return undefined
    const candidates = columns.filter((column) => column.label.trim() === field)
    if (candidates.length !== 1) throw new AnalysisError('METRIC_FIELDS')
    return candidates[0].key
  }
  const keyColumn = resolve(definition.entityField)!
  const dateColumn = resolve(definition.dateField)
  const numerator = resolve(definition.numerator)!
  const denominator = resolve(definition.denominator)
  const filterColumn = resolve(definition.filter?.field)
  const mappedColumns = new Map(source.origin?.columns?.map((column) => [column.output, column]))
  const mappedRows = new Map(source.origin?.rowMap?.map((row) => [row.output, row]))
  const auditedColumns = [...new Set([keyColumn, numerator, dateColumn, denominator, filterColumn])]
  const keys = new Map<string, number>()
  const issues = new Map<MetricIssue, MetricAudit['issues'][number]>()
  const inputs: Evidence = []
  const numeratorValues: Q[] = []
  const denominatorValues: Q[] = []
  let eligible = 0
  const issue = (code: MetricIssue, row: number) => {
    const entry = issues.get(code) ?? { code, count: 0, rows: [] }
    entry.count++
    if (entry.rows.length < 5) entry.rows.push(row)
    issues.set(code, entry)
  }
  function number(value: string | null, row: number) {
    if (value == null || value.trim() === '') {
      issue('missing_value', row)
      return undefined
    }
    try {
      if (value.length > 160) throw new Error('Decimal text limit')
      return q(value)
    } catch {
      issue('invalid_value', row)
      return undefined
    }
  }

  for (const row of rows) {
    if (filterColumn && (row.cells[filterColumn] ?? '').trim() !== definition.filter!.value)
      continue
    const date = dateColumn ? row.cells[dateColumn]?.trim() : undefined
    const needsDate = !!period || definition.grain !== 'entity'
    const validDate =
      !needsDate || (!!date && MetricPeriodSchema.safeParse({ from: date, to: date }).success)
    if (validDate && period && (date! < period.from || date! > period.to)) continue
    eligible++
    if (eligible > 1000) throw new AnalysisError('METRIC_LIMIT')
    if (!validDate) issue('invalid_date', row.row)
    const key = row.cells[keyColumn]?.trim()
    if (!key) issue('missing_key', row.row)
    else if (validDate) {
      const bucket =
        definition.grain === 'entity'
          ? ''
          : relative
            ? definition.grain === 'month'
              ? months(date!) - months(period!.from)
              : days(date!) - days(period!.from)
            : definition.grain === 'month'
              ? date!.slice(0, 7)
              : date!
      const id = JSON.stringify([key, bucket])
      const earlier = keys.get(id)
      if (earlier !== undefined) {
        issue('duplicate_key', row.row)
        const duplicate = issues.get('duplicate_key')!
        if (!duplicate.rows.includes(earlier) && duplicate.rows.length < 5)
          duplicate.rows.push(earlier)
      } else keys.set(id, row.row)
    }

    const n = number(row.cells[numerator], row.row)
    const d = denominator ? number(row.cells[denominator], row.row) : undefined
    if (n) numeratorValues.push(n)
    if (d) denominatorValues.push(d)
    for (const column of auditedColumns) {
      if (!column) continue
      const value = row.rawCells[column] ?? ''
      if (value.length > 300) throw new AnalysisError('METRIC_LIMIT')
      const input: Evidence[number] = { row: row.row, cell: column + row.row, value, side }
      const mapping = mappedColumns.get(column)
      const parent = mapping && source.origin?.parents?.[mapping.parent]
      const record =
        mapping && mappedRows.get(row.row)?.sources.find((item) => item.parent === mapping.parent)
      if (mapping && parent && record) {
        input.origin = [
          {
            sourceId: parent.id,
            source: parent.name,
            sha256: parent.sha256,
            sheet: parent.sheet,
            cell: mapping.input + record.row,
            value: record.cells?.[mapping.input] ?? value
          }
        ]
      }
      inputs.push(input)
    }
  }

  const n = total(numeratorValues)
  const d = denominator ? total(denominatorValues) : undefined
  const status = !eligible
    ? 'empty'
    : issues.size
      ? 'invalid_rows'
      : d && !d.n
        ? 'zero_denominator'
        : 'ok'
  const audit: MetricAudit = {
    binding,
    rows: eligible,
    excluded: rows.length - eligible,
    keys: keys.size,
    status,
    issues: [...issues.values()]
  }
  return { audit, keys, inputs, n, d, numerator }
}

export function calculateMetric(
  revision: MetricVersion,
  metricId: string,
  current: Context,
  baseline?: Context
): AnalysisRun {
  const started = Date.now()
  const definition = revision.definition
  const alignment = alignPeriods(current.binding, baseline?.binding, definition.grain)
  const a = collect(current, definition, 'current', alignment === 'relative')
  const b = baseline && collect(baseline, definition, 'baseline', alignment === 'relative')
  const id = randomUUID()
  const evidenceId = 'metric:' + id
  const values: AnalysisRun['values'] = []
  const facts: MetricResult['facts'] = {}
  function fact(key: MetricFact, quantity: Q, inputs: Evidence, unit: string, formula: string) {
    const rendered = renderQ(quantity)
    const valueId = id + ':' + key
    facts[key] = valueId
    values.push({
      id: valueId,
      category: METRIC_FACT_NAMES[key].en,
      ...rendered,
      numerator: rendered.value,
      denominator: 1,
      included: new Set(inputs.map((input) => input.side + ':' + input.row)).size,
      blank: 0,
      inputs,
      formula,
      rational: { numerator: quantity.n.toString(), denominator: quantity.d.toString() },
      unit
    })
  }

  const isPercent = !!definition.denominator && definition.unit === '%'
  const scale = q(isPercent ? 100 : 1)
  function valuesFor(side: MetricSide, data: ReturnType<typeof collect>) {
    if (data.audit.status !== 'ok' && data.audit.status !== 'zero_denominator') return undefined
    if (data.d) {
      fact(
        side === 'current' ? 'current_numerator' : 'baseline_numerator',
        data.n,
        data.inputs,
        '',
        'sum(' + definition.numerator + ')'
      )
      fact(
        side === 'current' ? 'current_denominator' : 'baseline_denominator',
        data.d,
        data.inputs,
        '',
        'sum(' + definition.denominator + ')'
      )
    }
    if (data.audit.status === 'zero_denominator') return undefined
    const result = data.d ? times(over(data.n, data.d)!, scale) : data.n
    const formula = data.d
      ? 'sum(' +
        definition.numerator +
        ') / sum(' +
        definition.denominator +
        ')' +
        (isPercent ? ' × 100' : '')
      : 'sum(' + definition.numerator + ')'
    fact(side, result, data.inputs, definition.unit, formula)
    return result
  }

  const value = valuesFor('current', a)
  const previous = b && valuesFor('baseline', b)
  const comparison: MetricResult['comparison'] = b
    ? {
        status: 'unavailable',
        onlyCurrent: [...a.keys.keys()].filter((key) => !b.keys.has(key)).length,
        onlyBaseline: [...b.keys.keys()].filter((key) => !a.keys.has(key)).length
      }
    : undefined
  if (comparison && b && value && previous) {
    comparison.status =
      alignment === 'mismatch'
        ? 'period_mismatch'
        : comparison.onlyCurrent || comparison.onlyBaseline
          ? 'coverage_mismatch'
          : 'ok'
    if (comparison.status === 'ok') {
      const inputs = [...a.inputs, ...b.inputs]
      const unit = definition.unit === '%' ? 'pp' : definition.unit
      const difference = minus(value, previous)
      fact('difference', difference, inputs, unit, 'current − baseline')
      const relative = over(times(difference, q(100)), previous)
      if (relative)
        fact('relative_change', relative, inputs, '%', '(current − baseline) / baseline × 100')
      if (a.d && b.d) {
        const n = times(over(minus(a.n, b.n), b.d)!, scale)
        const d = minus(value, times(over(a.n, b.d)!, scale))
        const multiplier = isPercent ? ' × 100' : ''
        fact('numerator_effect', n, inputs, unit, '(N₁ − N₀) / D₀' + multiplier)
        fact('denominator_effect', d, inputs, unit, '(N₁ / D₁ − N₁ / D₀)' + multiplier)
        fact(
          'residual',
          minus(difference, plus(n, d)),
          inputs,
          unit,
          'difference − numerator effect − denominator effect'
        )
      }
    }
  }
  const plan = AnalysisPlanSchema.parse({
    sourceId: current.source.id,
    sheet: current.binding.sheet,
    headerRow: current.binding.headerRow,
    operation: 'sum',
    measure: a.numerator,
    question: definition.name,
    unit: definition.unit,
    period: current.binding.period
      ? current.binding.period.from + ' – ' + current.binding.period.to
      : ''
  })
  return {
    id,
    createdAt: new Date().toISOString(),
    source: current.source,
    plan,
    measureLabel: definition.name,
    groupLabel: definition.entityField,
    evidenceId,
    scannedRows: a.audit.rows + a.audit.excluded,
    matchedRows: a.audit.rows,
    emptyRows: 0,
    values,
    warnings: [],
    execution: {
      engine: 'semapath-excel/1',
      durationMs: Date.now() - started,
      plan: JSON.stringify({
        metricId,
        version: revision.version,
        current: current.binding,
        baseline: baseline?.binding
      }),
      stdout: JSON.stringify({ status: a.audit.status, comparison: comparison?.status })
    },
    chart: { kind: 'table', evidenceId },
    metric: {
      contract: 'metric/1',
      metricId,
      revision,
      current: a.audit,
      ...(baseline && b && comparison
        ? { baseline: b.audit, baselineSource: baseline.source, comparison }
        : {}),
      facts
    },
    answer: { status: 'draft', candidateHash: '', publishedAt: null }
  }
}
