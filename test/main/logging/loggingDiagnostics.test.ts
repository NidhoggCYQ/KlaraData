import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'

vi.unmock('fs')
vi.unmock('path')

import { LoggingService } from '@/app/logging'
import { MainJsonlPersistence } from '@/logging/mainJsonlPersistence'
import { MainLogger } from '@/logging/mainLogger'

function createStubSettings(values: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(values))
  return {
    get: <T>(key: string) => store.get(key) as T | undefined,
    set: (key: string, value: unknown) => {
      store.set(key, value)
    }
  }
}

describe('LoggingService.getDiagnostics', () => {
  it('reports empty isolated profile before log files are created', async () => {
    const profile = await mkdtemp(path.join(tmpdir(), 'semapath-log-diag-empty-'))
    try {
      const service = new LoggingService(
        createStubSettings({ loggingEnabled: false, privacyModeEnabled: true }) as never,
        vi.fn(),
        vi.fn(),
        vi.fn(),
        {
          getUserDataPath: () => profile,
          isPrivacyModeEnabled: () => true
        }
      )

      const diagnostics = service.getDiagnostics()
      expect(diagnostics.isolatedProfile).toBe(true)
      expect(diagnostics.logsDirExists).toBe(false)
      expect(diagnostics.privacyModeEnabled).toBe(true)
      expect(diagnostics.loggingEnabled).toBe(false)
      expect(diagnostics.auditStatus).toBe('empty')
      expect(diagnostics.redactionPolicy).toBe('strict-allowlist-v1')
      expect(diagnostics.userDataDir).toBe(path.resolve(profile))
      expect(diagnostics.logsDir).toBe(path.join(path.resolve(profile), 'logs'))
      expect(diagnostics.files.every((file) => !file.exists && file.lineCount === 0)).toBe(true)
    } finally {
      await rm(profile, { recursive: true, force: true })
    }
  })

  it('reports clean status when main.jsonl only contains valid v1 allowlist records', async () => {
    const profile = await mkdtemp(path.join(tmpdir(), 'semapath-log-diag-clean-'))
    try {
      const persistence = new MainJsonlPersistence({
        getUserDataPath: () => profile
      })
      const logger = new MainLogger({
        persistence,
        appVersion: '0.1.0-beta.1',
        processInstanceId: 'proc-diag-test'
      })
      logger.setPersistenceEnabled(true)
      logger.emit('app.startup.started', {
        startupRunId: 'run-1',
        argumentCount: 1,
        deepLinkPresent: false
      })
      logger.emit('app.shutdown.terminal', {
        outcome: 'completed',
        durationMs: 42
      })
      logger.setPersistenceEnabled(false)

      const service = new LoggingService(
        createStubSettings({ loggingEnabled: true }) as never,
        vi.fn(),
        vi.fn(),
        vi.fn(),
        {
          getUserDataPath: () => profile,
          isPrivacyModeEnabled: () => false
        }
      )

      const diagnostics = service.getDiagnostics()
      expect(diagnostics.isolatedProfile).toBe(true)
      expect(diagnostics.logsDirExists).toBe(true)
      expect(diagnostics.auditStatus).toBe('clean')
      const mainFile = diagnostics.files.find((file) => file.name === 'main.jsonl')!
      expect(mainFile.exists).toBe(true)
      expect(mainFile.lineCount).toBe(2)
      expect(mainFile.validRecordCount).toBe(2)
      expect(mainFile.invalidLineCount).toBe(0)
      expect(mainFile.sensitivePatternHits).toBe(0)
    } finally {
      await rm(profile, { recursive: true, force: true })
    }
  })

  it('flags invalid lines and unmasked credentials as attention without leaking raw log text', async () => {
    const profile = await mkdtemp(path.join(tmpdir(), 'semapath-log-diag-attention-'))
    const secretToken = 'sk-live-supersecret1234567890'
    try {
      const logsDir = path.join(profile, 'logs')
      await mkdir(logsDir, { recursive: true })
      await writeFile(
        path.join(logsDir, 'main.jsonl'),
        [
          `{"v":1,"event":"invalid.event","authorization":"Bearer ${secretToken}"}`,
          'not-json-at-all'
        ].join('\n') + '\n',
        'utf8'
      )

      const service = new LoggingService(
        createStubSettings({ loggingEnabled: true }) as never,
        vi.fn(),
        vi.fn(),
        vi.fn(),
        {
          getUserDataPath: () => profile,
          isPrivacyModeEnabled: () => false
        }
      )

      const diagnostics = service.getDiagnostics()
      expect(diagnostics.auditStatus).toBe('attention')
      const mainFile = diagnostics.files.find((file) => file.name === 'main.jsonl')!
      expect(mainFile.lineCount).toBe(2)
      expect(mainFile.validRecordCount).toBe(0)
      expect(mainFile.invalidLineCount).toBe(2)
      expect(mainFile.sensitivePatternHits).toBe(1)
      expect(JSON.stringify(diagnostics)).not.toContain(secretToken)
    } finally {
      await rm(profile, { recursive: true, force: true })
    }
  })
})
