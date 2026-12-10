import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import type Database from 'better-sqlite3-multiple-ciphers'
import { AnalysisTasksTable } from '@/analysis/data/analysisTasks'
import { AnalysisContextsTable, AnalysisUiTable } from '@/analysis/data/analysisInteraction'
import { AnalysisSessionsTable } from '@/analysis/data/analysisWorkspace'
import { AnalysisService } from '@/analysis/service'

function createSqliteAdapter() {
  const raw = new DatabaseSync(':memory:')
  const db = {
    exec: (sql: string) => raw.exec(sql),
    prepare: (sql: string) => {
      const stmt = raw.prepare(sql)
      return {
        get: (...args: unknown[]) => stmt.get(...(args as never[])),
        all: (...args: unknown[]) => stmt.all(...(args as never[])),
        run: (...args: unknown[]) => stmt.run(...(args as never[]))
      }
    },
    transaction: <T>(fn: () => T) => {
      return () => {
        raw.exec('BEGIN')
        try {
          const result = fn()
          raw.exec('COMMIT')
          return result
        } catch (error) {
          raw.exec('ROLLBACK')
          throw error
        }
      }
    },
    close: () => raw.close()
  }
  return db as unknown as Database.Database
}

function createMemoryService() {
  const db = createSqliteAdapter()
  for (const table of [
    new AnalysisTasksTable(db),
    new AnalysisContextsTable(db),
    new AnalysisUiTable(db),
    new AnalysisSessionsTable(db)
  ]) {
    db.exec(table.getCreateTableSQL())
  }
  const changed: string[] = []
  const service = new AnalysisService({ getDatabase: () => db })
  service.setWorkspace(
    {
      metadata: () => null,
      rename: async () => undefined,
      configure: async () => undefined
    },
    (taskId) => changed.push(taskId)
  )
  return { db, service, changed }
}

describe('AnalysisService.deleteTask', () => {
  it('deletes a task and cleans up linked tables in a transaction', () => {
    const { db, service, changed } = createMemoryService()
    const created = service.create('待删除任务')
    new AnalysisSessionsTable(db).link(created.id, 'sess-1')
    db.prepare('INSERT INTO replica_analysis_ui (id, payload) VALUES (?, ?)').run(
      `panels:${created.id}`,
      '{"version":1}'
    )

    expect(service.list().map((item) => item.id)).toContain(created.id)
    expect(service.deleteTask(created.id)).toBe(true)
    expect(service.list().map((item) => item.id)).not.toContain(created.id)
    expect(
      db.prepare('SELECT 1 FROM replica_analysis_sessions WHERE task_id = ?').get(created.id)
    ).toBeUndefined()
    expect(
      db.prepare('SELECT 1 FROM replica_analysis_ui WHERE id = ?').get(`panels:${created.id}`)
    ).toBeUndefined()
    expect(changed).toContain(created.id)
    db.close()
  })

  it('throws NOT_FOUND when deleting a missing task', () => {
    const { db, service } = createMemoryService()
    expect(() => service.deleteTask('00000000-0000-4000-8000-000000000000')).toThrow('NOT_FOUND')
    db.close()
  })
})
