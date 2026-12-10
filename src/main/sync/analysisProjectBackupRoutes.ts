import { BrowserWindow, dialog } from 'electron'
import {
  createRouteMap,
  requireRendererCaller,
  type DeepchatRouteHandler
} from '@/routes/routeRegistry'
import { AnalysisBackupError, type AnalysisProjectBackup } from './analysisProjectBackup'
import {
  analysisBackupExportRoute,
  analysisBackupRestoreRoute
} from '@shared/contracts/routes/analysis.routes'

export function createAnalysisProjectBackupRoutes(backup: AnalysisProjectBackup) {
  function picker(
    operation: (
      window: BrowserWindow | null
    ) => Promise<Awaited<ReturnType<AnalysisProjectBackup['exportTo']>> | null>
  ): DeepchatRouteHandler {
    return async (_, context) => {
      const caller = requireRendererCaller(context)
      const window = caller.windowId == null ? null : BrowserWindow.fromId(caller.windowId)
      try {
        const saved = await operation(window)
        return saved ? { status: 'done', ...saved } : { status: 'cancelled' }
      } catch (error) {
        return {
          status: 'error',
          code: error instanceof AnalysisBackupError ? error.code : 'storage'
        }
      }
    }
  }

  return createRouteMap([
    [
      analysisBackupExportRoute.name,
      picker(async (window) => {
        const options = {
          defaultPath: 'SemaPath-' + new Date().toISOString().slice(0, 10) + '.semapath.zip',
          filters: [{ name: 'SemaPath ZIP', extensions: ['zip'] }]
        }
        const selected = window
          ? await dialog.showSaveDialog(window, options)
          : await dialog.showSaveDialog(options)
        if (selected.canceled || !selected.filePath) return null
        return backup.exportTo(selected.filePath)
      })
    ],
    [
      analysisBackupRestoreRoute.name,
      picker(async (window) => {
        const file = {
          properties: ['openFile'] as 'openFile'[],
          filters: [{ name: 'SemaPath ZIP', extensions: ['zip'] }]
        }
        const selected = window
          ? await dialog.showOpenDialog(window, file)
          : await dialog.showOpenDialog(file)
        if (selected.canceled || !selected.filePaths[0]) return null

        const folder = {
          properties: ['openDirectory', 'createDirectory'] as (
            | 'openDirectory'
            | 'createDirectory'
          )[]
        }
        const parent = window
          ? await dialog.showOpenDialog(window, folder)
          : await dialog.showOpenDialog(folder)
        if (parent.canceled || !parent.filePaths[0]) return null
        return backup.restoreFrom(selected.filePaths[0], parent.filePaths[0])
      })
    ]
  ])
}
