import { createHash, randomUUID } from 'node:crypto'
import logger from '@shared/logger'
import { mkdir, writeFile, rename, unlink } from 'node:fs/promises'
import path from 'node:path'
import type { JoinInput, SourceOrigin } from '@shared/analysisData'
import { SourceOriginSchema } from '@shared/analysisData'
import { assertRunIntegrity, candidateHash, naturalTurnHash, verifiedTurnRuns } from './integrity'
export { candidateHash, naturalTurnHash } from './integrity'
import { assertFileFingerprint } from './sourceVersion'
import { assertAnalysisSource } from './executionSources'
import type { NaturalAnalyzer } from './naturalAnalyzer'
import { validateNaturalViews } from './naturalAnalyzer'
import type { NaturalAsk } from '@shared/analysis'
import {
  NaturalAskSchema,
  NaturalTurnSchema,
  NaturalQuerySchema,
  NaturalReadyPlanSchema,
  type AnalysisModel,
  type NaturalViewSchema
} from '@shared/analysis'
import type { z } from 'zod'
import { MetricSaveSchema, type MetricRunInput } from '@shared/analysisMetric'
import { ANALYSIS_MATERIAL_LIMIT } from '@shared/analysisMaterial'
import type { AnalysisMaterialStore } from './materialStore'
import type { BusinessGraphChange } from '@shared/analysisBusinessGraph'
import { appendBusinessGraph } from './businessGraph'
import type { FrameDraft, FrameDecision } from '@shared/analysisFramework'
import { buildAnalysisFrame, validateFramePlan } from './framework'
import { buildNaturalDerived } from './naturalFacts'
import type { DatabaseConnectionProvider } from '@/data/databaseConnection'
import type { AnalysisTask, AnalysisSource, AnalysisPlan } from '@shared/analysis'
import { AnalysisTasksTable } from './data/analysisTasks'
import { AnalysisToolOperationsTable } from './data/analysisWorkspace'
import { AnalysisError } from './errors'
import {
  inspectWorkbook,
  previewSource,
  calculateSource,
  calculateMetricSource,
  buildJoinedSource
} from './workerClient'

export class AnalysisService {
  private readonly busy = new Set<string>()
  private workspace?: {
    metadata(taskId: string): { title: string; projectDir: string | null; isPinned: boolean } | null
    rename(taskId: string, title: string): Promise<unknown>
    configure(
      taskId: string,
      input: { projectDir?: string | null; isPinned?: boolean }
    ): Promise<unknown>
  }
  private changed?: (taskId: string) => void
  setWorkspace(
    workspace: NonNullable<AnalysisService['workspace']>,
    changed?: (taskId: string) => void
  ) {
    this.workspace = workspace
    this.changed = changed
  }
  private notifyChanged(taskId: string) {
    try {
      this.changed?.(taskId)
    } catch {
      logger.warn('[Analysis] Task update notification failed', { taskId })
    }
  }
  constructor(
    private readonly connection: DatabaseConnectionProvider,
    private readonly natural?: NaturalAnalyzer,
    private readonly datasetRoot?: string
  ) {}
  private get table() {
    return new AnalysisTasksTable(this.connection.getDatabase())
  }
  private get operations() {
    return new AnalysisToolOperationsTable(this.connection.getDatabase())
  }
  list() {
    return this.table.list().map((task) => ({ ...task, ...this.workspace?.metadata(task.id) }))
  }
  get(taskId: string) {
    const task = this.table.get(taskId)
    return { ...task, ...this.workspace?.metadata(taskId) }
  }
  create(title: string): AnalysisTask {
    const now = new Date().toISOString()
    const task = this.table.save({
      version: 1,
      id: randomUUID(),
      title,
      createdAt: now,
      updatedAt: now,
      sources: [],
      runs: [],
      turns: []
    })
    this.notifyChanged(task.id)
    return task
  }
  private async mutate(
    taskId: string,
    operation: (task: AnalysisTask) => Promise<void | false>,
    signal?: AbortSignal,
    jobId?: string
  ): Promise<AnalysisTask> {
    if (this.busy.has(taskId)) throw new AnalysisError('BUSY')
    this.busy.add(taskId)
    try {
      signal?.throwIfAborted()
      const task = this.get(taskId)
      const result = await operation(task)
      signal?.throwIfAborted()
      if (result === false) return task
      task.updatedAt = new Date().toISOString()
      const saved = jobId
        ? this.connection.getDatabase().transaction(() => {
            if (!this.operations.finish(jobId, 'succeeded', null, null).changes)
              throw new AnalysisError('ANALYSIS_TOOL_INTERRUPTED')
            return this.table.save(task)
          })()
        : this.table.save(task)
      this.notifyChanged(taskId)
      return saved
    } finally {
      this.busy.delete(taskId)
    }
  }
  private source(task: AnalysisTask, sourceId: string): AnalysisSource {
    const source = task.sources.find((source) => source.id === sourceId)
    if (!source) throw new AnalysisError('NOT_FOUND')
    return source
  }
  rename(taskId: string, title: string) {
    return this.mutate(taskId, async (task) => {
      await this.workspace?.rename(taskId, title)
      task.title = title
    })
  }
  deleteTask(taskId: string): boolean {
    if (this.busy.has(taskId) || this.natural?.status(taskId) != null) {
      throw new AnalysisError('BUSY')
    }
    this.busy.add(taskId)
    try {
      this.table.assertExists(taskId)
      const deleted = this.table.delete(taskId)
      if (!deleted) throw new AnalysisError('NOT_FOUND')
      this.notifyChanged(taskId)
      return true
    } finally {
      this.busy.delete(taskId)
    }
  }
  configureTask(taskId: string, input: { projectDir?: string | null; isPinned?: boolean }) {
    return this.mutate(taskId, async (task) => {
      await this.workspace?.configure(taskId, input)
      Object.assign(task, input)
    })
  }
  addSources(taskId: string, paths: string[]) {
    return this.mutate(taskId, async (task) => {
      // Validate all selections first; a failed selection never leaves a half-added set.
      const sources: AnalysisSource[] = []
      for (const filePath of paths) {
        const loaded = { source: await inspectWorkbook(filePath) }
        if (
          !task.sources.some((source) => source.path.toLowerCase() === filePath.toLowerCase()) &&
          !sources.some((source) => source.path.toLowerCase() === filePath.toLowerCase())
        )
          sources.push(loaded.source)
      }
      task.sources.push(...sources)
    })
  }
  getMaterial(taskId: string, id: string) {
    const material = this.get(taskId).materials?.find((item) => item.id === id)
    if (!material) throw new AnalysisError('NOT_FOUND')
    return material
  }
  async addMaterials(taskId: string, store: AnalysisMaterialStore, files: string[]) {
    if (files.length > ANALYSIS_MATERIAL_LIMIT) throw new AnalysisError('MATERIAL_LIMIT')
    const staged: string[] = []
    try {
      return await this.mutate(taskId, async (task) => {
        const materials = [...(task.materials ?? [])]
        for (const file of files) {
          const entry = await store.prepare(file)
          if (
            materials.some(
              (item) => item.kind === entry.material.kind && item.sha256 === entry.material.sha256
            )
          )
            continue
          if (materials.length >= ANALYSIS_MATERIAL_LIMIT) throw new AnalysisError('MATERIAL_LIMIT')
          await store.store(taskId, entry)
          staged.push(entry.material.id)
          materials.push(entry.material)
        }
        if (!staged.length) return false
        task.materials = materials
        return undefined
      })
    } catch (error) {
      await Promise.all(
        staged.map((id) =>
          store.discard(taskId, id).catch(() => {
            logger.warn('[Analysis] Could not remove unregistered material', { taskId, id })
          })
        )
      )
      throw error
    }
  }
  async removeMaterial(taskId: string, store: AnalysisMaterialStore, id: string) {
    const updated = await this.mutate(taskId, async (task) => {
      if (!task.materials?.some((item) => item.id === id)) throw new AnalysisError('NOT_FOUND')
      task.materials = task.materials.filter((item) => item.id !== id)
    })
    await store.discard(taskId, id).catch(() => {
      logger.warn('[Analysis] Could not remove detached material', { taskId, id })
    })
    return updated
  }
  remove(taskId: string, sourceId: string) {
    return this.mutate(taskId, async (task) => {
      this.source(task, sourceId)
      task.sources = task.sources.filter((source) => source.id !== sourceId)
    })
  }
  refresh(taskId: string, sourceId: string, replacementPath?: string) {
    return this.mutate(taskId, async (task) => {
      const source = this.source(task, sourceId)
      if (source.origin) throw new AnalysisError('DATA_SNAPSHOT_IMMUTABLE')
      const file = replacementPath ?? source.path
      if (
        task.sources.some(
          (current) => current.id !== sourceId && current.path.toLowerCase() === file.toLowerCase()
        )
      )
        throw new AnalysisError('SOURCE_ALREADY_BOUND')
      const sourceIdToKeep =
        file.toLowerCase() === source.path.toLowerCase() ? source.id : undefined
      const loaded = await inspectWorkbook(file, sourceIdToKeep)
      const replacement = sourceIdToKeep ? { ...loaded, boundAt: source.boundAt } : loaded
      task.sources = task.sources.map((current) =>
        current.id === sourceId ? replacement : current
      )
    })
  }
  async preview(input: {
    taskId: string
    sourceId: string
    sheet: string
    headerRow: number
    page: number
  }) {
    const source = this.source(this.get(input.taskId), input.sourceId)
    return previewSource(source, input.sheet, input.headerRow, input.page)
  }
  run(taskId: string, plan: AnalysisPlan, signal?: AbortSignal) {
    return this.mutate(
      taskId,
      async (task) => {
        const source = this.source(task, plan.sourceId)
        await assertAnalysisSource(task, source)
        const run = await calculateSource(source, plan, signal)
        await assertAnalysisSource(task, source)
        run.answer.candidateHash = candidateHash(run)
        task.runs.push(run)
      },
      signal
    )
  }
  saveBusinessGraph(taskId: string, change: BusinessGraphChange) {
    return this.mutate(taskId, async (task) => {
      return appendBusinessGraph(task, change) ? undefined : false
    })
  }
  saveMetric(taskId: string, metric: z.output<typeof MetricSaveSchema>) {
    return this.mutate(taskId, async (task) => {
      const { metricId, baseVersion, definition } = MetricSaveSchema.parse(metric)
      const entries = task.metrics ?? (task.metrics = [])
      const entry = entries.find((item) => item.id === metricId)
      if (metricId && (!entry || entry.versions.at(-1)?.version !== baseVersion))
        throw new AnalysisError('WORKSPACE_CONFLICT')
      if (entry ? entry.versions.length >= 50 : entries.length >= 100)
        throw new AnalysisError('METRIC_LIMIT')
      const revision = {
        version: (baseVersion ?? 0) + 1,
        createdAt: new Date().toISOString(),
        definition
      }
      if (entry) entry.versions.push(revision)
      else entries.push({ id: randomUUID(), versions: [revision] })
    })
  }
  runMetric(taskId: string, input: MetricRunInput) {
    return this.mutate(taskId, async (task) => {
      const revision = task.metrics
        ?.find((metric) => metric.id === input.metricId)
        ?.versions.find((item) => item.version === input.version)
      if (!revision) throw new AnalysisError('NOT_FOUND')
      const source = this.source(task, input.current.sourceId)
      const baseline = input.baseline && this.source(task, input.baseline.sourceId)
      const sources = baseline && baseline !== source ? [source, baseline] : [source]
      for (const bound of sources) await assertAnalysisSource(task, bound)
      const run = await calculateMetricSource(input, revision, source, baseline)
      for (const bound of sources) await assertAnalysisSource(task, bound)
      run.answer.candidateHash = candidateHash(run)
      task.runs.push(run)
    })
  }
  publish(taskId: string, runId: string, expectedHash: string) {
    return this.mutate(taskId, async (task) => {
      const run = task.runs.find((run) => run.id === runId)
      if (!run || expectedHash !== run.answer.candidateHash)
        throw new AnalysisError('INVALID_DRAFT')
      assertRunIntegrity(run)
      await assertAnalysisSource(task, run.source)
      if (run.metric) {
        if (
          run.metric.current.status !== 'ok' ||
          (run.metric.comparison && run.metric.comparison.status !== 'ok')
        )
          throw new AnalysisError('METRIC_NOT_COMPARABLE')
        if (run.metric.baselineSource && run.metric.baselineSource.id !== run.source.id)
          await assertAnalysisSource(task, run.metric.baselineSource)
      }
      if (run.answer.status === 'published') return false
      run.answer = {
        ...run.answer,
        status: 'published',
        publishedAt: run.answer.publishedAt ?? new Date().toISOString()
      }
      return
    })
  }
  private get naturalAnalyzer(): NaturalAnalyzer {
    if (!this.natural) throw new AnalysisError('MODEL_NOT_CONFIGURED')
    return this.natural
  }
  models() {
    return this.naturalAnalyzer.models()
  }
  dataTargets(taskId: string) {
    this.get(taskId)
    return this.naturalAnalyzer.dataTargets(taskId)
  }
  private async withSnapshots<T>(action: (staged: string[]) => Promise<T>): Promise<T> {
    const staged: string[] = []
    try {
      return await action(staged)
    } catch (error) {
      // Only paths allocated by this operation are rolled back, never existing datasets.
      for (const file of staged) {
        const relative = path.relative(path.resolve(this.datasetRoot!), path.resolve(file))
        if (relative.startsWith('..') || path.isAbsolute(relative))
          throw new AnalysisError('STORAGE_ERROR')
        try {
          await unlink(file)
        } catch (failure) {
          if ((failure as NodeJS.ErrnoException).code !== 'ENOENT')
            throw new AnalysisError('STORAGE_ERROR')
        }
      }
      throw error
    }
  }
  private async storeSnapshot(
    task: AnalysisTask,
    bytes: Buffer,
    origin: SourceOrigin,
    staged: string[],
    signal?: AbortSignal
  ) {
    signal?.throwIfAborted()
    if (!this.datasetRoot) throw new AnalysisError('STORAGE_ERROR')
    if (bytes.length > 20 * 1024 * 1024) throw new AnalysisError('SQL_LIMIT')
    const validated = SourceOriginSchema.parse(origin)
    const directory = path.join(this.datasetRoot, task.id)
    await mkdir(directory, { recursive: true })
    const id = randomUUID()
    const file = path.join(directory, id + '.xlsx')
    await writeFile(file + '.tmp', bytes, { flag: 'wx' })
    staged.push(file + '.tmp')
    await rename(file + '.tmp', file)
    staged.push(file)
    const source = await inspectWorkbook(file, id, signal)
    signal?.throwIfAborted()
    source.name = validated.title + '.xlsx'
    source.origin = validated
    task.sources.push(source)
    return source
  }
  addSnapshot(taskId: string, bytes: Buffer, origin: SourceOrigin, signal?: AbortSignal) {
    return this.withSnapshots((staged) =>
      this.mutate(
        taskId,
        async (task) => {
          await this.storeSnapshot(task, bytes, origin, staged, signal)
        },
        signal
      )
    )
  }
  addSnapshots(
    taskId: string,
    payloads: Array<{ bytes: Buffer; origin: SourceOrigin }>,
    validate: () => Promise<void>,
    signal?: AbortSignal
  ) {
    return this.withSnapshots((staged) =>
      this.mutate(
        taskId,
        async (task) => {
          if (!payloads.length || payloads.length > 100) throw new AnalysisError('FILE_LIMIT')
          // All result tables commit together. An incomplete delivery never leaves a partial set.
          for (const payload of payloads)
            await this.storeSnapshot(task, payload.bytes, payload.origin, staged, signal)
          await validate()
          signal?.throwIfAborted()
        },
        signal
      )
    )
  }
  join(taskId: string, input: JoinInput, signal?: AbortSignal) {
    return this.withSnapshots((staged) =>
      this.mutate(
        taskId,
        async (task) => {
          const left = this.source(task, input.left.sourceId)
          const right = this.source(task, input.right.sourceId)
          const result = await buildJoinedSource(left, right, input, signal)
          await assertFileFingerprint(left)
          await assertFileFingerprint(right)
          await this.storeSnapshot(
            task,
            Buffer.from(result.base64, 'base64'),
            result.origin,
            staged,
            signal
          )
        },
        signal
      )
    )
  }
  status(taskId: string) {
    this.table.assertExists(taskId)
    return this.naturalAnalyzer.status(taskId)
  }
  cancel(taskId: string, requestId: string, owner: number) {
    this.table.assertExists(taskId)
    if (!this.naturalAnalyzer.cancel(taskId, requestId, owner)) return false
    this.operations.finishFailure(requestId, 'ANALYSIS_CANCELLED')
    this.notifyChanged(taskId)
    return true
  }
  cancelOwner(owner: number) {
    this.natural?.cancelOwner(owner)
  }
  async ask(taskId: string, input: NaturalAsk, owner: number) {
    this.table.assertExists(taskId)
    const analyzer = this.naturalAnalyzer
    const jobId = input.requestId
    const digest = createHash('sha256')
      .update(JSON.stringify(NaturalAskSchema.parse(input)))
      .digest('hex')
    const operations = this.operations
    const previous = operations.get(jobId)
    if (previous) {
      if (
        previous.taskId !== taskId ||
        previous.tool !== 'natural_analysis' ||
        previous.digest !== digest
      )
        throw new AnalysisError('ANALYSIS_TOOL_REPLAY')
      if (previous.state === 'succeeded') return this.get(taskId)
      if (previous.state === 'running') throw new AnalysisError('BUSY')
      throw new AnalysisError(
        previous.state === 'cancelled' ? 'ANALYSIS_CANCELLED' : 'ANALYSIS_TOOL_INTERRUPTED'
      )
    }
    if (this.busy.has(taskId)) throw new AnalysisError('BUSY')
    operations.begin({ id: jobId, taskId, sessionId: '', tool: 'natural_analysis', digest })
    this.notifyChanged(taskId)
    try {
      return await this.withSnapshots((staged) =>
        this.mutate(
          taskId,
          async (task) => {
            const result = await analyzer.analyze(task, input, owner, {
              snapshot: ({ bytes, origin }, signal) =>
                this.storeSnapshot(task, bytes, origin, staged, signal),
              join: async (join, signal) => {
                const left = this.source(task, join.left.sourceId)
                const right = this.source(task, join.right.sourceId)
                const built = await buildJoinedSource(left, right, join, signal)
                await assertFileFingerprint(left)
                await assertFileFingerprint(right)
                return this.storeSnapshot(
                  task,
                  Buffer.from(built.base64, 'base64'),
                  built.origin,
                  staged,
                  signal
                )
              }
            })
            for (const run of result.runs) run.answer.candidateHash = candidateHash(run)
            task.runs.push(...result.runs)
            result.turn.answer.candidateHash = naturalTurnHash(result.turn, task)
            task.turns.push(result.turn)
          },
          undefined,
          jobId
        )
      )
    } catch (error) {
      if (operations.get(jobId)?.state === 'cancelled')
        throw new AnalysisError('ANALYSIS_CANCELLED')
      operations.finishFailure(jobId, error instanceof AnalysisError ? error.code : 'STORAGE_ERROR')
      this.notifyChanged(taskId)
      throw error
    }
  }
  publishTurn(taskId: string, turnId: string, expectedHash: string) {
    return this.mutate(taskId, async (task) => {
      const turn = task.turns.find((turn) => turn.id === turnId)
      if (!turn || turn.state !== 'answered' || !turn.review.confirmed)
        throw new AnalysisError('INVALID_DRAFT')
      const runs = verifiedTurnRuns(turn, task, expectedHash)
      for (const run of runs) await assertAnalysisSource(task, run.source)
      if (turn.answer.status === 'published') return false
      const publishedAt = turn.answer.publishedAt ?? new Date().toISOString()
      turn.answer = { ...turn.answer, status: 'published', publishedAt }
      for (const run of runs)
        run.answer = {
          ...run.answer,
          status: 'published',
          publishedAt: run.answer.publishedAt ?? publishedAt
        }
      return
    })
  }

  captureSnapshot(
    taskId: string,
    fetch: () => Promise<{ bytes: Buffer; origin: SourceOrigin }>,
    seal: () => void,
    signal: AbortSignal
  ) {
    return this.withSnapshots((staged) =>
      this.mutate(
        taskId,
        async (task) => {
          const payload = await fetch()
          await this.storeSnapshot(task, payload.bytes, payload.origin, staged, signal)
          seal()
        },
        signal
      )
    )
  }

  submitToolAnswer(
    taskId: string,
    input: {
      question: string
      runs: Array<{ key: string; runId: string }>
      views: Array<z.infer<typeof NaturalViewSchema>>
      frame?: FrameDraft
      decisions?: FrameDecision[]
    },
    model: AnalysisModel,
    signal?: AbortSignal
  ) {
    return this.mutate(
      taskId,
      async (task) => {
        const runs = new Map(
          input.runs.map((ref) => {
            const run = task.runs.find((r) => r.id === ref.runId)
            if (!run || run.plan.rowScope) throw new AnalysisError('INVALID_DRAFT')
            assertRunIntegrity(run)
            return [ref.key, run] as const
          })
        )
        if (
          runs.size !== input.runs.length ||
          new Set(input.runs.map((r) => r.runId)).size !== input.runs.length
        )
          throw new AnalysisError('INVALID_DRAFT')
        for (const run of runs.values()) await assertAnalysisSource(task, run.source)
        const plan = NaturalReadyPlanSchema.parse({
          status: 'ready',
          queries: [...runs].map(([key, run]) => {
            const {
              question: _question,
              unit: _unit,
              period: _period,
              rowScope: _scope,
              ...query
            } = run.plan
            return NaturalQuerySchema.parse({ ...query, key })
          }),
          views: input.views,
          ...(input.frame ? { frame: input.frame } : {})
        })
        validateNaturalViews(plan)
        validateFramePlan(plan)
        const turn = NaturalTurnSchema.parse({
          id: randomUUID(),
          createdAt: new Date().toISOString(),
          question: input.question,
          model,
          state: 'answered',
          message: '',
          plan,
          queryRuns: input.runs,
          derived: buildNaturalDerived(plan, runs),
          framework: buildAnalysisFrame(input.question, plan, runs, input.decisions),
          review: { version: 'natural/1', modelCalls: 0, confirmed: false },
          answer: { status: 'draft', candidateHash: '', publishedAt: null }
        })
        turn.answer.candidateHash = naturalTurnHash(turn, task)
        task.turns.push(turn)
      },
      signal
    )
  }

  async confirmToolAnswer(
    taskId: string,
    turnId: string,
    expectedHash: string,
    signal?: AbortSignal
  ) {
    return this.mutate(
      taskId,
      async (task) => {
        const turn = task.turns.find((t) => t.id === turnId)
        if (!turn || turn.state !== 'answered') throw new AnalysisError('INVALID_DRAFT')
        if (turn.answer.status === 'published') {
          // Confirming a tool draft changes its hash because review.confirmed becomes true.
          const reviewedDraft = { ...turn, review: { ...turn.review, confirmed: false } }
          if (
            expectedHash !== turn.answer.candidateHash &&
            expectedHash !== naturalTurnHash(reviewedDraft, task)
          )
            throw new AnalysisError('INVALID_DRAFT')
          verifiedTurnRuns(turn, task)
          return false
        }
        const runs = verifiedTurnRuns(turn, task, expectedHash)
        for (const run of runs) await assertAnalysisSource(task, run.source)
        turn.review.confirmed = true
        turn.answer.candidateHash = naturalTurnHash(turn, task)
        const publishedAt = turn.answer.publishedAt ?? new Date().toISOString()
        turn.answer = { ...turn.answer, status: 'published', publishedAt }
        for (const run of runs) {
          run.answer = {
            ...run.answer,
            status: 'published',
            publishedAt: run.answer.publishedAt ?? publishedAt
          }
        }
        return
      },
      signal
    )
  }
}
