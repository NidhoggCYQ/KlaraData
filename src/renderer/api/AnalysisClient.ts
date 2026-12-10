import type { DeepchatBridge } from '@shared/contracts/bridge'
import {
  AnalysisCheckScheduleInputSchema,
  type AnalysisCheckScheduleInput
} from '@shared/analysisTaskCheck'
import { AnalysisPlanSchema, NaturalAskSchema, type AnalysisPlan } from '@shared/analysis'
import { BusinessGraphChangeSchema, type BusinessGraphChange } from '@shared/analysisBusinessGraph'
import { MetricRunInputSchema, MetricSaveSchema } from '@shared/analysisMetric'
import type { z } from 'zod'
import type { AnalysisArtifactQuery } from '@shared/analysisArtifacts'
import { ReportCreateSchema, type ReportExportKind } from '@shared/analysisReport'
import { JoinInputSchema, SqlConnectionInputSchema } from '@shared/analysisData'
import type { JoinInput, SqlConnectionInput, SqlQueryInput } from '@shared/analysisData'
import { getDeepchatBridge } from './core'
import type { DeepchatRouteInput, DeepchatRouteOutput } from '@shared/contracts/routes'
import type { ANALYSIS_ROUTE_CATALOG } from '@shared/contracts/routes/analysis.routes'
import type {
  DataReference,
  QuoteOrigin,
  TaskPanelState,
  GuideState
} from '@shared/analysisInteraction'
import {
  DataReferenceSchema,
  QuoteOriginSchema,
  TaskPanelStatePatchSchema,
  GuideStatePatchSchema
} from '@shared/analysisInteraction'
import {
  PbiApplicationSchema,
  PbiMeasureDraftSchema,
  PbiTargetSchema,
  PbiQuerySchema,
  type PbiApplication,
  type PbiMeasureDraft,
  type PbiSchema,
  type PbiTarget,
  type PbiQuery
} from '@shared/analysisPowerBi'

type Name = Exclude<
  keyof typeof ANALYSIS_ROUTE_CATALOG,
  'analysis.backup.export' | 'analysis.backup.restore'
>
type ResultData<T extends Name> = Extract<DeepchatRouteOutput<T>, { ok: true }>['data']
export function createAnalysisClient(bridge: DeepchatBridge = getDeepchatBridge()) {
  async function invoke<T extends Name>(
    name: T,
    input: DeepchatRouteInput<T>
  ): Promise<ResultData<T>> {
    const result: DeepchatRouteOutput<T> = await bridge.invoke(name, input)
    if (!result.ok) throw new Error(result.error)
    return result.data as ResultData<T>
  }
  return {
    referenceCatalog: (taskId: string, query = '') =>
      invoke('analysis.references.catalog', { taskId, query }),
    createReference: (taskId: string, reference: DataReference) =>
      invoke('analysis.references.create', {
        taskId,
        reference: DataReferenceSchema.parse(reference)
      }),
    createQuote: (taskId: string, origin: QuoteOrigin, text: string) =>
      invoke('analysis.quotes.create', { taskId, origin: QuoteOriginSchema.parse(origin), text }),
    context: (taskId: string, contextId: string) =>
      invoke('analysis.context.get', { taskId, contextId }),
    panels: (taskId: string) => invoke('analysis.panels.get', { taskId }),
    savePanels: (taskId: string, patch: Partial<TaskPanelState>) =>
      invoke('analysis.panels.save', {
        taskId,
        patch: TaskPanelStatePatchSchema.parse(patch)
      }),
    guide: () => invoke('analysis.guide.get', {}),
    saveGuide: (patch: Partial<GuideState>) =>
      invoke('analysis.guide.save', { patch: GuideStatePatchSchema.parse(patch) }),
    workspaceLookup: (sessionId: string) => invoke('analysis.workspace.lookup', { sessionId }),
    workspaceList: () => invoke('analysis.workspace.list', {}),
    workspaceSession: (sessionId: string) => invoke('analysis.workspace.session', { sessionId }),
    workspaceChat: (taskId: string) => invoke('analysis.workspace.chat', { taskId }),
    workspacePin: (taskId: string, pinned: boolean) =>
      invoke('analysis.workspace.pin', { taskId, pinned }),
    workspaceProject: (taskId: string, projectDir: string | null) =>
      invoke('analysis.workspace.project', { taskId, projectDir }),
    workspaceOperations: (taskId: string) => invoke('analysis.workspace.operations', { taskId }),
    onChanged: (listener: (payload: { taskId: string }) => void) =>
      bridge.on('analysis.task.changed', listener),
    pbiAuth: () => invoke('analysis.pbi.auth', {}),
    pbiConfigure: (application: PbiApplication) =>
      invoke('analysis.pbi.configure', { application: PbiApplicationSchema.parse(application) }),
    pbiLogout: () => invoke('analysis.pbi.logout', {}),
    pbiLogin: (taskId: string, requestId: string) =>
      invoke('analysis.pbi.login', { taskId, requestId }),
    pbiDiscover: (taskId: string, requestId: string, port?: number) =>
      invoke('analysis.pbi.discover', { taskId, requestId, ...(port ? { port } : {}) }),
    pbiWorkspaces: (taskId: string, requestId: string, accountId: string) =>
      invoke('analysis.pbi.workspaces', { taskId, requestId, accountId }),
    pbiModels: (taskId: string, requestId: string, accountId: string, workspaceId: string | null) =>
      invoke('analysis.pbi.models', { taskId, requestId, accountId, workspaceId }),
    pbiBinding: (taskId: string) => invoke('analysis.pbi.binding', { taskId }),
    pbiBind: (taskId: string, target: PbiTarget) =>
      invoke('analysis.pbi.bind', { taskId, target: PbiTargetSchema.parse(target) }),
    pbiSchema: (taskId: string, requestId: string, bindingId: string) =>
      invoke('analysis.pbi.schema', { taskId, requestId, bindingId }),
    pbiPreview: (
      taskId: string,
      requestId: string,
      bindingId: string,
      table: string,
      transport: 'rest' | 'xmla'
    ) => invoke('analysis.pbi.preview', { taskId, requestId, bindingId, table, transport }),
    pbiQuery: (taskId: string, input: PbiQuery) =>
      invoke('analysis.pbi.query', { taskId, ...PbiQuerySchema.parse(input) }),
    pbiStatus: (taskId: string) => invoke('analysis.pbi.status', { taskId }),
    pbiCancel: (taskId: string, requestId: string) =>
      invoke('analysis.pbi.cancel', { taskId, requestId }),
    pbiMeasureState: (taskId: string) => invoke('analysis.pbi.measures.state', { taskId }),
    pbiMeasurePolicy: (taskId: string, enabled: boolean) =>
      invoke('analysis.pbi.measures.policy', { taskId, enabled }),
    pbiMeasurePropose: (
      taskId: string,
      bindingId: string,
      schema: PbiSchema,
      draft: PbiMeasureDraft
    ) =>
      invoke('analysis.pbi.measures.propose', {
        taskId,
        bindingId,
        schema,
        draft: PbiMeasureDraftSchema.parse(draft)
      }),
    pbiMeasureApprove: (
      taskId: string,
      proposalId: string,
      diffSha256: string,
      reviewerNote = ''
    ) => invoke('analysis.pbi.measures.approve', { taskId, proposalId, diffSha256, reviewerNote }),
    pbiMeasureReject: (taskId: string, proposalId: string, reviewerNote = '') =>
      invoke('analysis.pbi.measures.reject', { taskId, proposalId, reviewerNote }),
    pbiMeasureApply: (
      taskId: string,
      requestId: string,
      proposalId: string,
      approvalToken: string,
      schema: PbiSchema
    ) =>
      invoke('analysis.pbi.measures.apply', {
        taskId,
        requestId,
        proposalId,
        approvalToken,
        schema
      }),
    pbiMeasureRollback: (
      taskId: string,
      requestId: string,
      proposalId: string,
      reviewerNote = ''
    ) => invoke('analysis.pbi.measures.rollback', { taskId, requestId, proposalId, reviewerNote }),
    join: (taskId: string, input: JoinInput) =>
      invoke('analysis.datasets.join', { taskId, input: JoinInputSchema.parse(input) }),
    sqlList: (taskId: string) => invoke('analysis.sql.list', { taskId }),
    sqlSave: (taskId: string, config: SqlConnectionInput) =>
      invoke('analysis.sql.save', { taskId, config: SqlConnectionInputSchema.parse(config) }),
    sqlRemove: (taskId: string, connectionId: string) =>
      invoke('analysis.sql.remove', { taskId, connectionId }),
    sqlTest: (taskId: string, requestId: string, config: SqlConnectionInput) =>
      invoke('analysis.sql.test', {
        taskId,
        requestId,
        config: SqlConnectionInputSchema.parse(config)
      }),
    sqlSchema: (taskId: string, requestId: string, connectionId: string) =>
      invoke('analysis.sql.schema', { taskId, requestId, connectionId }),
    sqlPreview: (taskId: string, requestId: string, connectionId: string, table: string) =>
      invoke('analysis.sql.preview', { taskId, requestId, connectionId, table }),
    sqlQuery: (taskId: string, input: SqlQueryInput) =>
      invoke('analysis.sql.query', { taskId, ...input }),
    sqlCancel: (taskId: string, requestId: string) =>
      invoke('analysis.sql.cancel', { taskId, requestId }),
    sqlStatus: (taskId: string) => invoke('analysis.sql.status', { taskId }),
    exportProjectBackup: () => bridge.invoke('analysis.backup.export', {}),
    restoreProjectBackup: () => bridge.invoke('analysis.backup.restore', {}),
    taskCheckStatus: (taskId: string) => invoke('analysis.checks.status', { taskId }),
    taskCheckStats: () => invoke('analysis.checks.stats', {}),
    saveTaskCheck: (taskId: string, schedule: AnalysisCheckScheduleInput) =>
      invoke('analysis.checks.save', {
        taskId,
        schedule: AnalysisCheckScheduleInputSchema.parse(schedule)
      }),
    toggleTaskCheck: (taskId: string, enabled: boolean) =>
      invoke('analysis.checks.toggle', { taskId, enabled }),
    removeTaskCheck: (taskId: string) => invoke('analysis.checks.remove', { taskId }),
    runTaskCheck: (taskId: string) => invoke('analysis.checks.run', { taskId }),
    cancelTaskCheck: (taskId: string, runId: string) =>
      invoke('analysis.checks.cancel', { taskId, runId }),
    pickMaterials: (taskId: string) => invoke('analysis.materials.pick', { taskId }),
    previewMaterial: (taskId: string, id: string) =>
      invoke('analysis.materials.preview', { taskId, id }),
    saveMaterial: (taskId: string, id: string) => invoke('analysis.materials.save', { taskId, id }),
    removeMaterial: (taskId: string, id: string) =>
      invoke('analysis.materials.remove', { taskId, id }),
    searchMaterials: (taskId: string, query: string, limit?: number) =>
      invoke('analysis.materials.search', { taskId, query, ...(limit == null ? {} : { limit }) }),
    fileJobs: (taskId: string) => invoke('analysis.fileJobs.list', { taskId }),
    fileJobLog: (taskId: string, jobId: string, from = 0) =>
      invoke('analysis.fileJobs.log', { taskId, jobId, from }),
    cancelFileJob: (taskId: string, jobId: string) =>
      invoke('analysis.fileJobs.cancel', { taskId, jobId }),
    artifacts: (input: AnalysisArtifactQuery) => invoke('analysis.artifacts.list', input),
    reports: (taskId: string) => invoke('analysis.reports.list', { taskId }),
    reportContents: (taskId: string, reportId: string) =>
      invoke('analysis.reports.contents', { taskId, reportId }),
    createReport: (
      taskId: string,
      input: Omit<DeepchatRouteInput<'analysis.reports.create'>, 'taskId'>
    ) => invoke('analysis.reports.create', { ...ReportCreateSchema.parse(input), taskId }),
    retryReport: (taskId: string, reportId: string) =>
      invoke('analysis.reports.retry', { taskId, reportId }),
    cancelReport: (taskId: string, reportId: string) =>
      invoke('analysis.reports.cancel', { taskId, reportId }),
    saveReport: (taskId: string, reportId: string, kind: ReportExportKind) =>
      invoke('analysis.reports.save', { taskId, reportId, kind }),
    openReport: (taskId: string, reportId: string) =>
      invoke('analysis.reports.open', { taskId, reportId }),
    revealReport: (taskId: string, reportId: string) =>
      invoke('analysis.reports.reveal', { taskId, reportId }),
    models: () => invoke('analysis.models', {}),
    dataTargets: (taskId: string) => invoke('analysis.data.targets', { taskId }),
    ask: (taskId: string, input: Omit<DeepchatRouteInput<'analysis.ask'>, 'taskId'>) =>
      invoke('analysis.ask', { ...NaturalAskSchema.parse(input), taskId }),
    cancel: (taskId: string, requestId: string) => invoke('analysis.cancel', { taskId, requestId }),
    status: (taskId: string) => invoke('analysis.status', { taskId }),
    publishTurn: (taskId: string, turnId: string, candidateHash: string) =>
      invoke('analysis.turns.publish', { taskId, turnId, candidateHash }),
    list: () => invoke('analysis.tasks.list', {}),
    create: (title: string) => invoke('analysis.tasks.create', { title }),
    get: (taskId: string) => invoke('analysis.tasks.get', { taskId }),
    rename: (taskId: string, title: string) => invoke('analysis.tasks.rename', { taskId, title }),
    deleteTask: (taskId: string) => invoke('analysis.tasks.delete', { taskId }),
    pick: (taskId: string, sourceId?: string) =>
      invoke('analysis.sources.pick', { taskId, sourceId }),
    remove: (taskId: string, sourceId: string) =>
      invoke('analysis.sources.remove', { taskId, sourceId }),
    refresh: (taskId: string, sourceId: string) =>
      invoke('analysis.sources.refresh', { taskId, sourceId }),
    preview: (input: DeepchatRouteInput<'analysis.sources.preview'>) =>
      invoke('analysis.sources.preview', input),
    saveBusinessGraph: (taskId: string, graph: BusinessGraphChange) =>
      invoke('analysis.graph.save', { taskId, graph: BusinessGraphChangeSchema.parse(graph) }),
    exportBusinessGraph: (taskId: string, image: string) =>
      invoke('analysis.graph.png', { taskId, payload: { image } }),
    saveMetric: (taskId: string, input: z.input<typeof MetricSaveSchema>) =>
      invoke('analysis.metrics.save', { taskId, metric: MetricSaveSchema.parse(input) }),
    runMetric: (taskId: string, input: z.input<typeof MetricRunInputSchema>) =>
      invoke('analysis.metrics.run', { taskId, metric: MetricRunInputSchema.parse(input) }),
    run: (taskId: string, plan: AnalysisPlan) =>
      invoke('analysis.calculate', { taskId, plan: AnalysisPlanSchema.parse(plan) }),
    publish: (taskId: string, runId: string, candidateHash: string) =>
      invoke('analysis.answers.publish', { taskId, runId, candidateHash })
  }
}
