import { z } from 'zod'
import { BusinessNodeSchema } from './analysisBusinessGraph'

const id = z.string().uuid()
const paragraph = z
  .object({
    kind: z.enum(['paragraph', 'action']),
    id,
    text: z.string().trim().min(1).max(1200)
  })
  .strict()
const numeric = z
  .object({
    kind: z.literal('fact'),
    id,
    runId: id,
    valueId: z.string().min(1).max(200)
  })
  .strict()
const view = z.object({ kind: z.enum(['table', 'chart']), id, runId: id }).strict()
const node = z
  .object({
    kind: z.literal('node'),
    id,
    graphVersion: z.number().int().positive(),
    nodeId: id
  })
  .strict()
const frozenNode = node.extend({ node: BusinessNodeSchema })
const limit = 24
const distinct = (items: { id: string }[]) =>
  items.length === new Set(items.map(({ id }) => id)).size
export const ReportBodySchema = z
  .array(z.discriminatedUnion('kind', [paragraph, numeric, view, node]))
  .min(1)
  .max(limit)
  .refine(distinct)
export const FrozenReportBodySchema = z
  .array(z.discriminatedUnion('kind', [paragraph, numeric, view, frozenNode]))
  .min(1)
  .max(limit)
  .refine(distinct)
export type ReportBody = z.infer<typeof ReportBodySchema>
export type FrozenReportBody = z.infer<typeof FrozenReportBodySchema>
