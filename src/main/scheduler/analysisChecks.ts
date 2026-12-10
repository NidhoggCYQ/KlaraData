import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import type { CronJob, CronJobRun } from '@shared/cronJobs'
import {
  AnalysisCheckResultSchema,
  type AnalysisCheckResult,
  type AnalysisCheckRun,
  type AnalysisCheckScheduleInput,
  type AnalysisCheckStats,
  type AnalysisCheckStatus,
  type AnalysisCheckTaskStats
} from '@shared/analysisTaskCheck'
import { AnalysisError } from '@/analysis/errors'
import type { CronExpressionService } from './cronExpressionService'
import type { CronJobsRepository } from './repository'
import { analysisCheckJobId, analysisCheckTaskId } from './jobTarget'

type Runner = (taskId: string, signal: AbortSignal) => Promise<AnalysisCheckResult>
type FailureNotice = (runId: string) => void
const scheduledDescription = 'Daily task integrity check'
const timeoutMs = 60000
const resultError = z.enum([
  'problems',
  'timeout',
  'interrupted',
  'unavailable',
  'cancelled',
  'paused',
  'busy'
])
const defaultTime = '09:00'
const defaultTimezone = 'UTC'
const idSchema = z.string().uuid()

function toRun(run: CronJobRun): AnalysisCheckRun {
  let result: AnalysisCheckResult | null = null
  if (run.outputPreview) {
    try {
      const parsed = AnalysisCheckResultSchema.safeParse(JSON.parse(run.outputPreview))
      if (parsed.success) result = parsed.data
    } catch {
      // Historical records may have been interrupted before writing their structured result.
    }
  }
  const error = resultError.safeParse(run.error)
  return {
    id: run.id,
    status: run.status,
    reason: run.reason,
    scheduledAt: run.scheduledAt,
    completedAt: run.completedAt,
    error: error.success ? error.data : run.status === 'failed' ? 'interrupted' : null,
    result
  }
}

export class AnalysisCheckScheduler {
  private readonly claimOwner = 'analysis-check:' + randomUUID()
  private readonly active = new Map<string, { runId: string; abort: AbortController }>()
  private check?: Runner
  private notice?: FailureNotice

  constructor(
    private readonly repository: CronJobsRepository,
    private readonly expressions: CronExpressionService,
    private readonly reconcileScheduler: (
      reason: string
    ) => Promise<{ state: AnalysisCheckStatus['scheduler'] }>,
    private readonly schedulerState: () => AnalysisCheckStatus['scheduler']
  ) {}

  connect(check: Runner, notice?: FailureNotice) {
    this.check = check
    this.notice = notice
  }

  private toSchedule(job: CronJob | null): AnalysisCheckStatus['schedule'] {
    if (job?.description !== scheduledDescription) return null
    const [minute = '0', hour = '9'] = job.cronExpr.split(' ')
    return {
      time: hour.padStart(2, '0') + ':' + minute.padStart(2, '0'),
      timezone: job.timezone,
      enabled: job.enabled,
      notifyOnFailure: job.delivery.notifyOnFailure,
      nextRunAt: job.nextRunAt
    }
  }

  status(taskId: string): AnalysisCheckStatus {
    const job = this.repository.getJob(analysisCheckJobId(taskId))
    return {
      schedule: this.toSchedule(job),
      runs: job ? this.repository.listRunsByJob(job.id, 30).map(toRun) : [],
      scheduler: this.schedulerState()
    }
  }

  stats(tasks: Array<{ id: string; title: string }>): AnalysisCheckStats {
    const scoped = tasks.filter((task) => idSchema.safeParse(task.id).success)
    const jobIds = scoped.map((task) => analysisCheckJobId(task.id))
    const jobsById = new Map<string, CronJob>()
    for (const jobId of jobIds) {
      const job = this.repository.getJob(jobId)
      if (job) jobsById.set(jobId, job)
    }
    const countsByJob = new Map(
      this.repository.summarizeRunsByJobs(jobIds).map((item) => [item.jobId, item])
    )
    const latestByJob = new Map(
      this.repository.listLatestRunsByJobs(jobIds).map((run) => [run.jobId, toRun(run)])
    )

    const items: AnalysisCheckTaskStats[] = []
    let scheduledTaskCount = 0
    let totalRuns = 0
    let completedRuns = 0
    let failedRuns = 0
    let cancelledRuns = 0
    let activeRuns = 0

    for (const task of scoped) {
      const jobId = analysisCheckJobId(task.id)
      const schedule = this.toSchedule(jobsById.get(jobId) ?? null)
      const rawCounts = countsByJob.get(jobId)
      const counts = {
        total: rawCounts?.total ?? 0,
        completed: rawCounts?.completed ?? 0,
        failed: rawCounts?.failed ?? 0,
        cancelled: rawCounts?.cancelled ?? 0,
        active: rawCounts?.active ?? 0
      }
      if (!schedule && counts.total === 0) continue

      if (schedule?.enabled) scheduledTaskCount += 1
      totalRuns += counts.total
      completedRuns += counts.completed
      failedRuns += counts.failed
      cancelledRuns += counts.cancelled
      activeRuns += counts.active

      items.push({
        taskId: task.id,
        taskTitle: task.title,
        schedule,
        counts,
        lastRun: latestByJob.get(jobId) ?? null
      })
    }

    items.sort((left, right) => {
      const rightTime = right.lastRun?.scheduledAt ?? -1
      const leftTime = left.lastRun?.scheduledAt ?? -1
      if (rightTime !== leftTime) return rightTime - leftTime
      const rightEnabled = right.schedule?.enabled ? 1 : 0
      const leftEnabled = left.schedule?.enabled ? 1 : 0
      if (rightEnabled !== leftEnabled) return rightEnabled - leftEnabled
      return left.taskTitle.localeCompare(right.taskTitle)
    })

    return {
      scheduler: this.schedulerState(),
      summary: {
        taskCount: items.length,
        scheduledTaskCount,
        totalRuns,
        completedRuns,
        failedRuns,
        cancelledRuns,
        activeRuns
      },
      tasks: items
    }
  }

  async save(taskId: string, input: AnalysisCheckScheduleInput) {
    this.writeJob(taskId, input)
    await this.reconcileScheduler('analysis-check-save')
    return this.status(taskId)
  }

  async toggle(taskId: string, enabled: boolean) {
    const schedule = this.status(taskId).schedule
    if (!schedule) throw new AnalysisError('NOT_FOUND')
    return this.save(taskId, {
      time: schedule.time,
      timezone: schedule.timezone,
      enabled,
      notifyOnFailure: schedule.notifyOnFailure
    })
  }

  async remove(taskId: string) {
    if (!this.status(taskId).schedule) throw new AnalysisError('NOT_FOUND')
    this.writeJob(taskId, null)
    await this.reconcileScheduler('analysis-check-remove')
    return this.status(taskId)
  }

  async runNow(taskId: string) {
    const id = analysisCheckJobId(taskId)
    if (!this.check) throw new AnalysisError('CHECK_UNAVAILABLE')
    if (this.active.has(id)) throw new AnalysisError('BUSY')
    const job = this.repository.getJob(id) ?? this.writeJob(taskId, null)
    const run = this.repository.queueRun({ jobId: id, scheduledAt: Date.now(), reason: 'manual' })
    await this.execute(job, run)
    return this.status(taskId)
  }

  cancel(taskId: string, runId: string) {
    const id = analysisCheckJobId(taskId)
    const active = this.active.get(id)
    if (active?.runId !== runId) return false
    active.abort.abort()
    this.repository.finishAnalysisCheck(runId, 'cancelled', null, 'cancelled')
    return true
  }

  stop() {
    for (const current of this.active.values()) {
      current.abort.abort()
      this.repository.finishAnalysisCheck(current.runId, 'cancelled', null, 'cancelled')
    }
    this.active.clear()
  }

  reconcile(job: CronJob, now: number, skipExpired: boolean) {
    if (!job.enabled) return
    const validation = this.expressions.validate(job.cronExpr, job.timezone, now)
    const nextRunAt = validation.valid
      ? job.nextRunAt != null && !(skipExpired && job.nextRunAt <= now)
        ? job.nextRunAt
        : validation.nextRunAt
      : null
    if (job.nextRunAt !== nextRunAt || job.scheduleError !== validation.error)
      this.repository.updateScheduleState(job.id, {
        nextRunAt,
        scheduleError: validation.error,
        now
      })
  }

  async execute(job: CronJob, run: CronJobRun) {
    if (run.jobId !== job.id || run.status !== 'queued') return
    const parsed = idSchema.safeParse(analysisCheckTaskId(job.id))
    const claimed = this.repository.claimRun(run.id, this.claimOwner)
    if (!claimed) return
    if (run.reason === 'scheduled' && !job.enabled) {
      this.repository.finishAnalysisCheck(run.id, 'cancelled', null, 'paused')
      return
    }
    if (this.active.has(job.id)) {
      this.repository.finishAnalysisCheck(run.id, 'cancelled', null, 'busy')
      return
    }
    if (!parsed.success || !this.check) {
      this.repository.finishAnalysisCheck(run.id, 'failed', null, 'unavailable')
      return
    }

    const abort = new AbortController()
    const expiry = AbortSignal.timeout(timeoutMs)
    const signal = AbortSignal.any([abort.signal, expiry])
    this.active.set(job.id, { runId: run.id, abort })
    let failed = false
    try {
      const result = AnalysisCheckResultSchema.parse(await this.check(parsed.data, signal))
      signal.throwIfAborted()
      const issue = result.issueCount > 0
      const finished = this.repository.finishAnalysisCheck(
        run.id,
        issue ? 'failed' : 'completed',
        JSON.stringify(result),
        issue ? 'problems' : null
      )
      failed = issue && !!finished
    } catch {
      if (this.active.get(job.id)?.runId !== run.id) return
      if (!abort.signal.aborted) {
        failed = !!this.repository.finishAnalysisCheck(
          run.id,
          'failed',
          null,
          expiry.aborted ? 'timeout' : 'unavailable'
        )
      }
    } finally {
      if (this.active.get(job.id)?.runId === run.id) this.active.delete(job.id)
    }
    if (failed && job.delivery.notifyOnFailure) {
      try {
        this.notice?.(run.id)
      } catch {
        /* In-app history already contains the failure. */
      }
    }
  }

  private writeJob(taskId: string, input: AnalysisCheckScheduleInput | null) {
    const timezone = input?.timezone ?? defaultTimezone
    const cronExpr = this.expressions.presetToCron({
      type: 'daily',
      time: input?.time ?? defaultTime
    })
    const validation = this.expressions.validate(cronExpr, timezone)
    if (!validation.valid) throw new AnalysisError('CHECK_SCHEDULE')
    const enabled = input?.enabled ?? false
    return this.repository.upsertJob({
      id: analysisCheckJobId(taskId),
      name: 'Task integrity check',
      description: input ? scheduledDescription : null,
      enabled,
      status: enabled ? 'ready' : 'disabled',
      cronExpr,
      timezone,
      agentId: null,
      taskPrompt: '',
      nextRunAt: enabled ? validation.nextRunAt : null,
      scheduleError: null,
      misfirePolicy: 'skip',
      delivery: {
        targets: [],
        suppressSuccessNotification: true,
        notifyOnFailure: input?.notifyOnFailure ?? false
      }
    })
  }
}
