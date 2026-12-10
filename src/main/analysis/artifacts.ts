import { stat } from 'node:fs/promises'
import type Database from 'better-sqlite3-multiple-ciphers'
import {
  AnalysisArtifactQuerySchema,
  type AnalysisArtifact,
  type AnalysisArtifactPage,
  type AnalysisArtifactQuery
} from '@shared/analysisArtifacts'
import type { ReportRecord } from '@shared/analysisReport'

type SourceRow = {
  id: string
  taskId: string
  taskTitle: string
  filename: string
  title: string | null
  attachedAt: string
  path: string
  bytes: number
  origin: 'mysql' | 'join' | 'powerbi' | 'file_execution' | null
}
type ArtifactFile = {
  item: AnalysisArtifact
  search: string[]
  path?: string
  bytes?: number | null
}
const purposes: Record<AnalysisArtifact['purpose'], string> = {
  workbook: 'Excel CSV input source 原始工作簿 文件来源',
  mysql: 'MySQL SQL snapshot 数据库快照',
  join: 'Join linked snapshot 关联快照 合并结果',
  powerbi: 'Power BI DAX snapshot 模型快照',
  file_execution: 'Code output generated table 代码输出 生成结果表',
  material: 'Task material PDF Markdown text reference 任务资料 附件 参考文件',
  a4: 'A4 PDF report 报告',
  slides: '16:9 slides PDF report 宽屏报告'
}

export async function listAnalysisArtifacts(
  db: Database.Database,
  reports: ReportRecord[],
  reportPath: (record: ReportRecord) => string,
  input: AnalysisArtifactQuery,
  materialPath?: (taskId: string, id: string) => string
): Promise<AnalysisArtifactPage> {
  const { query, purpose, offset } = AnalysisArtifactQuerySchema.parse(input)
  const tasks = new Map(
    (
      db.prepare('SELECT id, title FROM replica_analysis_tasks').all() as Array<{
        id: string
        title: string
      }>
    ).map(({ id, title }) => [id, title])
  )
  const sourceRows = db
    .prepare(`SELECT
    t.id AS taskId, t.title AS taskTitle,
    json_extract(s.value, '$.id') AS id,
    json_extract(s.value, '$.name') AS filename,
    json_extract(s.value, '$.path') AS path,
    json_extract(s.value, '$.bytes') AS bytes,
    json_extract(s.value, '$.boundAt') AS attachedAt,
    json_extract(s.value, '$.origin.title') AS title,
    json_extract(s.value, '$.origin.kind') AS origin
    FROM replica_analysis_tasks AS t, json_each(t.task_json, '$.sources') AS s`)
    .all() as SourceRow[]
  const files: ArtifactFile[] = sourceRows.map((source) => ({
    item: {
      id: source.id,
      taskId: source.taskId,
      taskTitle: source.taskTitle,
      name: source.title || source.filename,
      kind: source.origin ? 'output' : 'source',
      purpose: source.origin ?? 'workbook',
      updatedAt: source.attachedAt,
      status: 'present'
    },
    search: [source.filename],
    path: source.path,
    bytes: source.bytes
  }))
  if (materialPath) {
    const materials = db
      .prepare(`
      SELECT t.id AS taskId, t.title AS taskTitle,
        json_extract(m.value, '$.id') AS id,
        json_extract(m.value, '$.name') AS filename,
        json_extract(m.value, '$.createdAt') AS attachedAt,
        json_extract(m.value, '$.bytes') AS bytes
      FROM replica_analysis_tasks AS t, json_each(t.task_json, '$.materials') AS m
    `)
      .all() as Array<
      Pick<SourceRow, 'id' | 'taskId' | 'taskTitle' | 'filename' | 'attachedAt' | 'bytes'>
    >
    for (const material of materials) {
      files.push({
        item: {
          id: material.id,
          taskId: material.taskId,
          taskTitle: material.taskTitle,
          name: material.filename,
          kind: 'material',
          purpose: 'material',
          status: 'present',
          updatedAt: material.attachedAt
        },
        search: [material.filename],
        path: materialPath(material.taskId, material.id),
        bytes: material.bytes
      })
    }
  }
  for (const report of reports) {
    if (!tasks.has(report.taskId)) continue
    files.push({
      item: {
        id: report.id,
        taskId: report.taskId,
        taskTitle: tasks.get(report.taskId)!,
        name: report.options.title,
        kind: 'report',
        purpose: report.options.format,
        updatedAt: report.updatedAt,
        status: report.status
      },
      search: [report.options.title + '.pdf'],
      path: report.status === 'ready' ? reportPath(report) : undefined,
      bytes: report.attempts.at(-1)?.bytes
    })
  }
  const tokens = query.toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const filtered = files.filter(({ item, search }) => {
    if (purpose && item.purpose !== purpose) return false
    const text = [item.name, item.taskTitle, purposes[item.purpose], ...search]
      .join(' ')
      .toLocaleLowerCase()
    return tokens.every((token) => text.includes(token))
  })
  filtered.sort(
    (a, b) => b.item.updatedAt.localeCompare(a.item.updatedAt) || a.item.id.localeCompare(b.item.id)
  )
  const items = await Promise.all(
    filtered.slice(offset, offset + 50).map(async (file) => {
      const item = file.item
      if (!file.path) return item
      const info = await stat(file.path).catch(() => null)
      if (!info?.isFile()) return { ...item, status: 'missing' as const }
      if (file.bytes != null && info.size !== file.bytes)
        return { ...item, status: 'changed' as const }
      return item
    })
  )
  return {
    items,
    total: filtered.length,
    next: offset + items.length < filtered.length ? offset + items.length : null
  }
}
