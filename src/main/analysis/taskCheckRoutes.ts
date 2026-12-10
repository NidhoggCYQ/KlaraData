import { createRouteMap } from '@/routes/routeRegistry'
import {
  analysisCheckStatusRoute,
  analysisCheckStatsRoute,
  analysisCheckSaveRoute,
  analysisCheckToggleRoute,
  analysisCheckRemoveRoute,
  analysisCheckRunRoute,
  analysisCheckCancelRoute
} from '@shared/contracts/routes/analysis.routes'
import type { AnalysisCheckScheduler } from '@/scheduler/analysisChecks'
import type { AnalysisService } from './service'
import { handle } from './routes'

export function createAnalysisCheckRoutes(
  analysis: Pick<AnalysisService, 'get' | 'list'>,
  checks: AnalysisCheckScheduler
) {
  function forTask(taskId: string) {
    analysis.get(taskId)
    return checks
  }
  return createRouteMap([
    [
      analysisCheckStatusRoute.name,
      handle(analysisCheckStatusRoute.input, ({ taskId }) => forTask(taskId).status(taskId))
    ],
    [
      analysisCheckStatsRoute.name,
      handle(analysisCheckStatsRoute.input, () =>
        checks.stats(analysis.list().map((task) => ({ id: task.id, title: task.title })))
      )
    ],
    [
      analysisCheckSaveRoute.name,
      handle(analysisCheckSaveRoute.input, ({ taskId, schedule }) =>
        forTask(taskId).save(taskId, schedule)
      )
    ],
    [
      analysisCheckToggleRoute.name,
      handle(analysisCheckToggleRoute.input, ({ taskId, enabled }) =>
        forTask(taskId).toggle(taskId, enabled)
      )
    ],
    [
      analysisCheckRemoveRoute.name,
      handle(analysisCheckRemoveRoute.input, ({ taskId }) => forTask(taskId).remove(taskId))
    ],
    [
      analysisCheckRunRoute.name,
      handle(analysisCheckRunRoute.input, ({ taskId }) => forTask(taskId).runNow(taskId))
    ],
    [
      analysisCheckCancelRoute.name,
      handle(analysisCheckCancelRoute.input, ({ taskId, runId }) =>
        forTask(taskId).cancel(taskId, runId)
      )
    ]
  ])
}
