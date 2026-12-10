import { createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SqlConnectionInput } from '@shared/analysisData'

vi.unmock('fs')
vi.unmock('node:fs')

vi.mock('electron', () => ({
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'dpapi',
    encryptString: (text: string) => Buffer.from(text, 'utf8'),
    decryptString: (bytes: Buffer) => bytes.toString('utf8')
  }
}))

import { readOnlySql, sqlIdentifier } from '@/analysis/sqlGuard'
import { automaticSql } from '@/analysis/retrieval/queryScope'
import { executeSql, readSqlSchema, testSqlConnection } from '@/analysis/sqlDriver'
import { sqlSnapshot } from '@/analysis/sqlSnapshot'
import { SqlVault } from '@/analysis/sqlVault'
import { SqlService } from '@/analysis/sqlService'
import { buildReportDocument } from '@/analysis/reports/document'
import type { ReportSnapshot } from '@shared/analysisReport'

function frame(type: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(5)
  header.writeUInt8(type.charCodeAt(0), 0)
  header.writeInt32BE(payload.length + 4, 1)
  return Buffer.concat([header, payload])
}

function cstr(value: string): Buffer {
  return Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0])])
}

function rowDesc(cols: Array<{ name: string; oid: number }>): Buffer {
  const parts: Buffer[] = [Buffer.alloc(2)]
  parts[0].writeInt16BE(cols.length, 0)
  for (const col of cols) {
    const meta = Buffer.alloc(18)
    meta.writeInt32BE(col.oid, 6)
    parts.push(cstr(col.name), meta)
  }
  return frame('T', Buffer.concat(parts))
}

function dataRow(values: Array<string | null>): Buffer {
  const parts: Buffer[] = [Buffer.alloc(2)]
  parts[0].writeInt16BE(values.length, 0)
  for (const val of values) {
    if (val === null) {
      const neg = Buffer.alloc(4)
      neg.writeInt32BE(-1, 0)
      parts.push(neg)
    } else {
      const b = Buffer.from(val, 'utf8')
      const len = Buffer.alloc(4)
      len.writeInt32BE(b.length, 0)
      parts.push(len, b)
    }
  }
  return frame('D', Buffer.concat(parts))
}

function errorFrame(sqlState: string, message: string): Buffer {
  return frame(
    'E',
    Buffer.concat([
      Buffer.from([0x53]),
      cstr('ERROR'),
      Buffer.from([0x43]),
      cstr(sqlState),
      Buffer.from([0x4d]),
      cstr(message),
      Buffer.from([0])
    ])
  )
}

function readyFrame(status = 'I'): Buffer {
  return frame('Z', Buffer.from(status, 'ascii'))
}

type MockPgOptions = {
  auth: 'ok' | 'cleartext' | 'md5' | 'scram'
  password?: string
  rejectSsl?: boolean
  onQuery?: (
    sql: string,
    socket: net.Socket
  ) =>
    | {
        cols?: Array<{ name: string; oid: number }>
        rows?: Array<Array<string | null>>
        tag?: string
      }
    | { sqlState: string; message: string }
    | 'hang'
}

async function startMockPg(options: MockPgOptions) {
  const receivedSql: string[] = []
  let cancelReceived = false
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0)
    let startupDone = false
    let authStage: 'none' | 'cleartext' | 'md5' | 'scram-init' | 'scram-final' = 'none'
    const md5Salt = Buffer.from([1, 2, 3, 4])
    const scramSalt = Buffer.from('0123456789abcdef', 'utf8')
    const scramIter = 4096
    let scramServerFirst = ''
    let scramClientFirstBare = ''

    const sendReady = () => {
      const keyData = Buffer.alloc(8)
      keyData.writeInt32BE(12345, 0)
      keyData.writeInt32BE(67890, 4)
      socket.write(
        Buffer.concat([frame('R', Buffer.alloc(4)), frame('K', keyData), readyFrame('I')])
      )
    }

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      while (true) {
        if (!startupDone) {
          if (buf.length < 4) return
          const len = buf.readInt32BE(0)
          if (buf.length < len) return
          const pkt = buf.subarray(0, len)
          buf = buf.subarray(len)
          const code = pkt.readInt32BE(4)
          if (code === 80877103) {
            // SSLRequest
            socket.write(Buffer.from(options.rejectSsl ? 'N' : 'S', 'ascii'))
            continue
          }
          if (code === 80877102) {
            // CancelRequest
            cancelReceived = true
            socket.end()
            return
          }
          startupDone = true
          if (options.auth === 'ok') {
            sendReady()
          } else if (options.auth === 'cleartext') {
            authStage = 'cleartext'
            const p = Buffer.alloc(4)
            p.writeInt32BE(3, 0)
            socket.write(frame('R', p))
          } else if (options.auth === 'md5') {
            authStage = 'md5'
            const p = Buffer.alloc(8)
            p.writeInt32BE(5, 0)
            md5Salt.copy(p, 4)
            socket.write(frame('R', p))
          } else if (options.auth === 'scram') {
            authStage = 'scram-init'
            const p = Buffer.alloc(4)
            p.writeInt32BE(10, 0)
            socket.write(frame('R', Buffer.concat([p, cstr('SCRAM-SHA-256'), Buffer.from([0])])))
          }
          continue
        }

        if (buf.length < 5) return
        const type = String.fromCharCode(buf[0])
        const len = buf.readInt32BE(1)
        if (buf.length < 1 + len) return
        const payload = buf.subarray(5, 1 + len)
        buf = buf.subarray(1 + len)

        if (type === 'X') {
          socket.end()
          return
        }

        if (type === 'p') {
          const expectedPass = options.password ?? ''
          if (authStage === 'cleartext') {
            const got = payload.subarray(0, payload.length - 1).toString('utf8')
            if (got !== expectedPass) {
              socket.write(errorFrame('28P01', 'password authentication failed'))
              socket.end()
              return
            }
            sendReady()
          } else if (authStage === 'md5') {
            const got = payload.subarray(0, payload.length - 1).toString('utf8')
            const inner = createHash('md5')
              .update(expectedPass + 'analyst', 'utf8')
              .digest('hex')
            const expected =
              'md5' +
              createHash('md5')
                .update(Buffer.concat([Buffer.from(inner, 'utf8'), md5Salt]))
                .digest('hex')
            if (got !== expected) {
              socket.write(errorFrame('28P01', 'md5 authentication failed'))
              socket.end()
              return
            }
            sendReady()
          } else if (authStage === 'scram-init') {
            const mechEnd = payload.indexOf(0)
            const msgLen = payload.readInt32BE(mechEnd + 1)
            const clientFirst = payload.subarray(mechEnd + 5, mechEnd + 5 + msgLen).toString('utf8')
            scramClientFirstBare = clientFirst.slice(3)
            const clientNonce = scramClientFirstBare.split('r=')[1]
            scramServerFirst = `r=${clientNonce}srvnonce,s=${scramSalt.toString('base64')},i=${scramIter}`
            authStage = 'scram-final'
            const p = Buffer.alloc(4)
            p.writeInt32BE(11, 0)
            socket.write(frame('R', Buffer.concat([p, Buffer.from(scramServerFirst, 'utf8')])))
          } else if (authStage === 'scram-final') {
            const clientFinal = payload.toString('utf8')
            const proofIdx = clientFinal.lastIndexOf(',p=')
            const withoutProof = clientFinal.slice(0, proofIdx)
            const gotProof = Buffer.from(clientFinal.slice(proofIdx + 3), 'base64')
            const salted = pbkdf2Sync(expectedPass, scramSalt, scramIter, 32, 'sha256')
            const clientKey = createHmac('sha256', salted).update('Client Key').digest()
            const storedKey = createHash('sha256').update(clientKey).digest()
            const authMsg = `${scramClientFirstBare},${scramServerFirst},${withoutProof}`
            const clientSig = createHmac('sha256', storedKey).update(authMsg).digest()
            const expectedProof = Buffer.alloc(32)
            for (let i = 0; i < 32; i++) expectedProof[i] = clientKey[i] ^ clientSig[i]
            if (!gotProof.equals(expectedProof)) {
              socket.write(errorFrame('28P01', 'scram authentication failed'))
              socket.end()
              return
            }
            const serverKey = createHmac('sha256', salted).update('Server Key').digest()
            const serverSig = createHmac('sha256', serverKey).update(authMsg).digest('base64')
            const p = Buffer.alloc(4)
            p.writeInt32BE(12, 0)
            socket.write(frame('R', Buffer.concat([p, Buffer.from(`v=${serverSig}`, 'utf8')])))
            sendReady()
          }
          continue
        }

        if (type === 'Q') {
          const sql = payload.subarray(0, payload.length - 1).toString('utf8')
          receivedSql.push(sql)
          if (sql.startsWith('BEGIN TRANSACTION READ ONLY') || sql.startsWith('SET LOCAL ')) {
            socket.write(Buffer.concat([frame('C', cstr('SET')), readyFrame('T')]))
            continue
          }
          if (sql.toLowerCase() === 'select version()') {
            socket.write(
              Buffer.concat([
                rowDesc([{ name: 'version', oid: 25 }]),
                dataRow(['PostgreSQL 16.4 (mock)']),
                frame('C', cstr('SELECT 1')),
                readyFrame('T')
              ])
            )
            continue
          }
          const resp = options.onQuery?.(sql, socket)
          if (resp === 'hang') continue
          if (resp && 'sqlState' in resp) {
            socket.write(Buffer.concat([errorFrame(resp.sqlState, resp.message), readyFrame('E')]))
            continue
          }
          const cols = resp?.cols ?? []
          const rows = resp?.rows ?? []
          const chunks: Buffer[] = []
          if (cols.length) chunks.push(rowDesc(cols))
          for (const row of rows) chunks.push(dataRow(row))
          chunks.push(frame('C', cstr(resp?.tag ?? `SELECT ${rows.length}`)))
          chunks.push(readyFrame('T'))
          socket.write(Buffer.concat(chunks))
        }
      }
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as net.AddressInfo
  return {
    port: address.port,
    receivedSql,
    wasCancelled: () => cancelReceived,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

const cleanups: Array<() => Promise<void>> = []

afterEach(async () => {
  while (cleanups.length) {
    await cleanups.pop()!()
  }
})

describe('PostgreSQL read-only SQL guard & automatic AST scope', () => {
  it('allows guarded PostgreSQL SELECT statements and rejects dangerous syntax/functions', () => {
    expect(
      readOnlySql(
        'SELECT "region", SUM("amount"::numeric) FROM "analytics"."sales" WHERE "region" ILIKE \'华%\' GROUP BY "region"',
        'postgres'
      )
    ).toContain('SUM("amount"::numeric)')
    expect(sqlIdentifier('sales"2026', 'postgres')).toBe('"sales""2026"')

    const blocked = [
      'SELECT `region` FROM `sales`',
      'SELECT $$hello$$',
      'COPY sales TO STDOUT',
      'SELECT pg_sleep(10)',
      "SELECT pg_read_file('/etc/passwd')",
      "SELECT pg_catalog.pg_read_file('/etc/passwd')",
      'DO $$ BEGIN END $$',
      'SELECT 1; DROP TABLE sales',
      'SELECT * FROM sales -- comment',
      'SELECT * FROM sales FOR UPDATE'
    ]
    for (const sql of blocked) {
      expect(() => readOnlySql(sql, 'postgres'), sql).toThrow('SQL_READ_ONLY')
    }
  })

  it('restricts automaticSql to the configured PostgreSQL schema and known tables', () => {
    const tables = [{ name: 'sales' }, { name: 'stores' }]
    expect(
      automaticSql(
        'SELECT "region", SUM("revenue") FROM "analytics"."sales" GROUP BY "region"',
        'bi_db',
        tables,
        'postgres',
        'analytics'
      )
    ).toContain('"analytics"."sales"')
    expect(
      automaticSql('SELECT "region" FROM "sales"', 'bi_db', tables, 'postgres', 'analytics')
    ).toContain('"sales"')
    expect(() =>
      automaticSql(
        'SELECT * FROM "pg_catalog"."pg_shadow"',
        'bi_db',
        tables,
        'postgres',
        'analytics'
      )
    ).toThrow('FETCH_QUERY_SCOPE')
    expect(() =>
      automaticSql('SELECT * FROM "other_schema"."sales"', 'bi_db', tables, 'postgres', 'analytics')
    ).toThrow('FETCH_QUERY_SCOPE')
    expect(() =>
      automaticSql(
        'WITH t AS (SELECT * FROM "sales") SELECT * FROM t',
        'bi_db',
        tables,
        'postgres',
        'analytics'
      )
    ).toThrow('FETCH_QUERY_SCOPE')
  })
})

describe('PostgreSQL v3 wire adapter, authentication, limits and snapshots', () => {
  it('supports SCRAM-SHA-256 and MD5 auth, enforces read-only transaction, preserves exact decimals, and produces frozen postgres snapshots', async () => {
    const srv = await startMockPg({
      auth: 'scram',
      password: 'pg-secret-password',
      onQuery: (sql) => {
        if (sql.includes('information_schema.columns')) {
          return {
            cols: [
              { name: 'table_name', oid: 1043 },
              { name: 'column_name', oid: 1043 },
              { name: 'data_type', oid: 1043 },
              { name: 'is_nullable', oid: 1043 }
            ],
            rows: [
              ['sales', 'order_id', 'bigint', 'NO'],
              ['sales', 'region', 'text', 'NO'],
              ['sales', 'amount', 'numeric', 'NO']
            ]
          }
        }
        return {
          cols: [
            { name: 'order_id', oid: 20 },
            { name: 'region', oid: 25 },
            { name: 'amount', oid: 1700 }
          ],
          rows: [
            ['9007199254740993', '华东', '129389.30'],
            ['9007199254740994', '华北', '0.0000000001']
          ]
        }
      }
    })
    cleanups.push(srv.close)

    const config: SqlConnectionInput = {
      dialect: 'postgres',
      name: 'PG 财务仓',
      host: '127.0.0.1',
      port: srv.port,
      database: 'finance',
      schema: 'analytics',
      user: 'analyst',
      password: 'pg-secret-password',
      tls: false
    }

    const version = await testSqlConnection(config, new AbortController().signal)
    expect(version).toBe('PostgreSQL 16.4 (mock)')
    expect(srv.receivedSql.slice(0, 4)).toEqual([
      'BEGIN TRANSACTION READ ONLY',
      'SET LOCAL default_transaction_read_only = on',
      'SET LOCAL statement_timeout = 20000',
      'SET LOCAL search_path = "analytics"'
    ])

    const schema = await readSqlSchema(config, new AbortController().signal)
    expect(schema).toEqual([
      {
        name: 'sales',
        columns: [
          { name: 'order_id', type: 'bigint', nullable: false },
          { name: 'region', type: 'text', nullable: false },
          { name: 'amount', type: 'numeric', nullable: false }
        ]
      }
    ])

    const queryText = 'SELECT "order_id", "region", "amount" FROM "analytics"."sales"'
    const res = await executeSql(config, queryText, new AbortController().signal)
    expect(res.fields).toEqual([
      { name: 'order_id', typeName: 'INT8' },
      { name: 'region', typeName: 'TEXT' },
      { name: 'amount', typeName: 'NUMERIC' }
    ])
    expect(res.rows[0]).toEqual(['9007199254740993', '华东', '129389.30'])
    expect(res.rows[1]).toEqual(['9007199254740994', '华北', '0.0000000001'])

    const snap = sqlSnapshot(res, config, queryText, '华东销售快照')
    expect(snap.origin.kind).toBe('postgres')
    expect(snap.origin.database).toBe('finance')
    expect(snap.origin.types?.map((t) => t.type)).toEqual([
      'RESULT_ROW_ORDINAL',
      'INT8',
      'TEXT',
      'NUMERIC'
    ])

    // 验证报告 HTML 编译器正确标识 PostgreSQL 查询快照
    const dummySnapshot: ReportSnapshot = {
      version: 1,
      frozenAt: new Date().toISOString(),
      task: { id: '00000000-0000-4000-8000-000000000001', title: 'PG 任务' },
      answer: {
        kind: 'run',
        id: '00000000-0000-4000-8000-000000000002',
        candidateHash: 'a'.repeat(64),
        question: '核对销售',
        publishedAt: new Date().toISOString()
      },
      runs: [
        {
          id: '00000000-0000-4000-8000-000000000002',
          createdAt: new Date().toISOString(),
          evidenceId: 'ev-1',
          measureLabel: '销售额',
          source: {
            id: '00000000-0000-4000-8000-000000000003',
            name: '华东销售快照.xlsx',
            sha256: 'b'.repeat(64),
            sheets: [{ name: '数据', rows: 3, columnCount: 4 }],
            origin: snap.origin
          },
          plan: {
            sourceId: '00000000-0000-4000-8000-000000000003',
            sheet: '数据',
            headerRow: 1,
            operation: 'sum',
            measure: 'amount',
            filters: [],
            question: '核对销售',
            unit: '元'
          },
          chart: { kind: 'table' },
          values: [
            {
              id: 'v1',
              category: '',
              value: '129389.30',
              exact: '12938930/100',
              included: 1,
              blank: 0,
              inputs: [{ row: 2, cell: 'D2', value: '129389.30' }]
            }
          ],
          warnings: [],
          answer: {
            status: 'published',
            candidateHash: 'a'.repeat(64),
            publishedAt: new Date().toISOString()
          }
        }
      ],
      views: [{ kind: 'summary', runId: '00000000-0000-4000-8000-000000000002', chart: 'table' }],
      derived: []
    }
    const html = buildReportDocument(
      dummySnapshot,
      { format: 'a4', locale: 'zh-CN', title: 'PG 报告' },
      'c'.repeat(64)
    )
    expect(html).toContain('PostgreSQL 查询快照')
    expect(html).toContain('PG 财务仓')
    expect(html).toContain('129389.30')
  })

  it('rejects bad credentials, refused TLS, SQLSTATE timeout/read-only errors, and row limits', async () => {
    const md5Srv = await startMockPg({
      auth: 'md5',
      password: 'correct',
      rejectSsl: true,
      onQuery: (sql) => {
        if (sql.includes('timeout_case')) return { sqlState: '57014', message: 'statement timeout' }
        if (sql.includes('readonly_case'))
          return { sqlState: '25006', message: 'read-only transaction' }
        if (sql.includes('limit_case')) {
          return {
            cols: [{ name: 'n', oid: 23 }],
            rows: Array.from({ length: 5002 }, (_, i) => [String(i)])
          }
        }
        return { cols: [{ name: 'ok', oid: 23 }], rows: [['1']] }
      }
    })
    cleanups.push(md5Srv.close)

    const base: SqlConnectionInput = {
      dialect: 'postgres',
      name: 'PG 边界测试',
      host: '127.0.0.1',
      port: md5Srv.port,
      database: 'finance',
      schema: 'public',
      user: 'analyst',
      password: 'correct',
      tls: false
    }

    await expect(
      testSqlConnection({ ...base, password: 'wrong' }, new AbortController().signal)
    ).rejects.toThrow('SQL_AUTH_FAILED')

    await expect(
      testSqlConnection({ ...base, tls: true }, new AbortController().signal)
    ).rejects.toThrow('SQL_CONNECT_FAILED')

    await expect(
      executeSql(base, 'SELECT 1 AS timeout_case', new AbortController().signal)
    ).rejects.toThrow('SQL_TIMEOUT')

    await expect(
      executeSql(base, 'SELECT 1 AS readonly_case', new AbortController().signal)
    ).rejects.toThrow('SQL_READ_ONLY')

    await expect(
      executeSql(base, 'SELECT 1 AS limit_case', new AbortController().signal)
    ).rejects.toThrow('SQL_LIMIT')
  })

  it('cancels in-flight PostgreSQL query cleanly via AbortSignal and persists vault without leaking passwords', async () => {
    const hangSrv = await startMockPg({
      auth: 'cleartext',
      password: 'pw',
      onQuery: () => 'hang'
    })
    cleanups.push(hangSrv.close)

    const tempDir = await mkdtemp(path.join(os.tmpdir(), 'semapath-pg-vault-'))
    cleanups.push(() => rm(tempDir, { recursive: true, force: true }))
    const taskId = '11111111-1111-4111-8111-111111111111'
    const vault = new SqlVault(path.join(tempDir, 'sql-vault.json'))
    const service = new SqlService(
      {
        get: () => ({ id: taskId }) as never,
        addSnapshot: vi.fn() as never
      },
      vault
    )
    const saved = service.save(taskId, {
      dialect: 'postgres',
      name: 'PG 取消测试',
      host: '127.0.0.1',
      port: hangSrv.port,
      database: 'finance',
      schema: 'public',
      user: 'analyst',
      password: 'pw',
      tls: false
    })
    expect(saved.dialect).toBe('postgres')
    expect(saved.schema).toBe('public')
    expect(saved.hasPassword).toBe(true)
    expect('password' in saved).toBe(false)

    const reqId = '22222222-2222-4222-8222-222222222222'
    const pending = service.query(
      taskId,
      { requestId: reqId, connectionId: saved.id, query: 'SELECT 1', title: 'hang' },
      9
    )
    await new Promise((r) => setTimeout(r, 80))
    expect(service.cancel(taskId, reqId, 9)).toBe(true)
    await expect(pending).rejects.toThrow('SQL_CANCELLED')
    await new Promise((r) => setTimeout(r, 60))
    expect(hangSrv.wasCancelled()).toBe(true)
  })
})
