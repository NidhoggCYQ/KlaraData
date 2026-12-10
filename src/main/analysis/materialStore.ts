import { createHash, randomUUID } from 'node:crypto'
import { lstat, mkdir, open, realpath, rename, unlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { z } from 'zod'
import {
  ANALYSIS_MATERIAL_LIMIT,
  ANALYSIS_MATERIAL_MAX_BYTES,
  ANALYSIS_MATERIAL_TEXT_MAX_BYTES,
  AnalysisMaterialKindSchema,
  AnalysisMaterialSchema,
  type AnalysisMaterial,
  type AnalysisMaterialPreview,
  type AnalysisMaterialSearchMatch,
  type AnalysisMaterialSearchResult
} from '@shared/analysisMaterial'
import { AnalysisError } from './errors'

const uuid = z.string().uuid()
const previewLimit = 120000
const snippetMaxLength = 220
const snippetLeadChars = 48
const snippetTailChars = 140
const hash = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

function countOccurrences(haystackLower: string, needleLower: string): number {
  if (!needleLower) return 0
  let count = 0
  let offset = 0
  while (offset <= haystackLower.length - needleLower.length) {
    const found = haystackLower.indexOf(needleLower, offset)
    if (found < 0) break
    count += 1
    offset = found + needleLower.length
  }
  return count
}

function buildSnippet(text: string, tokens: string[]): string | null {
  const lower = text.toLocaleLowerCase()
  let firstIndex = -1
  for (const token of tokens) {
    const index = lower.indexOf(token)
    if (index >= 0 && (firstIndex < 0 || index < firstIndex)) {
      firstIndex = index
    }
  }
  if (firstIndex < 0) return null
  const start = Math.max(0, firstIndex - snippetLeadChars)
  const end = Math.min(text.length, firstIndex + snippetTailChars)
  const normalized = text.slice(start, end).replace(/\s+/gu, ' ').trim()
  if (!normalized) return null
  const prefix = start > 0 ? '…' : ''
  const suffix = end < text.length ? '…' : ''
  const combined = `${prefix}${normalized}${suffix}`
  return combined.length > snippetMaxLength
    ? combined.slice(0, snippetMaxLength - 1).trimEnd() + '…'
    : combined
}
export const analysisMaterialEntry = (taskId: string, id: string) =>
  'analysis-materials/' + uuid.parse(taskId) + '/' + uuid.parse(id) + '.bin'
export const analysisMaterialPath = (profile: string, taskId: string, id: string) =>
  path.join(profile, ...analysisMaterialEntry(taskId, id).split('/'))

function decodeText(bytes: Buffer) {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    throw new AnalysisError('MATERIAL_FORMAT')
  }
  // eslint-disable-next-line no-control-regex -- Reject binary control codes while keeping text line breaks and tabs.
  if (!text.trim() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text))
    throw new AnalysisError('MATERIAL_FORMAT')
  return text
}
function verifyFormat(data: Buffer, kind: AnalysisMaterial['kind']) {
  if (kind !== 'pdf') {
    if (data.byteLength > ANALYSIS_MATERIAL_TEXT_MAX_BYTES)
      throw new AnalysisError('MATERIAL_LIMIT')
    decodeText(data)
    return
  }
  if (
    !/^%PDF-[12]\.[0-9]/.test(data.subarray(0, 8).toString('ascii')) ||
    !data.subarray(-4096).includes('%%EOF')
  )
    throw new AnalysisError('MATERIAL_FORMAT')
}
type Fingerprint = { dev: number; ino: number; size: number }

async function readBounded(
  file: string,
  limit: number,
  expected?: Fingerprint,
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  const handle = await open(file, 'r')
  try {
    const opened = await handle.stat()
    if (!opened.isFile()) throw new AnalysisError('MATERIAL_UNREADABLE')
    if (opened.size > limit) throw new AnalysisError('MATERIAL_LIMIT')
    if (
      expected &&
      (expected.ino !== opened.ino || expected.dev !== opened.dev || expected.size !== opened.size)
    )
      throw new AnalysisError('MATERIAL_CHANGED')
    const bytes = Buffer.alloc(opened.size + 1)
    let offset = 0
    while (offset < bytes.length) {
      signal?.throwIfAborted()
      const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset)
      if (!bytesRead) break
      offset += bytesRead
    }
    signal?.throwIfAborted()
    if (offset !== opened.size) throw new AnalysisError('MATERIAL_CHANGED')
    return bytes.subarray(0, offset)
  } finally {
    await handle.close()
  }
}

export class AnalysisMaterialStore {
  constructor(private readonly profile: string) {}

  private async pathFor(taskId: string, id: string, parent: boolean) {
    const entry = analysisMaterialEntry(taskId, id)
    const file = analysisMaterialPath(this.profile, taskId, id)
    const profile = await realpath(this.profile)
    const expected = parent ? path.dirname(file) : file
    // Validate both the root and task subdirectory before the first write.
    if (parent) {
      const root = path.join(this.profile, 'analysis-materials')
      for (const folder of [root, expected]) {
        await mkdir(folder, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error
        })
        const actual = await realpath(folder)
        const equivalent = path.join(profile, path.relative(this.profile, folder))
        if (path.relative(equivalent, actual) || !(await lstat(folder)).isDirectory())
          throw new AnalysisError('MATERIAL_UNREADABLE')
      }
    } else if (
      path
        .relative(profile, await realpath(file))
        .split(path.sep)
        .join('/') !== entry
    ) {
      throw new AnalysisError('MATERIAL_UNREADABLE')
    }
    return file
  }

  async prepare(file: string) {
    const name = path.basename(file)
    const kind = AnalysisMaterialKindSchema.safeParse(path.extname(name).slice(1).toLowerCase())
    if (!kind.success) throw new AnalysisError('MATERIAL_TYPE')
    const data = await readBounded(
      file,
      kind.data === 'pdf' ? ANALYSIS_MATERIAL_MAX_BYTES : ANALYSIS_MATERIAL_TEXT_MAX_BYTES
    ).catch((error: unknown) => {
      if (error instanceof AnalysisError) throw error
      throw new AnalysisError('MATERIAL_UNREADABLE')
    })
    verifyFormat(data, kind.data)
    const parsed = AnalysisMaterialSchema.safeParse({
      id: randomUUID(),
      name,
      kind: kind.data,
      sha256: hash(data),
      bytes: data.length,
      createdAt: new Date().toISOString()
    })
    if (!parsed.success) {
      throw new AnalysisError('MATERIAL_FORMAT')
    }
    return { material: parsed.data, data }
  }

  async store(taskId: string, entry: Awaited<ReturnType<AnalysisMaterialStore['prepare']>>) {
    const file = await this.pathFor(taskId, entry.material.id, true)
    const handle = await open(file, 'wx', 0o600)
    try {
      try {
        await handle.writeFile(entry.data)
      } finally {
        await handle.close()
      }
    } catch (error) {
      await unlink(file).catch(() => {})
      throw error
    }
  }

  async read(taskId: string, material: AnalysisMaterial, signal?: AbortSignal) {
    try {
      const file = await this.pathFor(taskId, material.id, false)
      const info = await lstat(file)
      if (!info.isFile()) throw new AnalysisError('MATERIAL_UNREADABLE')
      if (info.size !== material.bytes) throw new AnalysisError('MATERIAL_CHANGED')
      const data = await readBounded(file, ANALYSIS_MATERIAL_MAX_BYTES, info, signal)
      if (hash(data) !== material.sha256) throw new AnalysisError('MATERIAL_CHANGED')
      verifyFormat(data, material.kind)
      return data
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof AnalysisError) throw error
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        throw new AnalysisError('MATERIAL_MISSING')
      throw new AnalysisError('MATERIAL_UNREADABLE')
    }
  }

  async preview(taskId: string, material: AnalysisMaterial): Promise<AnalysisMaterialPreview> {
    const data = await this.read(taskId, material)
    const text = material.kind === 'pdf' ? null : decodeText(data)
    return {
      material,
      text: text?.slice(0, previewLimit) ?? null,
      truncated: (text?.length ?? 0) > previewLimit
    }
  }

  async search(
    taskId: string,
    materials: readonly AnalysisMaterial[],
    rawQuery: string,
    limit = 20,
    signal?: AbortSignal
  ): Promise<AnalysisMaterialSearchResult> {
    const query = rawQuery.trim()
    const tokens = Array.from(new Set(query.toLocaleLowerCase().split(/\s+/u).filter(Boolean)))
    const safeLimit = Math.max(1, Math.min(Math.trunc(limit) || 20, ANALYSIS_MATERIAL_LIMIT))
    if (!tokens.length) {
      return {
        query,
        searchedCount: materials.length,
        skippedPdfCount: 0,
        skippedUnreadableCount: 0,
        matches: []
      }
    }
    const matches: AnalysisMaterialSearchMatch[] = []
    let skippedPdfCount = 0
    let skippedUnreadableCount = 0

    for (const material of materials) {
      signal?.throwIfAborted()
      let data: Buffer
      try {
        data = await this.read(taskId, material, signal)
      } catch {
        signal?.throwIfAborted()
        skippedUnreadableCount += 1
        continue
      }

      const nameLower = material.name.toLocaleLowerCase()
      const text = material.kind === 'pdf' ? null : decodeText(data)
      const textLower = text ? text.toLocaleLowerCase() : ''

      let allMatched = true
      let nameHits = 0
      let contentHits = 0
      for (const token of tokens) {
        const inName = countOccurrences(nameLower, token)
        const inContent = textLower ? countOccurrences(textLower, token) : 0
        if (inName === 0 && inContent === 0) {
          allMatched = false
          break
        }
        nameHits += inName
        contentHits += inContent
      }

      if (!allMatched) {
        if (material.kind === 'pdf') skippedPdfCount += 1
        continue
      }

      const matchedIn: AnalysisMaterialSearchMatch['matchedIn'] =
        nameHits > 0 && contentHits > 0 ? 'both' : contentHits > 0 ? 'content' : 'name'
      matches.push({
        material,
        matchedIn,
        matchCount: nameHits + contentHits,
        snippet: text && contentHits > 0 ? buildSnippet(text, tokens) : null
      })
    }

    matches.sort(
      (left, right) =>
        right.matchCount - left.matchCount ||
        right.material.createdAt.localeCompare(left.material.createdAt) ||
        left.material.id.localeCompare(right.material.id)
    )

    return {
      query,
      searchedCount: materials.length,
      skippedPdfCount,
      skippedUnreadableCount,
      matches: matches.slice(0, safeLimit)
    }
  }

  async discard(taskId: string, id: string) {
    try {
      const file = await this.pathFor(taskId, id, false)
      await unlink(file)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    }
  }

  async saveCopy(destination: string, data: Buffer) {
    const temporary = path.join(
      path.dirname(destination),
      '.semapath-material-' + randomUUID() + '.tmp'
    )
    try {
      await writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
      await rename(temporary, destination)
    } catch {
      throw new AnalysisError('MATERIAL_SAVE')
    } finally {
      await unlink(temporary).catch(() => {})
    }
  }
}
