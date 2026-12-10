import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    getPath: vi.fn((key: string) =>
      key === 'temp' ? os.tmpdir() : path.join(os.tmpdir(), 'deepchat-test-user-data')
    )
  },
  clipboard: { readText: vi.fn(), writeText: vi.fn() },
  dialog: { showSaveDialog: vi.fn() },
  nativeImage: { createFromBuffer: vi.fn() },
  net: { fetch: vi.fn() }
}))

import { FileService } from '../../../src/main/file'
import { AnalysisMaterialStore } from '../../../src/main/analysis/materialStore'
import { AnalysisError } from '../../../src/main/analysis/errors'
import { AnalysisMaterialSchema } from '../../../src/shared/analysisMaterial'

describe('D14-B attachment & material boundaries', () => {
  const tempDirs: string[] = []

  afterEach(async () => {
    await Promise.all(tempDirs.map((dir) => fs.rm(dir, { recursive: true, force: true })))
    tempDirs.length = 0
  })

  async function createTempDir(): Promise<string> {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'semapath-d14b-file-'))
    tempDirs.push(dir)
    return dir
  }

  function createFileService(userDataDir: string, maxFileSize = 1024): FileService {
    const settingsStore = {
      getSetting: vi.fn((key: string) =>
        key === 'maxFileSize' ? Math.max(1, Math.ceil(maxFileSize / (1024 * 1024))) : undefined
      ),
      setSetting: vi.fn()
    } as any
    const service = new FileService(settingsStore, userDataDir)
    vi.spyOn(service as any, 'maxFileSize', 'get').mockReturnValue(maxFileSize)
    return service
  }

  it('rejects empty, oversized, unsupported, and corrupted PDF chat attachments with structured error codes', async () => {
    const dir = await createTempDir()
    const service = createFileService(dir, 64)

    const emptyPath = path.join(dir, 'empty.txt')
    await fs.writeFile(emptyPath, '')
    await expect(service.prepareFile(emptyPath, 'text/plain')).rejects.toThrow('[FILE_EMPTY]')

    const oversizedPath = path.join(dir, 'large.txt')
    await fs.writeFile(oversizedPath, 'a'.repeat(128))
    await expect(service.prepareFile(oversizedPath, 'text/plain')).rejects.toThrow(
      '[FILE_TOO_LARGE]'
    )

    const unsupportedPath = path.join(dir, 'payload.exe')
    await fs.writeFile(unsupportedPath, 'MZ')
    await expect(service.prepareFile(unsupportedPath, 'application/x-msdownload')).rejects.toThrow(
      '[FILE_UNSUPPORTED]'
    )

    const badPdfPath = path.join(dir, 'corrupted.pdf')
    await fs.writeFile(badPdfPath, 'NOT_A_REAL_PDF_HEADER')
    await expect(service.prepareFile(badPdfPath, 'application/pdf')).rejects.toThrow(
      '[FILE_CORRUPTED]'
    )

    const validTxtPath = path.join(dir, 'ok.txt')
    await fs.writeFile(validTxtPath, 'hello semapath')
    const prepared = await service.prepareFile(validTxtPath, 'text/plain')
    expect(prepared.content).toContain('hello semapath')
  })

  it('enforces size limits when writing pasted base64 images', async () => {
    const dir = await createTempDir()
    const service = createFileService(dir, 16)
    const oversizedBase64 = `data:image/png;base64,${Buffer.alloc(64, 1).toString('base64')}`

    await expect(
      service.writeImageBase64({ name: 'big.png', content: oversizedBase64 })
    ).rejects.toThrow('[FILE_TOO_LARGE]')
  })

  it('maps schema validation failures in AnalysisMaterialStore to MATERIAL_FORMAT instead of raw ZodError', async () => {
    const dir = await createTempDir()
    const store = new AnalysisMaterialStore(dir)
    const samplePath = path.join(dir, 'sample.txt')
    await fs.writeFile(samplePath, 'valid utf8 text', 'utf8')
    vi.spyOn(AnalysisMaterialSchema, 'safeParse').mockReturnValueOnce({
      success: false,
      error: new Error('schema invalid')
    } as any)

    await expect(store.prepare(samplePath)).rejects.toSatisfy(
      (error: unknown) => error instanceof AnalysisError && error.code === 'MATERIAL_FORMAT'
    )
  })
})
