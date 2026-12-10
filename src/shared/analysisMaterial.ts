import { z } from 'zod'

export const ANALYSIS_MATERIAL_MAX_BYTES = 20 * 1024 * 1024
export const ANALYSIS_MATERIAL_TEXT_MAX_BYTES = 1024 * 1024
export const ANALYSIS_MATERIAL_LIMIT = 50
export const AnalysisMaterialKindSchema = z.enum(['pdf', 'txt', 'md'])
export const AnalysisMaterialSchema = z
  .object({
    id: z.string().uuid(),
    name: z
      .string()
      .min(1)
      .max(255)
      .regex(/^[^/\\\u0000-\u001f\u007f]+$/),
    kind: AnalysisMaterialKindSchema,
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    bytes: z.number().int().positive().max(ANALYSIS_MATERIAL_MAX_BYTES),
    createdAt: z.iso.datetime()
  })
  .refine(({ name, kind }) => name.toLowerCase().endsWith('.' + kind))
export const AnalysisMaterialPreviewSchema = z.object({
  material: AnalysisMaterialSchema,
  text: z.string().max(120000).nullable(),
  truncated: z.boolean()
})
export const AnalysisMaterialSearchQuerySchema = z.object({
  query: z.string().trim().min(1).max(200),
  limit: z.number().int().min(1).max(ANALYSIS_MATERIAL_LIMIT).default(20)
})
export const AnalysisMaterialSearchMatchSchema = z.object({
  material: AnalysisMaterialSchema,
  matchedIn: z.enum(['name', 'content', 'both']),
  matchCount: z.number().int().positive(),
  snippet: z.string().max(240).nullable()
})
export const AnalysisMaterialSearchResultSchema = z.object({
  query: z.string().min(1).max(200),
  searchedCount: z.number().int().nonnegative(),
  skippedPdfCount: z.number().int().nonnegative(),
  skippedUnreadableCount: z.number().int().nonnegative(),
  matches: z.array(AnalysisMaterialSearchMatchSchema)
})
export type AnalysisMaterial = z.infer<typeof AnalysisMaterialSchema>
export type AnalysisMaterialPreview = z.infer<typeof AnalysisMaterialPreviewSchema>
export type AnalysisMaterialSearchQuery = z.infer<typeof AnalysisMaterialSearchQuerySchema>
export type AnalysisMaterialSearchMatch = z.infer<typeof AnalysisMaterialSearchMatchSchema>
export type AnalysisMaterialSearchResult = z.infer<typeof AnalysisMaterialSearchResultSchema>
