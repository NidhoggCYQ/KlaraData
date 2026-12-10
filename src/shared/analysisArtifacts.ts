import { z } from 'zod'
import { ReportStatusSchema } from './analysisReport'

export const AnalysisArtifactPurposeSchema = z.enum([
  'workbook',
  'mysql',
  'join',
  'powerbi',
  'file_execution',
  'material',
  'a4',
  'slides'
])
export const AnalysisArtifactQuerySchema = z.object({
  query: z.string().trim().max(160).default(''),
  purpose: AnalysisArtifactPurposeSchema.optional(),
  offset: z.number().int().nonnegative().default(0)
})
export const AnalysisArtifactSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().uuid(),
  taskTitle: z.string(),
  name: z.string(),
  kind: z.enum(['source', 'output', 'material', 'report']),
  purpose: AnalysisArtifactPurposeSchema,
  updatedAt: z.string(),
  status: z.enum(['present', 'missing', 'changed', ...ReportStatusSchema.options])
})
export const AnalysisArtifactPageSchema = z.object({
  items: z.array(AnalysisArtifactSchema).max(50),
  total: z.number().int().nonnegative(),
  next: z.number().int().nonnegative().nullable()
})
export type AnalysisArtifact = z.infer<typeof AnalysisArtifactSchema>
export type AnalysisArtifactQuery = z.input<typeof AnalysisArtifactQuerySchema>
export type AnalysisArtifactPage = z.infer<typeof AnalysisArtifactPageSchema>
