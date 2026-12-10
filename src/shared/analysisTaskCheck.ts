import { z } from 'zod'

const count = z.number().int().nonnegative()
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
export const AnalysisCheckScheduleInputSchema = z
  .object({
    time,
    timezone: z.string().trim().min(1).max(128),
    enabled: z.boolean(),
    notifyOnFailure: z.boolean()
  })
  .strict()

const schedule = AnalysisCheckScheduleInputSchema.extend({ nextRunAt: count.nullable() })
const CheckIssueSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.enum(['source', 'material', 'report']),
  code: z.enum(['missing', 'changed', 'invalid', 'unreadable'])
})
export const AnalysisCheckResultSchema = z.object({
  version: z.literal(1),
  checked: z.object({ source: count, material: count, report: count }),
  issueCount: count,
  issues: z.array(CheckIssueSchema).max(50)
})
export const AnalysisCheckRunSchema = z.object({
  id: z.string().uuid(),
  status: z.enum(['queued', 'running', 'completed', 'failed', 'cancelled']),
  reason: z.enum(['scheduled', 'manual']),
  scheduledAt: count,
  completedAt: count.nullable(),
  error: z
    .enum(['problems', 'timeout', 'interrupted', 'unavailable', 'cancelled', 'paused', 'busy'])
    .nullable(),
  result: AnalysisCheckResultSchema.nullable()
})
export const AnalysisCheckStatusSchema = z.object({
  schedule: schedule.nullable(),
  runs: z.array(AnalysisCheckRunSchema).max(30),
  scheduler: z.enum(['stopped', 'starting', 'running', 'idle', 'error'])
})
export const AnalysisCheckCountsSchema = z.object({
  total: count,
  completed: count,
  failed: count,
  cancelled: count,
  active: count
})
export const AnalysisCheckTaskStatsSchema = z.object({
  taskId: z.string().uuid(),
  taskTitle: z.string(),
  schedule: schedule.nullable(),
  counts: AnalysisCheckCountsSchema,
  lastRun: AnalysisCheckRunSchema.nullable()
})
export const AnalysisCheckStatsSchema = z.object({
  scheduler: z.enum(['stopped', 'starting', 'running', 'idle', 'error']),
  summary: z.object({
    taskCount: count,
    scheduledTaskCount: count,
    totalRuns: count,
    completedRuns: count,
    failedRuns: count,
    cancelledRuns: count,
    activeRuns: count
  }),
  tasks: z.array(AnalysisCheckTaskStatsSchema)
})

export type AnalysisCheckScheduleInput = z.infer<typeof AnalysisCheckScheduleInputSchema>
export type AnalysisCheckResult = z.infer<typeof AnalysisCheckResultSchema>
export type AnalysisCheckIssue = z.infer<typeof CheckIssueSchema>
export type AnalysisCheckRun = z.infer<typeof AnalysisCheckRunSchema>
export type AnalysisCheckStatus = z.infer<typeof AnalysisCheckStatusSchema>
export type AnalysisCheckCounts = z.infer<typeof AnalysisCheckCountsSchema>
export type AnalysisCheckTaskStats = z.infer<typeof AnalysisCheckTaskStatsSchema>
export type AnalysisCheckStats = z.infer<typeof AnalysisCheckStatsSchema>
