import mysql, { type Connection, type FieldPacket } from 'mysql2'
import type { SqlConnectionInput, SqlDialect } from '@shared/analysisData'
import { AnalysisError } from './errors'
import { PostgresReadOnlyClient, pgFailure } from './postgresClient'
import { readOnlySql, sqlIdentifier } from './sqlGuard'

export type SqlField = { name: string; typeName: string }
export type SqlResult = { rows: (string | null)[][]; fields: SqlField[]; serverVersion: string }
export type SqlSchemaTable = {
  name: string
  columns: { name: string; type: string; nullable: boolean }[]
}

export function sqlDialectOf(config: Pick<SqlConnectionInput, 'dialect'>): SqlDialect {
  return config.dialect ?? 'mysql'
}

export function sqlSchemaOf(config: Pick<SqlConnectionInput, 'dialect' | 'database' | 'schema'>) {
  return sqlDialectOf(config) === 'postgres' ? config.schema?.trim() || 'public' : config.database
}

function mysqlFieldType(field: FieldPacket): string {
  return field.columnType == null
    ? 'UNKNOWN'
    : String(mysql.Types[field.columnType] ?? field.columnType)
}

export function sqlFailure(error: unknown): AnalysisError {
  if (error instanceof AnalysisError) return error
  const code = (error as { code?: string })?.code
  if (code === 'ER_ACCESS_DENIED_ERROR') return new AnalysisError('SQL_AUTH_FAILED')
  if (code === 'ER_BAD_DB_ERROR' || code === 'ER_DBACCESS_DENIED_ERROR')
    return new AnalysisError('SQL_DATABASE')
  if (['ETIMEDOUT', 'PROTOCOL_SEQUENCE_TIMEOUT', 'ER_QUERY_TIMEOUT'].includes(code ?? ''))
    return new AnalysisError('SQL_TIMEOUT')
  if (
    [
      'ECONNREFUSED',
      'ENOTFOUND',
      'ECONNRESET',
      'HANDSHAKE_SSL_ERROR',
      'PROTOCOL_CONNECTION_LOST'
    ].includes(code ?? '')
  )
    return new AnalysisError('SQL_CONNECT_FAILED')
  return new AnalysisError('SQL_QUERY_FAILED')
}

export async function withSql<T>(
  config: SqlConnectionInput,
  signal: AbortSignal,
  action: (connection: Connection) => Promise<T>
): Promise<T> {
  if (signal.aborted) throw signal.reason
  const connection = mysql.createConnection({
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    password: config.password ?? '',
    connectTimeout: 10000,
    multipleStatements: false,
    flags: ['-LOCAL_FILES'],
    rowsAsArray: true,
    supportBigNumbers: true,
    bigNumberStrings: true,
    decimalNumbers: false,
    dateStrings: true,
    jsonStrings: true,
    ...(config.tls ? { ssl: { rejectUnauthorized: true, verifyIdentity: true } } : {})
  })
  let rejectAbort: ((error: unknown) => void) | undefined
  const cancelled = new Promise<never>((_, reject) => {
    rejectAbort = reject
  })
  const abort = () => {
    connection.destroy()
    rejectAbort?.(signal.reason ?? new AnalysisError('SQL_CANCELLED'))
  }
  signal.addEventListener('abort', abort, { once: true })
  const ignoreError = () => {}
  connection.on('error', ignoreError)
  try {
    const pending = (async () => {
      await new Promise<void>((resolve, reject) =>
        connection.connect((error) => (error ? reject(error) : resolve()))
      )
      if (signal.aborted) throw signal.reason
      await connection
        .promise()
        .query("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_BACKSLASH_ESCAPES'")
      await connection.promise().query('SET SESSION max_execution_time = 20000')
      await connection.promise().query('SET SESSION sql_select_limit = 5001')
      await connection.promise().query('START TRANSACTION READ ONLY')
      return action(connection)
    })()
    if (signal.aborted) abort()
    return await Promise.race([pending, cancelled])
  } catch (error) {
    if (signal.aborted)
      throw signal.reason instanceof AnalysisError
        ? signal.reason
        : new AnalysisError('SQL_CANCELLED')
    throw sqlFailure(error)
  } finally {
    signal.removeEventListener('abort', abort)
    connection.destroy()
  }
}

export async function withPostgres<T>(
  config: SqlConnectionInput,
  signal: AbortSignal,
  action: (client: PostgresReadOnlyClient) => Promise<T>
): Promise<T> {
  if (signal.aborted) throw signal.reason
  const client = new PostgresReadOnlyClient(config)
  let rejectAbort: ((error: unknown) => void) | undefined
  const cancelled = new Promise<never>((_, reject) => {
    rejectAbort = reject
  })
  const abort = () => {
    client.sendCancelRequest()
    client.destroy()
    rejectAbort?.(signal.reason ?? new AnalysisError('SQL_CANCELLED'))
  }
  signal.addEventListener('abort', abort, { once: true })
  try {
    const pending = (async () => {
      await client.connect(signal)
      if (signal.aborted) throw signal.reason
      const schema = sqlSchemaOf(config)
      await client.query('BEGIN TRANSACTION READ ONLY', signal, 1)
      await client.query('SET LOCAL default_transaction_read_only = on', signal, 1)
      await client.query('SET LOCAL statement_timeout = 20000', signal, 1)
      await client.query('SET LOCAL search_path = ' + sqlIdentifier(schema, 'postgres'), signal, 1)
      return action(client)
    })()
    if (signal.aborted) abort()
    return await Promise.race([pending, cancelled])
  } catch (error) {
    if (signal.aborted)
      throw signal.reason instanceof AnalysisError
        ? signal.reason
        : new AnalysisError('SQL_CANCELLED')
    throw pgFailure(error)
  } finally {
    signal.removeEventListener('abort', abort)
    client.destroy()
  }
}

export function readSqlRows(
  connection: Connection,
  sql: string,
  signal: AbortSignal,
  maxRows = 5000
): Promise<{ rows: (string | null)[][]; fields: FieldPacket[] }> {
  return new Promise((resolve, reject) => {
    const rows: (string | null)[][] = []
    let fields: FieldPacket[] = []
    let bytes = 0
    let done = false
    const finish = (error?: unknown) => {
      if (done) return
      done = true
      signal.removeEventListener('abort', cancel)
      if (error) {
        connection.destroy()
        reject(error)
      } else resolve({ rows, fields })
    }
    const cancel = () => finish(signal.reason ?? new AnalysisError('SQL_CANCELLED'))
    signal.addEventListener('abort', cancel, { once: true })
    const query = connection.query({ sql, timeout: 30000, rowsAsArray: true })
    query.on('fields', (value: FieldPacket[]) => {
      fields = value
      if (fields.length > 40) finish(new AnalysisError('SQL_LIMIT'))
    })
    query.on('result', (value: unknown) => {
      if (done) return
      if (!Array.isArray(value)) return finish(new AnalysisError('SQL_QUERY_FAILED'))
      const row = value.map((cell) =>
        cell == null ? null : Buffer.isBuffer(cell) ? '0x' + cell.toString('hex') : String(cell)
      )
      bytes += Buffer.byteLength(JSON.stringify(row), 'utf8')
      if (rows.length >= maxRows || bytes > 4 * 1024 * 1024 || row.length > 40)
        return finish(new AnalysisError('SQL_LIMIT'))
      rows.push(row)
    })
    query.once('error', (error) => finish(sqlFailure(error)))
    query.once('end', () => finish())
    if (signal.aborted) cancel()
  })
}

export async function testSqlConnection(
  config: SqlConnectionInput,
  signal: AbortSignal
): Promise<string> {
  if (sqlDialectOf(config) === 'postgres') {
    return withPostgres(config, signal, async (client) => {
      const result = await client.query('SELECT version()', signal, 1)
      return result.rows[0]?.[0] ?? ''
    })
  }
  return withSql(config, signal, async (connection) => {
    const result = await readSqlRows(connection, 'SELECT VERSION()', signal, 1)
    return result.rows[0]?.[0] ?? ''
  })
}

function collectSchemaTables(rows: (string | null)[][]): SqlSchemaTable[] {
  const tables = new Map<string, SqlSchemaTable>()
  for (const row of rows) {
    const [name, column, type, nullable] = row
    if (!name || !column || !type) continue
    const table = tables.get(name) ?? { name, columns: [] }
    table.columns.push({ name: column, type, nullable: nullable === 'YES' })
    tables.set(name, table)
  }
  return [...tables.values()]
}

export async function readSqlSchema(
  config: SqlConnectionInput,
  signal: AbortSignal
): Promise<SqlSchemaTable[]> {
  if (sqlDialectOf(config) === 'postgres') {
    const schema = sqlSchemaOf(config).replaceAll("'", "''")
    return withPostgres(config, signal, async (client) => {
      const result = await client.query(
        "SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns WHERE table_catalog = current_database() AND table_schema = '" +
          schema +
          "' ORDER BY table_name, ordinal_position",
        signal
      )
      return collectSchemaTables(result.rows)
    })
  }
  return withSql(config, signal, async (connection) => {
    const result = await readSqlRows(
      connection,
      'SELECT TABLE_NAME,COLUMN_NAME,COLUMN_TYPE,IS_NULLABLE FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ' +
        "'" +
        config.database.replaceAll("'", "''") +
        "'" +
        ' ORDER BY TABLE_NAME,ORDINAL_POSITION',
      signal
    )
    return collectSchemaTables(result.rows)
  })
}

export async function previewSqlTable(
  config: SqlConnectionInput,
  table: string,
  signal: AbortSignal
): Promise<{ columns: string[]; rows: (string | null)[][] }> {
  const dialect = sqlDialectOf(config)
  const qualifier = sqlSchemaOf(config)
  const previewSql =
    'SELECT * FROM ' +
    sqlIdentifier(qualifier, dialect) +
    '.' +
    sqlIdentifier(table, dialect) +
    ' LIMIT 50'
  const result = await executeSql(config, previewSql, signal)
  return { columns: result.fields.map((f) => f.name), rows: result.rows }
}

export async function executeSql(
  config: SqlConnectionInput,
  query: string,
  signal: AbortSignal
): Promise<SqlResult> {
  const dialect = sqlDialectOf(config)
  const validated = readOnlySql(query, dialect)
  if (dialect === 'postgres') {
    return withPostgres(config, signal, async (client) => {
      const version = await client.query('SELECT version()', signal, 1)
      const result = await client.query(validated, signal)
      if (
        !result.fields.length ||
        new Set(result.fields.map((f) => f.name)).size !== result.fields.length
      )
        throw new AnalysisError('SQL_QUERY_FAILED')
      return {
        rows: result.rows,
        fields: result.fields.map((f) => ({ name: f.name, typeName: f.typeName })),
        serverVersion: version.rows[0]?.[0] ?? ''
      }
    })
  }
  return withSql(config, signal, async (connection) => {
    const version = await readSqlRows(connection, 'SELECT VERSION()', signal, 1)
    const result = await readSqlRows(connection, validated, signal)
    if (
      !result.fields.length ||
      new Set(result.fields.map((f) => f.name)).size !== result.fields.length
    )
      throw new AnalysisError('SQL_QUERY_FAILED')
    return {
      rows: result.rows,
      fields: result.fields.map((f) => ({ name: f.name, typeName: mysqlFieldType(f) })),
      serverVersion: version.rows[0]?.[0] ?? ''
    }
  })
}
