import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { expect, it, vi } from 'vitest'
import { AnalysisCheckScheduler } from '@/scheduler/analysisChecks'
import { CronExpressionService } from '@/scheduler/cronExpressionService'
import { SchedulerDatabase } from '@/scheduler/data/database'
import { analysisCheckJobId } from '@/scheduler/jobTarget'
import { CronJobsRepository } from '@/scheduler/repository'

function makeScheduler() {
  const db = new DatabaseSync(':memory:')
  const adapted = Object.assign(db, {
    transaction<T>(callback: () => T) {
      return () => {
        db.exec('BEGIN')
        try {
          const result = callback()
          db.exec('COMMIT')
          return result
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      }
    }
  })
  const database = new SchedulerDatabase({
    getDatabase: () => adapted as never,
    getDatabasePath: () => ':memory:',
    getDatabasePassword: () => undefined
  })
  for (const table of [
    database.cronJobsTable,
    database.cronJobRunsTable,
    database.cronJobDeliveriesTable
  ])
    table.createTable()
  const repository = new CronJobsRepository(database)
  const scheduler = new AnalysisCheckScheduler(
    repository,
    new CronExpressionService(),
    async () => ({ state: 'running' }),
    () => 'running'
  )
  return { db, scheduler, repository }
}

const assessment = {
  version: 1 as const,
  checked: { source: 1, material: 0, report: 0 },
  issueCount: 1,
  issues: [
    { kind: 'source' as const, code: 'changed' as const, id: randomUUID(), name: 'sales.csv' }
  ]
}

it('keeps cancelled checks terminal and only notifies failures when enabled', async () => {
  const { db, scheduler, repository } = makeScheduler()
  const taskId = randomUUID()
  const notice = vi.fn()
  try {
    const initial = await scheduler.save(taskId, {
      time: '09:15',
      timezone: 'Asia/Shanghai',
      enabled: true,
      notifyOnFailure: true
    })
    expect(initial.schedule).toMatchObject({ timezone: 'Asia/Shanghai', time: '09:15' })
    expect(repository.getSchedulerSnapshot().enabledJobCount).toBe(1)

    scheduler.connect(async (_taskId, signal) => {
      await new Promise<void>((resolve) =>
        signal.addEventListener('abort', () => resolve(), { once: true })
      )
      return assessment
    }, notice)
    const running = scheduler.runNow(taskId)
    const active = scheduler.status(taskId).runs[0]
    expect(active.status).toBe('running')
    expect(scheduler.cancel(randomUUID(), active.id)).toBe(false)
    expect(scheduler.cancel(taskId, active.id)).toBe(true)
    expect((await running).runs[0]).toMatchObject({ status: 'cancelled', result: null })
    expect(notice).not.toHaveBeenCalled()

    scheduler.connect(async () => assessment, notice)
    await scheduler.toggle(taskId, false)
    expect(repository.getSchedulerSnapshot().enabledJobCount).toBe(0)
    const failure = (await scheduler.runNow(taskId)).runs.find((run) => run.status === 'failed')!
    expect(failure).toMatchObject({ error: 'problems', result: assessment })
    expect(notice).toHaveBeenCalledExactlyOnceWith(failure.id)

    const removed = await scheduler.remove(taskId)
    expect(removed.schedule).toBeNull()
    expect(removed.runs).toHaveLength(2)
    await scheduler.runNow(taskId)
    expect(notice).toHaveBeenCalledTimes(1)
  } finally {
    scheduler.stop()
    db.close()
  }
})

it('skips an expired time on restart and ignores a claimed scheduled event after pause', async () => {
  const { db, scheduler, repository } = makeScheduler()
  const taskId = randomUUID()
  const id = analysisCheckJobId(taskId)
  const check = vi.fn(async () => assessment)
  scheduler.connect(check)
  try {
    await scheduler.save(taskId, {
      time: '09:15',
      timezone: 'Asia/Shanghai',
      enabled: true,
      notifyOnFailure: false
    })
    repository.updateJobNextRunAt(id, Date.parse('2026-12-01T01:15:00.000Z'))
    scheduler.reconcile(repository.requireJob(id), Date.parse('2026-12-02T00:15:00.000Z'), true)
    expect(scheduler.status(taskId).schedule?.nextRunAt).toBe(
      Date.parse('2026-12-02T01:15:00.000Z')
    )
    const queued = repository.queueRun({ jobId: id, scheduledAt: Date.now(), reason: 'scheduled' })
    await scheduler.toggle(taskId, false)
    await scheduler.execute(repository.requireJob(id), queued)
    expect(scheduler.status(taskId).runs[0]).toMatchObject({ status: 'cancelled', error: 'paused' })
    expect(check).not.toHaveBeenCalled()
  } finally {
    scheduler.stop()
    db.close()
  }
})

it('aggregates scoped task check stats with isolation across tasks and statuses', async () => {
  const { db, scheduler, repository } = makeScheduler()
  const taskA = randomUUID()
  const taskB = randomUUID()
  const orphanTask = randomUUID()
  const healthy = {
    version: 1 as const,
    checked: { source: 1, material: 1, report: 0 },
    issueCount: 0,
    issues: []
  }

  try {
    expect(scheduler.stats([])).toEqual({
      scheduler: 'running',
      summary: {
        taskCount: 0,
        scheduledTaskCount: 0,
        totalRuns: 0,
        completedRuns: 0,
        failedRuns: 0,
        cancelledRuns: 0,
        activeRuns: 0
      },
      tasks: []
    })

    scheduler.connect(async (taskId) => (taskId === taskA ? healthy : assessment))

    await scheduler.save(taskA, {
      time: '09:00',
      timezone: 'Asia/Shanghai',
      enabled: true,
      notifyOnFailure: false
    })
    await scheduler.runNow(taskA)

    await scheduler.save(taskB, {
      time: '10:00',
      timezone: 'Asia/Shanghai',
      enabled: true,
      notifyOnFailure: true
    })
    await scheduler.runNow(taskB)
    await scheduler.toggle(taskB, false)
    const pausedScheduledRun = repository.queueRun({
      jobId: analysisCheckJobId(taskB),
      scheduledAt: Date.now() + 1000,
      reason: 'scheduled'
    })
    await scheduler.execute(repository.requireJob(analysisCheckJobId(taskB)), pausedScheduledRun)

    // Out-of-scope orphan task run must be excluded from scoped summary
    await scheduler.runNow(orphanTask)

    const stats = scheduler.stats([
      { id: taskA, title: 'Task A' },
      { id: taskB, title: 'Task B' }
    ])

    expect(stats.summary).toEqual({
      taskCount: 2,
      scheduledTaskCount: 1,
      totalRuns: 3,
      completedRuns: 1,
      failedRuns: 1,
      cancelledRuns: 1,
      activeRuns: 0
    })

    const itemA = stats.tasks.find((item) => item.taskId === taskA)!
    const itemB = stats.tasks.find((item) => item.taskId === taskB)!
    expect(itemA.counts).toEqual({ total: 1, completed: 1, failed: 0, cancelled: 0, active: 0 })
    expect(itemA.schedule?.enabled).toBe(true)
    expect(itemA.lastRun?.status).toBe('completed')

    expect(itemB.counts).toEqual({ total: 2, completed: 0, failed: 1, cancelled: 1, active: 0 })
    expect(itemB.schedule?.enabled).toBe(false)
    expect(itemB.lastRun).toMatchObject({ status: 'cancelled', error: 'paused' })
    expect(stats.tasks.some((item) => item.taskId === orphanTask)).toBe(false)
  } finally {
    scheduler.stop()
    db.close()
  }
})
