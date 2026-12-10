import { createHash, randomUUID } from 'node:crypto'
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rename,
  rm,
  unlink,
  writeFile
} from 'node:fs/promises'
import path from 'node:path'
import { unzipSync, zip } from 'fflate'
import { z } from 'zod'
import type Database from 'better-sqlite3-multiple-ciphers'
import type { DatabaseConnectionProvider } from '@/data/databaseConnection'
import { MainDatabase } from '@/data/mainDatabase'
import {
  ANALYSIS_MATERIAL_MAX_BYTES,
  ANALYSIS_MATERIAL_TEXT_MAX_BYTES
} from '@shared/analysisMaterial'
import { analysisMaterialEntry } from '@/analysis/materialStore'
import { AnalysisTaskSchema } from '@shared/analysis'
import { ReportRecordSchema } from '@shared/analysisReport'
import type { AnalysisBackupErrorCode } from '@shared/analysisBackup'
import type { FileExecutionRecord } from '@/analysis/data/fileExecutions'

const MiB = 1024 * 1024
const maxEntries = 4000
const maxBytes = 256 * MiB
const manifestName = 'manifest.json'
const stateName = 'analysis-state.json'
const uuid = z.string().uuid()
const sha256 = z.string().regex(/^[a-f0-9]{64}$/)
const key = '[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const datasetPath = new RegExp('(?:^|/)(analysis-datasets/' + key + '/(' + key + ')\\.xlsx)$', 'i')
const reportPath =
  'analysis-reports/' +
  key +
  '/' +
  key +
  '/(?:evidence\\.json|report\\.html|attempt-[1-9][0-9]*\\.pdf)'
const executionPath = 'analysis-executions/' + key + '/(?:inputs|result)\\.json'
const materialPath = 'analysis-materials/' + key + '/' + key + '\\.bin'
const archivePath = new RegExp(
  '^(?:manifest\\.json|analysis-state\\.json|analysis-datasets/' +
    key +
    '/' +
    key +
    '\\.xlsx|' +
    reportPath +
    '|' +
    executionPath +
    '|' +
    materialPath +
    ')$'
)

const selectedTables = [
  'replica_analysis_tasks',
  'new_sessions',
  'deepchat_sessions',
  'deepchat_messages',
  'replica_analysis_sessions',
  'replica_analysis_tool_operations',
  'replica_analysis_contexts',
  'replica_analysis_ui',
  'replica_analysis_reports',
  'replica_file_executions'
] as const
type Table = (typeof selectedTables)[number]
const rowSchema = z.record(z.string(), z.union([z.string(), z.number(), z.null()]))
const stateSchema = z.record(z.enum(selectedTables), z.array(rowSchema))
type State = z.infer<typeof stateSchema>
const manifestSchema = z
  .object({
    version: z.literal('semapath-analysis-backup/1'),
    createdAt: z.iso.datetime(),
    files: z
      .array(
        z
          .object({
            id: z.string(),
            bytes: z
              .number()
              .int()
              .nonnegative()
              .max(64 * MiB),
            sha256,
            taskIds: z.array(uuid)
          })
          .strict()
      )
      .min(1)
      .max(maxEntries - 1)
  })
  .strict()

export class AnalysisBackupError extends Error {
  constructor(readonly code: AnalysisBackupErrorCode) {
    super(code)
  }
}
const checksum = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const invalid = () => new AnalysisBackupError('invalid')
const parse = (bytes: Uint8Array) => JSON.parse(Buffer.from(bytes).toString('utf8')) as unknown
const encode = (value: unknown) => Buffer.from(JSON.stringify(value))
const within = (root: string, file: string) => {
  const relative = path.relative(root, file)
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith('..' + path.sep) &&
    !path.isAbsolute(relative)
  )
}
const archiveEntry = (root: string, id: string) => path.join(root, ...id.split('/'))

function capture(db: Database.Database): State {
  return db.transaction(() => {
    const select = (table: Table, where = '') => db.prepare('SELECT * FROM ' + table + where).all()
    const linked = ' (SELECT session_id FROM replica_analysis_sessions)'
    return stateSchema.parse({
      replica_analysis_tasks: select('replica_analysis_tasks'),
      new_sessions: select('new_sessions', ' WHERE id IN' + linked),
      deepchat_sessions: select('deepchat_sessions', ' WHERE id IN' + linked),
      deepchat_messages: select('deepchat_messages', ' WHERE session_id IN' + linked),
      replica_analysis_sessions: select('replica_analysis_sessions'),
      replica_analysis_tool_operations: select('replica_analysis_tool_operations'),
      replica_analysis_contexts: select('replica_analysis_contexts'),
      replica_analysis_ui: select('replica_analysis_ui', " WHERE id LIKE 'task:%'"),
      replica_analysis_reports: select('replica_analysis_reports'),
      replica_file_executions: select('replica_file_executions')
    })
  })()
}

type Artifact = { maxBytes: number; sha256?: string; size?: number; taskIds: Set<string> }
function datasetId(source: { id: string; path: string }) {
  const matched = datasetPath.exec(source.path.replaceAll('\\', '/'))
  if (!matched || matched[2] !== source.id) throw invalid()
  return matched[1]
}

function inspectState(state: State) {
  const tasks = state.replica_analysis_tasks.map((row) => {
    const task = AnalysisTaskSchema.parse(JSON.parse(String(row.task_json)))
    if (uuid.parse(row.id) !== uuid.parse(task.id)) throw invalid()
    return task
  })
  const taskIds = new Set(tasks.map((task) => task.id))
  const links = new Set(state.replica_analysis_sessions.map((row) => row.session_id))
  const recordings = new Map<string, string>()
  const artifacts = new Map<string, Artifact>()

  function add(taskId: string, id: string, max: number, digest?: string, size?: number) {
    if (!taskIds.has(taskId) || !archivePath.test(id)) throw invalid()
    if (digest !== undefined) sha256.parse(digest)
    const previous = artifacts.get(id)
    if (previous) {
      if (previous.sha256 !== digest || previous.size !== size) throw invalid()
      previous.taskIds.add(taskId)
    } else {
      artifacts.set(id, { maxBytes: max, sha256: digest, size, taskIds: new Set([taskId]) })
    }
  }

  for (const task of tasks) {
    const materialIds = new Set((task.materials ?? []).map((material) => material.id))
    if (materialIds.size !== (task.materials?.length ?? 0)) throw invalid()
    for (const material of task.materials ?? []) {
      add(
        task.id,
        analysisMaterialEntry(task.id, material.id),
        material.kind === 'pdf' ? ANALYSIS_MATERIAL_MAX_BYTES : ANALYSIS_MATERIAL_TEXT_MAX_BYTES,
        material.sha256,
        material.bytes
      )
    }
    for (const source of task.sources) {
      if (source.origin) add(task.id, datasetId(source), 20 * MiB, source.sha256, source.bytes)
    }
    const historical = task.runs.flatMap((run) =>
      run.metric?.baselineSource ? [run.source, run.metric.baselineSource] : [run.source]
    )
    for (const source of [...task.sources, ...historical]) {
      const recorded = source.origin?.fileExecution
      if (!recorded) continue
      const previous = recordings.get(recorded.id)
      if (previous && previous !== recorded.resultSha256) throw invalid()
      recordings.set(recorded.id, recorded.resultSha256)
    }
  }

  for (const row of state.replica_analysis_reports) {
    const report = ReportRecordSchema.parse(JSON.parse(String(row.report_json)))
    if (report.taskId !== row.task_id || report.id !== row.id) throw invalid()
    if (report.status === 'rendering') throw new AnalysisBackupError('busy')
    const base = 'analysis-reports/' + report.taskId + '/' + report.id + '/'
    add(report.taskId, base + 'evidence.json', 32 * MiB, report.snapshotHash)
    add(report.taskId, base + 'report.html', 8 * MiB, report.htmlHash)
    for (const attempt of report.attempts) {
      if (attempt.status !== 'ready') continue
      if (!attempt.sha256 || !attempt.bytes) throw invalid()
      add(
        report.taskId,
        base + 'attempt-' + attempt.number + '.pdf',
        50 * MiB,
        attempt.sha256,
        attempt.bytes
      )
    }
  }

  for (const row of state.replica_file_executions) {
    const record = JSON.parse(String(row.record_json)) as FileExecutionRecord
    if (
      !record ||
      record.taskId !== row.task_id ||
      record.id !== row.id ||
      record.sessionId !== row.session_id
    )
      throw invalid()
    if (record.state === 'prepared' || record.state === 'running')
      throw new AnalysisBackupError('busy')
    if (!['ready', 'failed', 'interrupted'].includes(record.state)) throw invalid()
    const base = 'analysis-executions/' + uuid.parse(record.id) + '/'
    add(record.taskId, base + 'inputs.json', 1 * MiB)
    if (record.state === 'ready')
      add(record.taskId, base + 'result.json', 32 * MiB, recordings.get(record.id))
  }
  for (const table of [
    'replica_analysis_sessions',
    'replica_analysis_tool_operations',
    'replica_analysis_contexts',
    'replica_file_executions'
  ] as const) {
    for (const row of state[table]) {
      if (!taskIds.has(uuid.parse(row.task_id))) throw invalid()
      if (table === 'replica_analysis_tool_operations' && row.state === 'running')
        throw new AnalysisBackupError('busy')
    }
  }
  for (const row of state.replica_analysis_ui) {
    if (typeof row.id !== 'string' || !row.id.startsWith('task:') || !taskIds.has(row.id.slice(5)))
      throw invalid()
  }
  for (const table of ['new_sessions', 'deepchat_sessions', 'deepchat_messages'] as const) {
    for (const row of state[table]) {
      if (!links.has(table === 'deepchat_messages' ? row.session_id : row.id)) throw invalid()
    }
  }
  return { artifacts, tasks }
}

function compareArtifact(id: string, spec: Artifact, bytes: Uint8Array, digest: string) {
  if (bytes.byteLength > spec.maxBytes) throw new AnalysisBackupError('limit')
  if (
    (spec.size !== undefined && bytes.byteLength !== spec.size) ||
    (spec.sha256 && digest !== spec.sha256)
  )
    throw new AnalysisBackupError(id === stateName ? 'invalid' : 'artifact')
}

async function readBounded(file: string, max: number) {
  const info = await lstat(file)
  if (!info.isFile() || info.isSymbolicLink()) throw invalid()
  if (info.size > max) throw new AnalysisBackupError('limit')
  const bytes = await readFile(file)
  if (bytes.byteLength > max) throw new AnalysisBackupError('limit')
  return bytes
}

function extract(bytes: Uint8Array) {
  const names = new Set<string>()
  let size = 0
  return unzipSync(bytes, {
    filter: (entry) => {
      if (!archivePath.test(entry.name) || names.has(entry.name)) throw invalid()
      names.add(entry.name)
      size += entry.originalSize
      if (names.size > maxEntries || entry.originalSize > 64 * MiB || size > maxBytes)
        throw new AnalysisBackupError('limit')
      return true
    }
  })
}

function asBackup(state: State, profile: string) {
  for (const row of state.replica_analysis_tasks) {
    const task = AnalysisTaskSchema.parse(JSON.parse(String(row.task_json)))
    // Only active bindings move. Historical run and candidate hashes include the original path.
    row.task_json = JSON.stringify({
      ...task,
      projectDir: null,
      sources: task.sources.map((source) => ({
        ...source,
        path: source.origin
          ? archiveEntry(profile, datasetId(source))
          : path.join(
              profile,
              'analysis-unbound',
              task.id,
              uuid.parse(source.id) + (/\.(csv|xls|xlsx)$/i.exec(source.name)?.[0] ?? '.xlsx')
            )
      }))
    })
  }
  for (const row of state.new_sessions) {
    if ('project_dir' in row) row.project_dir = null
    if ('project_id' in row) row.project_id = null
  }
  for (const row of state.deepchat_sessions) row.permission_mode = 'default'
}

function writeState(stage: string, state: State) {
  const db = new MainDatabase(path.join(stage, 'app_db', 'agent.db')).getDatabase()
  try {
    db.transaction(() => {
      for (const table of selectedTables) {
        const columns = new Set(
          (db.pragma('table_info(' + table + ')') as Array<{ name: string }>).map((col) => col.name)
        )
        for (const row of state[table]) {
          const keys = Object.keys(row)
          if (!keys.length || keys.some((name) => !columns.has(name))) throw invalid()
          db.prepare(
            'INSERT INTO ' +
              table +
              ' (' +
              keys.map((name) => '"' + name + '"').join(',') +
              ') VALUES (' +
              keys.map(() => '?').join(',') +
              ')'
          ).run(...Object.values(row))
        }
      }
      if ((db.pragma('foreign_key_check') as unknown[]).length) throw invalid()
    })()
    // Checkpoint the new profile into one file before Windows renames its directory.
    if (db.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') throw invalid()
  } finally {
    db.close()
  }
}

export class AnalysisProjectBackup {
  private busy = false
  constructor(
    private readonly connection: DatabaseConnectionProvider,
    private readonly userData: string
  ) {}

  async exportTo(destination: string) {
    if (this.busy) throw new AnalysisBackupError('busy')
    this.busy = true
    let temporary: string | undefined
    try {
      const state = capture(this.connection.getDatabase())
      const { artifacts, tasks } = inspectState(state)
      if (artifacts.size + 2 > maxEntries) throw new AnalysisBackupError('limit')

      const profile = await realpath(this.userData)
      const files = Object.create(null) as Record<string, Uint8Array>
      files[stateName] = encode(state)
      if (files[stateName].byteLength > 64 * MiB) throw new AnalysisBackupError('limit')
      const entries = [
        {
          id: stateName,
          bytes: files[stateName].byteLength,
          sha256: checksum(files[stateName]),
          taskIds: [] as string[]
        }
      ]
      let total = files[stateName].byteLength
      for (const [id, spec] of artifacts) {
        const original = archiveEntry(profile, id)
        let bytes: Buffer
        try {
          const resolved = await realpath(original)
          if (
            !within(profile, resolved) ||
            path.relative(profile, resolved).split(path.sep).join('/') !== id
          )
            throw invalid()
          bytes = await readBounded(original, spec.maxBytes)
        } catch (error) {
          if (error instanceof AnalysisBackupError) throw error
          throw new AnalysisBackupError('artifact')
        }
        const digest = checksum(bytes)
        compareArtifact(id, spec, bytes, digest)
        total += bytes.byteLength
        if (total > maxBytes - MiB) throw new AnalysisBackupError('limit')
        entries.push({
          id,
          bytes: bytes.byteLength,
          sha256: digest,
          taskIds: [...spec.taskIds].sort()
        })
        files[id] = bytes
      }
      files[manifestName] = encode({
        version: 'semapath-analysis-backup/1',
        createdAt: new Date().toISOString(),
        files: entries
      })
      if (files[manifestName].byteLength > MiB) throw new AnalysisBackupError('limit')
      const archive = await new Promise<Uint8Array>((resolve, reject) => {
        zip(files, { level: 3 }, (error, data) => (error ? reject(error) : resolve(data)))
      })
      temporary = path.join(path.dirname(destination), '.semapath-backup-' + randomUUID() + '.tmp')
      await writeFile(temporary, archive, { flag: 'wx', mode: 0o600 })
      await rename(temporary, destination)
      return { path: destination, tasks: tasks.length, artifacts: artifacts.size }
    } finally {
      if (temporary) await unlink(temporary).catch(() => {})
      this.busy = false
    }
  }

  async restoreFrom(source: string, parent: string) {
    if (this.busy) throw new AnalysisBackupError('busy')
    this.busy = true
    let stage: string | undefined
    let container: string | undefined
    try {
      const sourceData = await readBounded(source, maxBytes + MiB)
      const { state, files, artifacts, tasks } = this.verify(sourceData)
      const profile = await realpath(this.userData)
      container = await realpath(parent)
      if (path.relative(profile, container) === '' || within(profile, container)) throw invalid()

      const destination = path.join(container, 'SemaPath-Restored-' + randomUUID())
      stage = await mkdtemp(path.join(container, '.semapath-restore-'))
      for (const id of artifacts.keys()) {
        const target = archiveEntry(stage, id)
        await mkdir(path.dirname(target), { recursive: true })
        await writeFile(target, files[id], { flag: 'wx', mode: 0o600 })
      }
      asBackup(state, destination)
      writeState(stage, state)
      if (!within(container, await realpath(stage)) || !within(container, destination))
        throw invalid()
      await rename(stage, destination)
      stage = undefined
      return { path: destination, tasks: tasks.length, artifacts: artifacts.size }
    } finally {
      if (stage && container) {
        const stagedPath = await realpath(stage).catch(() => undefined)
        if (stagedPath === stage && within(container, stagedPath))
          await rm(stagedPath, { recursive: true, force: true }).catch(() => {})
      }
      this.busy = false
    }
  }

  private verify(source: Uint8Array) {
    try {
      const files = extract(source)
      if (!files[manifestName] || files[manifestName].byteLength > MiB || !files[stateName])
        throw invalid()
      const manifest = manifestSchema.parse(parse(files[manifestName]))
      if (manifest.files.length !== Object.keys(files).length - 1) throw invalid()
      const verified = new Map<string, (typeof manifest.files)[number]>()
      for (const entry of manifest.files) {
        if (entry.id === manifestName || verified.has(entry.id) || !Object.hasOwn(files, entry.id))
          throw invalid()
        if (
          files[entry.id].byteLength !== entry.bytes ||
          checksum(files[entry.id]) !== entry.sha256
        )
          throw invalid()
        verified.set(entry.id, entry)
      }

      if (verified.get(stateName)?.taskIds.length !== 0) throw invalid()
      const state = stateSchema.parse(parse(files[stateName]))
      const { artifacts, tasks } = inspectState(state)
      if (artifacts.size + 1 !== verified.size) throw invalid()
      for (const [id, spec] of artifacts) {
        const entry = verified.get(id)
        if (!entry || entry.taskIds.join(',') !== [...spec.taskIds].sort().join(','))
          throw invalid()
        compareArtifact(id, spec, files[id], entry.sha256)
      }
      return { state, files, artifacts, tasks }
    } catch (error) {
      if (error instanceof AnalysisBackupError && error.code === 'limit') throw error
      throw invalid()
    }
  }
}
