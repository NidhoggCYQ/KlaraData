import { stat } from 'node:fs/promises'
import type { AnalysisCheckIssue, AnalysisCheckResult } from '@shared/analysisTaskCheck'
import type { AnalysisService } from './service'
import type { AnalysisReportService } from './reports/service'
import type { AnalysisMaterialStore } from './materialStore'
import { assertAnalysisSource } from './executionSources'
import { AnalysisError } from './errors'

function issueCode(error: unknown): AnalysisCheckIssue['code'] {
  const code = error instanceof AnalysisError ? error.code : (error as NodeJS.ErrnoException)?.code
  if (code === 'MATERIAL_MISSING' || code === 'REPORT_FILE_MISSING' || code === 'ENOENT')
    return 'missing'
  if (code === 'SOURCE_CHANGED' || code === 'MATERIAL_CHANGED' || code === 'REPORT_FILE_CHANGED')
    return 'changed'
  if (code === 'REPORT_INVALID_SNAPSHOT' || code === 'MATERIAL_FORMAT') return 'invalid'
  return 'unreadable'
}

export async function checkAnalysisTask(
  analysis: Pick<AnalysisService, 'get'>,
  materials: Pick<AnalysisMaterialStore, 'read'>,
  reports: Pick<AnalysisReportService, 'list' | 'verifyIntegrity'>,
  taskId: string,
  signal: AbortSignal
): Promise<AnalysisCheckResult> {
  const task = analysis.get(taskId)
  const result: AnalysisCheckResult = {
    version: 1,
    checked: { source: 0, material: 0, report: 0 },
    issueCount: 0,
    issues: []
  }
  const inspect = async (
    kind: AnalysisCheckIssue['kind'],
    id: string,
    name: string,
    operation: () => Promise<unknown>
  ) => {
    signal.throwIfAborted()
    result.checked[kind]++
    try {
      await operation()
    } catch (error) {
      signal.throwIfAborted()
      result.issueCount++
      if (result.issues.length < 50) result.issues.push({ kind, id, name, code: issueCode(error) })
    }
  }
  for (const source of task.sources)
    await inspect('source', source.id, source.name, async () => {
      await stat(source.path)
      await assertAnalysisSource(task, source, undefined, signal)
    })
  for (const material of task.materials ?? [])
    await inspect('material', material.id, material.name, () =>
      materials.read(taskId, material, signal)
    )
  for (const report of reports.list(taskId))
    if (report.status === 'ready')
      await inspect('report', report.id, report.options.title, () =>
        reports.verifyIntegrity(taskId, report.id, signal)
      )
  signal.throwIfAborted()
  return result
}
