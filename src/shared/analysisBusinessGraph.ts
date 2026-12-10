import { z } from 'zod'

const id = z.string().uuid()
const hash = z.string().regex(/^[a-f0-9]{64}$/)
export const BUSINESS_NODE_KINDS = ['question', 'finding', 'gap', 'evidence', 'action'] as const
export const BUSINESS_EDGE_KINDS = ['relates', 'supports', 'requires'] as const
const BusinessReferenceSchema = z
  .object({ runId: id, candidateHash: hash, valueId: z.string().min(1).max(200) })
  .strict()
export const BusinessNodeSchema = z
  .object({
    id,
    kind: z.enum(BUSINESS_NODE_KINDS),
    title: z.string().trim().min(1).max(160),
    detail: z.string().trim().max(900),
    parentId: id.optional(),
    reference: BusinessReferenceSchema.optional()
  })
  .strict()
const BusinessEdgeSchema = z
  .object({
    from: id,
    to: id,
    kind: z.enum(BUSINESS_EDGE_KINDS)
  })
  .strict()
const contents = {
  nodes: z.array(BusinessNodeSchema).max(60),
  edges: z.array(BusinessEdgeSchema).max(120)
}
export const BusinessGraphChangeSchema = z
  .object({ ...contents, baseVersion: z.number().int().nonnegative() })
  .strict()
export const BusinessGraphVersionSchema = z.object({
  ...contents,
  version: z.number().int().positive(),
  createdAt: z.iso.datetime()
})
export const BusinessPngSchema = z
  .object({
    image: z
      .string()
      .min(32)
      .max(8 * 1024 * 1024)
      .regex(/^[+/=a-zA-Z0-9]+$/)
  })
  .strict()
export type BusinessGraphChange = z.infer<typeof BusinessGraphChangeSchema>
export type BusinessGraphVersion = z.infer<typeof BusinessGraphVersionSchema>
export type BusinessNode = z.infer<typeof BusinessNodeSchema>
export type BusinessEdge = z.infer<typeof BusinessEdgeSchema>
export type BusinessReference = z.infer<typeof BusinessReferenceSchema>
