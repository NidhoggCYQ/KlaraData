import { z } from 'zod'

const field = z.string().trim().min(1).max(120)
export const MetricPeriodSchema = z
  .object({ from: z.iso.date(), to: z.iso.date() })
  .strict()
  .refine(({ from, to }) => from <= to)
export const MetricDefinitionSchema = z
  .object({
    name: field,
    owner: field,
    unit: field.max(30),
    grain: z.enum(['entity', 'day', 'month']),
    entityField: field,
    dateField: field.optional(),
    numerator: field,
    denominator: field.optional(),
    filter: z
      .object({ field, value: z.string().max(240) })
      .strict()
      .optional(),
    effective: MetricPeriodSchema.optional()
  })
  .strict()
  .refine((definition) =>
    definition.grain !== 'entity' || definition.effective ? !!definition.dateField : true
  )
export const MetricVersionSchema = z.object({
  version: z.number().int().positive(),
  createdAt: z.iso.datetime(),
  definition: MetricDefinitionSchema
})
export const MetricEntrySchema = z.object({
  id: z.string().uuid(),
  versions: z.array(MetricVersionSchema).min(1).max(50)
})
export const MetricSaveSchema = z
  .object({
    metricId: z.string().uuid().optional(),
    baseVersion: z.number().int().positive().optional(),
    definition: MetricDefinitionSchema
  })
  .strict()
  .refine(({ metricId, baseVersion }) => !!metricId === !!baseVersion)
const MetricBindingSchema = z
  .object({
    sourceId: z.string().uuid(),
    sheet: z.string().min(1).max(200),
    headerRow: z.number().int().min(1).max(100000),
    period: MetricPeriodSchema.optional()
  })
  .strict()
export const MetricRunInputSchema = z
  .object({
    metricId: z.string().uuid(),
    version: z.number().int().positive(),
    current: MetricBindingSchema,
    baseline: MetricBindingSchema.optional()
  })
  .strict()

const metricIssues = [
  'missing_key',
  'duplicate_key',
  'missing_value',
  'invalid_value',
  'invalid_date'
] as const
const metricFacts = [
  'current',
  'current_numerator',
  'current_denominator',
  'baseline',
  'baseline_numerator',
  'baseline_denominator',
  'difference',
  'relative_change',
  'numerator_effect',
  'denominator_effect',
  'residual'
] as const
export const MetricSideSchema = z.enum(['current', 'baseline'])
const MetricAuditSchema = z.object({
  binding: MetricBindingSchema,
  rows: z.number().int().nonnegative(),
  excluded: z.number().int().nonnegative(),
  keys: z.number().int().nonnegative(),
  status: z.enum(['ok', 'empty', 'invalid_rows', 'zero_denominator']),
  issues: z.array(
    z.object({
      code: z.enum(metricIssues),
      count: z.number().int().positive(),
      rows: z.array(z.number().int().positive()).max(5)
    })
  )
})
export const MetricResultSchema = z.object({
  contract: z.literal('metric/1'),
  metricId: z.string().uuid(),
  revision: MetricVersionSchema,
  current: MetricAuditSchema,
  baseline: MetricAuditSchema.optional(),
  comparison: z
    .object({
      status: z.enum(['ok', 'coverage_mismatch', 'period_mismatch', 'unavailable']),
      onlyCurrent: z.number().int().nonnegative(),
      onlyBaseline: z.number().int().nonnegative()
    })
    .optional(),
  facts: z.partialRecord(z.enum(metricFacts), z.string())
})

export type MetricDefinition = z.infer<typeof MetricDefinitionSchema>
export type MetricEntry = z.infer<typeof MetricEntrySchema>
export type MetricVersion = z.infer<typeof MetricVersionSchema>
export type MetricRunInput = z.infer<typeof MetricRunInputSchema>
export type MetricResult = z.infer<typeof MetricResultSchema>
export type MetricSide = z.infer<typeof MetricSideSchema>
export type MetricAudit = z.infer<typeof MetricAuditSchema>
export type MetricIssue = (typeof metricIssues)[number]
export type MetricFact = (typeof metricFacts)[number]
export const METRIC_FACT_NAMES: Record<MetricFact, { zh: string; en: string }> = {
  current: { zh: '当前值', en: 'Current value' },
  current_numerator: { zh: '当前分子', en: 'Current numerator' },
  current_denominator: { zh: '当前分母', en: 'Current denominator' },
  baseline: { zh: '对照值', en: 'Baseline value' },
  baseline_numerator: { zh: '对照分子', en: 'Baseline numerator' },
  baseline_denominator: { zh: '对照分母', en: 'Baseline denominator' },
  difference: { zh: '差值', en: 'Difference' },
  relative_change: { zh: '相对变化', en: 'Relative change' },
  numerator_effect: { zh: '分子贡献', en: 'Numerator effect' },
  denominator_effect: { zh: '分母贡献', en: 'Denominator effect' },
  residual: { zh: '残差', en: 'Residual' }
}
