import { z } from 'zod'

export const AnalysisBackupErrorCodes = ['busy', 'invalid', 'artifact', 'limit', 'storage'] as const
export type AnalysisBackupErrorCode = (typeof AnalysisBackupErrorCodes)[number]
export const AnalysisBackupOutcomeSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('cancelled') }),
  z.object({ status: z.literal('error'), code: z.enum(AnalysisBackupErrorCodes) }),
  z.object({
    status: z.literal('done'),
    path: z.string(),
    tasks: z.number().int().nonnegative(),
    artifacts: z.number().int().nonnegative()
  })
])
