import { createRouteMap } from '@/routes/routeRegistry'
import {
  analysisFileJobsListRoute,
  analysisFileJobLogRoute,
  analysisFileJobCancelRoute
} from '@shared/contracts/routes/analysis.routes'
import { handle } from './routes'
import type { AnalysisFileExecutionService } from './fileExecutionService'

export function createAnalysisFileExecutionRoutes(service: AnalysisFileExecutionService) {
  return createRouteMap([
    [
      analysisFileJobsListRoute.name,
      handle(analysisFileJobsListRoute.input, ({ taskId }) => service.backgroundJobs(taskId))
    ],
    [
      analysisFileJobLogRoute.name,
      handle(analysisFileJobLogRoute.input, ({ taskId, jobId, from }) =>
        service.backgroundLog(taskId, jobId, from)
      )
    ],
    [
      analysisFileJobCancelRoute.name,
      handle(analysisFileJobCancelRoute.input, ({ taskId, jobId }) =>
        service.cancelBackground(taskId, jobId)
      )
    ]
  ])
}
