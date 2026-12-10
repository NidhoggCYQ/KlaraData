import { createHash, createHmac, pbkdf2Sync, randomBytes } from 'node:crypto'
import net from 'node:net'
import tls from 'node:tls'
import type { SqlConnectionInput } from '@shared/analysisData'
import { AnalysisError } from './errors'

export type PostgresField = {
  name: string
  typeOid: number
  typeName: string
}

export type PostgresQueryResult = {
  fields: PostgresField[]
  rows: (string | null)[][]
  commandTag: string
}

const PG_OID_NAMES: Record<number, string> = {
  16: 'BOOL',
  17: 'BYTEA',
  20: 'INT8',
  21: 'INT2',
  23: 'INT4',
  25: 'TEXT',
  114: 'JSON',
  700: 'FLOAT4',
  701: 'FLOAT8',
  1042: 'BPCHAR',
  1043: 'VARCHAR',
  1082: 'DATE',
  1083: 'TIME',
  1114: 'TIMESTAMP',
  1184: 'TIMESTAMPTZ',
  1700: 'NUMERIC',
  2950: 'UUID',
  3802: 'JSONB'
}

export function pgTypeName(oid: number): string {
  return PG_OID_NAMES[oid] ?? `OID_${oid}`
}

export function pgFailure(error: unknown): AnalysisError {
  if (error instanceof AnalysisError) return error
  const sqlState = (error as { sqlState?: string })?.sqlState
  if (sqlState) {
    if (sqlState === '28P01' || sqlState === '28000') return new AnalysisError('SQL_AUTH_FAILED')
    if (sqlState === '3D000' || sqlState === '42501' || sqlState === '3F000')
      return new AnalysisError('SQL_DATABASE')
    if (sqlState === '57014') return new AnalysisError('SQL_TIMEOUT')
    if (sqlState === '25006') return new AnalysisError('SQL_READ_ONLY')
    return new AnalysisError('SQL_QUERY_FAILED')
  }
  const code = (error as { code?: string })?.code
  if (['ETIMEDOUT'].includes(code ?? '')) return new AnalysisError('SQL_TIMEOUT')
  if (
    [
      'ECONNREFUSED',
      'ENOTFOUND',
      'ECONNRESET',
      'EPIPE',
      'ERR_TLS_CERT_ALTNAME_INVALID',
      'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
      'DEPTH_ZERO_SELF_SIGNED_CERT',
      'SELF_SIGNED_CERT_IN_CHAIN'
    ].includes(code ?? '')
  )
    return new AnalysisError('SQL_CONNECT_FAILED')
  return new AnalysisError('SQL_QUERY_FAILED')
}

function encodeCString(value: string): Buffer {
  return Buffer.concat([Buffer.from(value, 'utf8'), Buffer.from([0])])
}

function buildStartupMessage(params: Record<string, string>): Buffer {
  const parts: Buffer[] = [Buffer.alloc(4)]
  parts[0].writeInt32BE(196608, 0) // Protocol version 3.0
  for (const [key, value] of Object.entries(params)) {
    parts.push(encodeCString(key), encodeCString(value))
  }
  parts.push(Buffer.from([0]))
  const body = Buffer.concat(parts)
  const header = Buffer.alloc(4)
  header.writeInt32BE(body.length + 4, 0)
  return Buffer.concat([header, body])
}

function buildTaggedMessage(tag: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(5)
  header.writeUInt8(tag.charCodeAt(0), 0)
  header.writeInt32BE(payload.length + 4, 1)
  return Buffer.concat([header, payload])
}

function parseErrorFields(payload: Buffer): { sqlState?: string; message: string } {
  let offset = 0
  let sqlState: string | undefined
  let message = 'PostgreSQL error'
  while (offset < payload.length) {
    const fieldType = payload[offset++]
    if (fieldType === 0) break
    const end = payload.indexOf(0, offset)
    if (end < 0) break
    const value = payload.subarray(offset, end).toString('utf8')
    offset = end + 1
    if (fieldType === 0x43)
      sqlState = value // 'C'
    else if (fieldType === 0x4d) message = value // 'M'
  }
  return { sqlState, message }
}

function pgError(payload: Buffer): Error & { sqlState?: string } {
  const { sqlState, message } = parseErrorFields(payload)
  const err = new Error(message) as Error & { sqlState?: string }
  err.sqlState = sqlState
  return err
}

function xorBuffers(a: Buffer, b: Buffer): Buffer {
  const out = Buffer.allocUnsafe(a.length)
  for (let i = 0; i < a.length; i++) out[i] = a[i] ^ b[i]
  return out
}

function parseScramAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  for (const part of raw.split(',')) {
    const eq = part.indexOf('=')
    if (eq > 0) attrs[part.slice(0, eq)] = part.slice(eq + 1)
  }
  return attrs
}

type BackendMessage = { type: string; payload: Buffer }

class MessageReader {
  private buffer: Buffer = Buffer.alloc(0)
  private queue: BackendMessage[] = []
  private waiters: Array<{
    resolve: (msg: BackendMessage) => void
    reject: (error: unknown) => void
  }> = []
  private fatal: unknown = null

  attach(socket: net.Socket) {
    socket.on('data', (chunk: Buffer) => {
      if (this.fatal) return
      this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk
      this.drain()
    })
    socket.on('error', (error) => this.fail(error))
    socket.on('close', () =>
      this.fail(Object.assign(new Error('Connection closed'), { code: 'ECONNRESET' }))
    )
  }

  private drain() {
    while (this.buffer.length >= 5) {
      const type = String.fromCharCode(this.buffer[0])
      const length = this.buffer.readInt32BE(1)
      if (length < 4 || length > 32 * 1024 * 1024) {
        this.fail(new AnalysisError('SQL_LIMIT'))
        return
      }
      const total = 1 + length
      if (this.buffer.length < total) break
      const payload = Buffer.from(this.buffer.subarray(5, total))
      this.buffer = this.buffer.subarray(total)
      const waiter = this.waiters.shift()
      if (waiter) waiter.resolve({ type, payload })
      else this.queue.push({ type, payload })
    }
  }

  fail(error: unknown) {
    if (this.fatal) return
    this.fatal = error
    while (this.waiters.length) {
      this.waiters.shift()!.reject(error)
    }
  }

  next(): Promise<BackendMessage> {
    if (this.queue.length) return Promise.resolve(this.queue.shift()!)
    if (this.fatal) return Promise.reject(this.fatal)
    return new Promise((resolve, reject) => {
      this.waiters.push({ resolve, reject })
    })
  }
}

export class PostgresReadOnlyClient {
  private socket: net.Socket | null = null
  private reader = new MessageReader()
  private backendPid = 0
  private backendSecret = 0
  private closed = false

  constructor(private readonly config: SqlConnectionInput) {}

  async connect(signal: AbortSignal): Promise<void> {
    if (signal.aborted) throw signal.reason
    const rawSocket = await new Promise<net.Socket>((resolve, reject) => {
      const sock = net.createConnection({
        host: this.config.host,
        port: this.config.port
      })
      const timer = setTimeout(() => {
        sock.destroy()
        reject(Object.assign(new Error('Connection timed out'), { code: 'ETIMEDOUT' }))
      }, 10000)
      const onAbort = () => {
        clearTimeout(timer)
        sock.destroy()
        reject(signal.reason ?? new AnalysisError('SQL_CANCELLED'))
      }
      signal.addEventListener('abort', onAbort, { once: true })
      sock.once('connect', () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        resolve(sock)
      })
      sock.once('error', (error) => {
        clearTimeout(timer)
        signal.removeEventListener('abort', onAbort)
        reject(error)
      })
    })

    let activeSocket: net.Socket = rawSocket
    if (this.config.tls) {
      const sslReq = Buffer.alloc(8)
      sslReq.writeInt32BE(8, 0)
      sslReq.writeInt32BE(80877103, 4) // SSLRequest code
      const reply = await new Promise<number>((resolve, reject) => {
        const onAbort = () => {
          cleanup()
          rawSocket.destroy()
          reject(signal.reason ?? new AnalysisError('SQL_CANCELLED'))
        }
        const onData = (chunk: Buffer) => {
          cleanup()
          resolve(chunk[0])
        }
        const onError = (error: unknown) => {
          cleanup()
          reject(error)
        }
        const onClose = () => {
          cleanup()
          reject(Object.assign(new Error('TLS handshake closed'), { code: 'ECONNRESET' }))
        }
        const cleanup = () => {
          signal.removeEventListener('abort', onAbort)
          rawSocket.off('data', onData)
          rawSocket.off('error', onError)
          rawSocket.off('close', onClose)
        }
        signal.addEventListener('abort', onAbort, { once: true })
        rawSocket.once('data', onData)
        rawSocket.once('error', onError)
        rawSocket.once('close', onClose)
        if (signal.aborted) {
          onAbort()
          return
        }
        rawSocket.write(sslReq)
      })
      if (reply !== 0x53) {
        // Server does not support SSL ('N')
        rawSocket.destroy()
        throw new AnalysisError('SQL_CONNECT_FAILED')
      }
      activeSocket = await new Promise<tls.TLSSocket>((resolve, reject) => {
        const tlsSock = tls.connect(
          {
            socket: rawSocket,
            servername: net.isIP(this.config.host) ? undefined : this.config.host,
            rejectUnauthorized: true
          },
          () => {
            signal.removeEventListener('abort', onAbort)
            resolve(tlsSock)
          }
        )
        const onAbort = () => {
          tlsSock.destroy()
          reject(signal.reason ?? new AnalysisError('SQL_CANCELLED'))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        tlsSock.once('error', (error) => {
          signal.removeEventListener('abort', onAbort)
          reject(error)
        })
        if (signal.aborted) onAbort()
      })
    }

    this.socket = activeSocket
    this.reader.attach(activeSocket)

    const startup = buildStartupMessage({
      user: this.config.user,
      database: this.config.database,
      client_encoding: 'UTF8',
      application_name: 'semapath-replica'
    })
    activeSocket.write(startup)

    let scramState: {
      clientNonce: string
      clientFirstBare: string
      serverSignature?: Buffer
    } | null = null

    while (true) {
      if (signal.aborted) throw signal.reason
      const msg = await this.reader.next()
      if (msg.type === 'E') throw pgFailure(pgError(msg.payload))
      if (msg.type === 'R') {
        const authCode = msg.payload.readInt32BE(0)
        if (authCode === 0) continue // AuthenticationOk
        if (authCode === 3) {
          // Cleartext password
          activeSocket.write(buildTaggedMessage('p', encodeCString(this.config.password ?? '')))
          continue
        }
        if (authCode === 5) {
          // MD5 password
          const salt = msg.payload.subarray(4, 8)
          const inner = createHash('md5')
            .update((this.config.password ?? '') + this.config.user, 'utf8')
            .digest('hex')
          const outer = createHash('md5')
            .update(Buffer.concat([Buffer.from(inner, 'utf8'), salt]))
            .digest('hex')
          activeSocket.write(buildTaggedMessage('p', encodeCString('md5' + outer)))
          continue
        }
        if (authCode === 10) {
          // AuthenticationSASL
          const mechanisms = msg.payload.subarray(4).toString('utf8').split('\0').filter(Boolean)
          if (!mechanisms.includes('SCRAM-SHA-256')) {
            throw new AnalysisError('SQL_AUTH_FAILED')
          }
          const clientNonce = randomBytes(18).toString('base64')
          const clientFirstBare = `n=,r=${clientNonce}`
          const clientFirst = `n,,${clientFirstBare}`
          scramState = { clientNonce, clientFirstBare }
          const mechBuf = encodeCString('SCRAM-SHA-256')
          const dataBuf = Buffer.from(clientFirst, 'utf8')
          const lenBuf = Buffer.alloc(4)
          lenBuf.writeInt32BE(dataBuf.length, 0)
          activeSocket.write(buildTaggedMessage('p', Buffer.concat([mechBuf, lenBuf, dataBuf])))
          continue
        }
        if (authCode === 11 && scramState) {
          // AuthenticationSASLContinue
          const serverFirst = msg.payload.subarray(4).toString('utf8')
          const attrs = parseScramAttrs(serverFirst)
          const serverNonce = attrs.r ?? ''
          const salt = Buffer.from(attrs.s ?? '', 'base64')
          const iterations = Number(attrs.i ?? '0')
          if (
            !serverNonce.startsWith(scramState.clientNonce) ||
            !salt.length ||
            !Number.isInteger(iterations) ||
            iterations < 1 ||
            iterations > 1_000_000
          ) {
            throw new AnalysisError('SQL_AUTH_FAILED')
          }
          const saltedPassword = pbkdf2Sync(
            this.config.password ?? '',
            salt,
            iterations,
            32,
            'sha256'
          )
          const clientKey = createHmac('sha256', saltedPassword).update('Client Key').digest()
          const storedKey = createHash('sha256').update(clientKey).digest()
          const clientFinalWithoutProof = `c=biws,r=${serverNonce}`
          const authMessage = `${scramState.clientFirstBare},${serverFirst},${clientFinalWithoutProof}`
          const clientSignature = createHmac('sha256', storedKey).update(authMessage).digest()
          const clientProof = xorBuffers(clientKey, clientSignature).toString('base64')
          const serverKey = createHmac('sha256', saltedPassword).update('Server Key').digest()
          scramState.serverSignature = createHmac('sha256', serverKey).update(authMessage).digest()
          const clientFinal = `${clientFinalWithoutProof},p=${clientProof}`
          activeSocket.write(buildTaggedMessage('p', Buffer.from(clientFinal, 'utf8')))
          continue
        }
        if (authCode === 12 && scramState) {
          // AuthenticationSASLFinal
          const serverFinal = msg.payload.subarray(4).toString('utf8')
          const attrs = parseScramAttrs(serverFinal)
          if (
            !scramState.serverSignature ||
            !attrs.v ||
            !Buffer.from(attrs.v, 'base64').equals(scramState.serverSignature)
          ) {
            throw new AnalysisError('SQL_AUTH_FAILED')
          }
          continue
        }
        throw new AnalysisError('SQL_AUTH_FAILED')
      }
      if (msg.type === 'K' && msg.payload.length >= 8) {
        this.backendPid = msg.payload.readInt32BE(0)
        this.backendSecret = msg.payload.readInt32BE(4)
        continue
      }
      if (msg.type === 'Z') {
        break
      }
    }
  }

  async query(sql: string, signal: AbortSignal, maxRows = 5000): Promise<PostgresQueryResult> {
    if (!this.socket || this.closed) throw new AnalysisError('SQL_CONNECT_FAILED')
    if (signal.aborted) throw signal.reason
    this.socket.write(buildTaggedMessage('Q', encodeCString(sql)))

    let fields: PostgresField[] = []
    const rows: (string | null)[][] = []
    let bytes = 0
    let commandTag = ''
    let queryError: (Error & { sqlState?: string }) | null = null

    while (true) {
      if (signal.aborted) throw signal.reason
      const msg = await this.reader.next()
      if (msg.type === 'T') {
        const count = msg.payload.readInt16BE(0)
        if (count > 40) {
          this.destroy()
          throw new AnalysisError('SQL_LIMIT')
        }
        fields = []
        let offset = 2
        for (let i = 0; i < count; i++) {
          const nameEnd = msg.payload.indexOf(0, offset)
          if (nameEnd < 0 || nameEnd + 19 > msg.payload.length) {
            throw new AnalysisError('SQL_QUERY_FAILED')
          }
          const name = msg.payload.subarray(offset, nameEnd).toString('utf8')
          const typeOid = msg.payload.readInt32BE(nameEnd + 7)
          fields.push({ name, typeOid, typeName: pgTypeName(typeOid) })
          offset = nameEnd + 19
        }
      } else if (msg.type === 'D') {
        const colCount = msg.payload.readInt16BE(0)
        if (colCount > 40 || rows.length >= maxRows) {
          this.destroy()
          throw new AnalysisError('SQL_LIMIT')
        }
        const row: (string | null)[] = []
        let offset = 2
        for (let i = 0; i < colCount; i++) {
          const len = msg.payload.readInt32BE(offset)
          offset += 4
          if (len === -1) {
            row.push(null)
          } else {
            row.push(msg.payload.subarray(offset, offset + len).toString('utf8'))
            offset += len
          }
        }
        bytes += Buffer.byteLength(JSON.stringify(row), 'utf8')
        if (bytes > 4 * 1024 * 1024) {
          this.destroy()
          throw new AnalysisError('SQL_LIMIT')
        }
        rows.push(row)
      } else if (msg.type === 'C') {
        commandTag = msg.payload.subarray(0, Math.max(0, msg.payload.length - 1)).toString('utf8')
      } else if (msg.type === 'E') {
        queryError = pgError(msg.payload)
      } else if (msg.type === 'Z') {
        if (queryError) throw pgFailure(queryError)
        return { fields, rows, commandTag }
      }
    }
  }

  sendCancelRequest(): void {
    if (!this.backendPid || !this.backendSecret) return
    try {
      const cancelSock = net.createConnection({
        host: this.config.host,
        port: this.config.port
      })
      cancelSock.on('error', () => {})
      cancelSock.once('connect', () => {
        const buf = Buffer.alloc(16)
        buf.writeInt32BE(16, 0)
        buf.writeInt32BE(80877102, 4) // CancelRequest code
        buf.writeInt32BE(this.backendPid, 8)
        buf.writeInt32BE(this.backendSecret, 12)
        cancelSock.end(buf)
      })
      cancelSock.setTimeout(2000, () => cancelSock.destroy())
    } catch {
      // Best-effort backend cancel.
    }
  }

  destroy(): void {
    if (this.closed) return
    this.closed = true
    if (this.socket && !this.socket.destroyed) {
      try {
        this.socket.write(buildTaggedMessage('X', Buffer.alloc(0)))
      } catch {
        // Ignore terminate write failure on closing socket.
      }
      this.socket.destroy()
    }
    this.socket = null
  }
}
