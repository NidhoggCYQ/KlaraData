import { BrowserWindow, dialog } from 'electron'
import { createRouteMap, requireRendererCaller } from '@/routes/routeRegistry'
import {
  analysisMaterialPickRoute,
  analysisMaterialPreviewRoute,
  analysisMaterialSaveRoute,
  analysisMaterialRemoveRoute,
  analysisMaterialSearchRoute
} from '@shared/contracts/routes/analysis.routes'
import { AnalysisError } from './errors'
import { handle } from './routes'
import { reportFilename } from './reports/service'
import type { AnalysisService } from './service'
import type { AnalysisMaterialStore } from './materialStore'

export function createAnalysisMaterialRoutes(
  analysis: AnalysisService,
  materials: AnalysisMaterialStore
) {
  return createRouteMap([
    [
      analysisMaterialPickRoute.name,
      handle(analysisMaterialPickRoute.input, async ({ taskId }, context) => {
        const task = analysis.get(taskId)
        const caller = requireRendererCaller(context)
        const window = caller.windowId == null ? null : BrowserWindow.fromId(caller.windowId)
        const options = {
          properties: ['openFile', 'multiSelections'] as const,
          filters: [{ name: 'PDF / TXT / Markdown', extensions: ['pdf', 'txt', 'md'] }]
        }
        const dialogOptions = { ...options, properties: [...options.properties] }
        const result = window
          ? await dialog.showOpenDialog(window, dialogOptions)
          : await dialog.showOpenDialog(dialogOptions)
        return result.canceled || !result.filePaths.length
          ? task
          : analysis.addMaterials(taskId, materials, result.filePaths)
      })
    ],
    [
      analysisMaterialPreviewRoute.name,
      handle(analysisMaterialPreviewRoute.input, ({ taskId, id }) =>
        materials.preview(taskId, analysis.getMaterial(taskId, id))
      )
    ],
    [
      analysisMaterialRemoveRoute.name,
      handle(analysisMaterialRemoveRoute.input, ({ taskId, id }) =>
        analysis.removeMaterial(taskId, materials, id)
      )
    ],
    [
      analysisMaterialSearchRoute.name,
      handle(analysisMaterialSearchRoute.input, ({ taskId, query, limit }) =>
        materials.search(taskId, analysis.get(taskId).materials ?? [], query, limit)
      )
    ],
    [
      analysisMaterialSaveRoute.name,
      handle(analysisMaterialSaveRoute.input, async ({ taskId, id }, context) => {
        const material = analysis.getMaterial(taskId, id)
        const data = await materials.read(taskId, material)
        const caller = requireRendererCaller(context)
        const window = caller.windowId == null ? null : BrowserWindow.fromId(caller.windowId)
        const extension = '.' + material.kind
        const options = {
          defaultPath: reportFilename(material.name.slice(0, -extension.length), extension),
          filters: [{ name: material.kind.toUpperCase(), extensions: [material.kind] }]
        }
        const target = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options)
        if (target.canceled || !target.filePath) return null
        if (!target.filePath.toLowerCase().endsWith(extension))
          throw new AnalysisError('MATERIAL_SAVE')
        await materials.saveCopy(target.filePath, data)
        return target.filePath
      })
    ]
  ])
}
