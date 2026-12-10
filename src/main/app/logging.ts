import { app, shell } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { SettingsStore } from '@/config/settingsStore'
import { isValidMainLogRecordLine } from '@/logging/mainJsonlPersistence'
import type { DeepchatEventPublisher } from '@shared/contracts/events'
import type { LoggingDiagnostics, LoggingDiagnosticsFile } from '@shared/contracts/routes'

const MANAGED_LOG_FILES = ['main.jsonl', 'main.old.jsonl'] as const
const MAX_AUDIT_SCAN_BYTES = 2 * 1024 * 1024

// 检测日志中可能残留的明文凭据特征（排除已掩码的值，绝不回传任何日志原文）
const SENSITIVE_LOG_PATTERNS: readonly RegExp[] = [
  /\bBearer\s+(?!\*+)[A-Za-z0-9._~+/-]{12,}/i,
  /\b(?:sk|pk|rk)-(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\b/,
  /"(?:api[_-]?key|authorization|x-api-key|x-goog-api-key|access[_-]?token|secret[_-]?access[_-]?key|password)"\s*:\s*"(?![*]{3,})[^"]{8,}"/i,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/
]

function containsSensitivePattern(line: string): boolean {
  return SENSITIVE_LOG_PATTERNS.some((pattern) => pattern.test(line))
}

function isContainedPath(parentPath: string, childPath: string): boolean {
  const relative = path.relative(parentPath, childPath)
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

function inspectLogFile(
  logsDir: string,
  name: (typeof MANAGED_LOG_FILES)[number]
): LoggingDiagnosticsFile {
  const filePath = path.join(logsDir, name)
  let stat: fs.Stats
  try {
    stat = fs.lstatSync(filePath)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        name,
        exists: false,
        bytes: 0,
        lineCount: 0,
        validRecordCount: 0,
        invalidLineCount: 0,
        sensitivePatternHits: 0,
        truncated: false
      }
    }
    return {
      name,
      exists: true,
      bytes: 0,
      lineCount: 0,
      validRecordCount: 0,
      invalidLineCount: 1,
      sensitivePatternHits: 0,
      truncated: false
    }
  }

  if (stat.isSymbolicLink() || !stat.isFile()) {
    return {
      name,
      exists: true,
      bytes: Math.max(0, stat.size),
      lineCount: 0,
      validRecordCount: 0,
      invalidLineCount: 1,
      sensitivePatternHits: 0,
      truncated: false
    }
  }

  const totalBytes = Math.max(0, stat.size)
  if (totalBytes === 0) {
    return {
      name,
      exists: true,
      bytes: 0,
      lineCount: 0,
      validRecordCount: 0,
      invalidLineCount: 0,
      sensitivePatternHits: 0,
      truncated: false
    }
  }

  const truncated = totalBytes > MAX_AUDIT_SCAN_BYTES
  const readBytes = truncated ? MAX_AUDIT_SCAN_BYTES : totalBytes
  const startOffset = totalBytes - readBytes
  let rawText = ''
  try {
    const fd = fs.openSync(filePath, 'r')
    try {
      const buffer = Buffer.allocUnsafe(readBytes)
      let offset = 0
      while (offset < readBytes) {
        const n = fs.readSync(fd, buffer, offset, readBytes - offset, startOffset + offset)
        if (n <= 0) break
        offset += n
      }
      rawText = buffer.subarray(0, offset).toString('utf8')
    } finally {
      fs.closeSync(fd)
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {
        name,
        exists: false,
        bytes: 0,
        lineCount: 0,
        validRecordCount: 0,
        invalidLineCount: 0,
        sensitivePatternHits: 0,
        truncated: false
      }
    }
    return {
      name,
      exists: true,
      bytes: totalBytes,
      lineCount: 0,
      validRecordCount: 0,
      invalidLineCount: 1,
      sensitivePatternHits: 0,
      truncated
    }
  }

  let lines = rawText.split('\n')
  if (truncated && lines.length > 0) {
    // 尾部截断时丢弃可能被切断的首段残行
    lines = lines.slice(1)
  }

  let lineCount = 0
  let validRecordCount = 0
  let invalidLineCount = 0
  let sensitivePatternHits = 0

  for (const rawLine of lines) {
    const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine
    if (!line.trim()) continue
    lineCount += 1
    if (isValidMainLogRecordLine(line)) {
      validRecordCount += 1
    } else {
      invalidLineCount += 1
    }
    if (containsSensitivePattern(line)) {
      sensitivePatternHits += 1
    }
  }

  return {
    name,
    exists: true,
    bytes: totalBytes,
    lineCount,
    validRecordCount,
    invalidLineCount,
    sensitivePatternHits,
    truncated
  }
}

export interface LoggingServiceOptions {
  getUserDataPath?: () => string
  isPrivacyModeEnabled?: () => boolean
}

export class LoggingService {
  private readonly getUserDataPath: () => string
  private readonly isPrivacyModeEnabled: () => boolean

  constructor(
    private readonly settings: SettingsStore,
    private readonly restartApp: () => void,
    private readonly publishEvent: DeepchatEventPublisher,
    private readonly setMainPersistenceEnabled: (enabled: boolean) => void,
    options?: LoggingServiceOptions
  ) {
    this.getUserDataPath = options?.getUserDataPath ?? (() => app.getPath('userData'))
    this.isPrivacyModeEnabled =
      options?.isPrivacyModeEnabled ??
      (() => this.settings.get<boolean>('privacyModeEnabled') ?? false)
  }

  getEnabled(): boolean {
    return this.settings.get<boolean>('loggingEnabled') ?? false
  }

  setEnabled(enabled: boolean): void {
    const value = Boolean(enabled)
    this.settings.set('loggingEnabled', value)
    this.setMainPersistenceEnabled(value)
    this.publishEvent('settings.changed', {
      changedKeys: ['loggingEnabled'],
      version: Date.now(),
      values: { loggingEnabled: value }
    })
    setTimeout(() => this.restartApp(), 1000)
  }

  getDiagnostics(): LoggingDiagnostics {
    const userDataDir = path.resolve(this.getUserDataPath())
    const logsDir = path.join(userDataDir, 'logs')
    let logsDirExists = false
    let isolatedProfile = false

    try {
      const userDataStat = fs.lstatSync(userDataDir)
      if (!userDataStat.isSymbolicLink() && userDataStat.isDirectory()) {
        const realUserData = fs.realpathSync(userDataDir)
        try {
          const logsStat = fs.lstatSync(logsDir)
          if (!logsStat.isSymbolicLink() && logsStat.isDirectory()) {
            logsDirExists = true
            isolatedProfile = isContainedPath(realUserData, fs.realpathSync(logsDir))
          } else {
            logsDirExists = true
            isolatedProfile = false
          }
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
            logsDirExists = false
            isolatedProfile = true
          }
        }
      }
    } catch {
      isolatedProfile = false
    }

    const files: LoggingDiagnosticsFile[] =
      isolatedProfile && logsDirExists
        ? MANAGED_LOG_FILES.map((name) => inspectLogFile(logsDir, name))
        : MANAGED_LOG_FILES.map((name) => ({
            name,
            exists: false,
            bytes: 0,
            lineCount: 0,
            validRecordCount: 0,
            invalidLineCount: 0,
            sensitivePatternHits: 0,
            truncated: false
          }))

    const totalLines = files.reduce((sum, file) => sum + file.lineCount, 0)
    const hasInvalid = files.some((file) => file.invalidLineCount > 0)
    const hasSensitive = files.some((file) => file.sensitivePatternHits > 0)
    const auditStatus: LoggingDiagnostics['auditStatus'] =
      !isolatedProfile || hasInvalid || hasSensitive
        ? 'attention'
        : totalLines === 0
          ? 'empty'
          : 'clean'

    return {
      loggingEnabled: this.getEnabled(),
      privacyModeEnabled: this.isPrivacyModeEnabled(),
      userDataDir,
      logsDir,
      logsDirExists,
      isolatedProfile,
      redactionPolicy: 'strict-allowlist-v1',
      auditStatus,
      files,
      checkedAt: Date.now()
    }
  }

  async openFolder(): Promise<void> {
    const loggingFolderPath = path.join(this.getUserDataPath(), 'logs')
    if (!fs.existsSync(loggingFolderPath)) {
      fs.mkdirSync(loggingFolderPath, { recursive: true })
    }
    await shell.openPath(loggingFolderPath)
  }
}
