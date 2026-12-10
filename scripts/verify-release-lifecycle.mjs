import { createHash } from 'node:crypto'
import fs from 'node:fs/promises'
import path from 'node:path'
import { spawnSync } from 'node:child_process'

const projectRoot = path.resolve(import.meta.dirname, '..')
const defaultAppDir = path.resolve(projectRoot, '..', '..', '应用区', 'SemaPathReplica')

function parseArgs(argv) {
  let targetDir = defaultAppDir
  let jsonOut = ''
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--target' && argv[i + 1]) {
      targetDir = path.resolve(argv[++i])
    } else if (arg === '--json-out' && argv[i + 1]) {
      jsonOut = path.resolve(argv[++i])
    }
  }
  return { targetDir, jsonOut }
}

async function exists(filePath) {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}

async function sha256File(filePath) {
  const bytes = await fs.readFile(filePath)
  return createHash('sha256').update(bytes).digest('hex')
}

function checkAuthenticode(exePath) {
  if (process.platform !== 'win32') {
    return { checked: false, status: 'UnsupportedPlatform', signer: null }
  }
  const script = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; $sig = Get-AuthenticodeSignature -LiteralPath '${exePath.replaceAll("'", "''")}'; [pscustomobject]@{Status=$sig.Status.ToString(); StatusMessage=$sig.StatusMessage; Signer=if($sig.SignerCertificate){$sig.SignerCertificate.Subject}else{$null}} | ConvertTo-Json -Compress`
  const res = spawnSync('powershell.exe', ['-NoProfile', '-Command', script], {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 15000
  })
  if (res.status !== 0 || !res.stdout.trim()) {
    return { checked: false, status: 'ProbeFailed', signer: null }
  }
  try {
    const parsed = JSON.parse(res.stdout.trim())
    return {
      checked: true,
      status: parsed.Status ?? 'Unknown',
      statusMessage: parsed.StatusMessage ?? '',
      signer: parsed.Signer ?? null
    }
  } catch {
    return { checked: false, status: 'ParseFailed', signer: null }
  }
}

async function main() {
  const { targetDir, jsonOut } = parseArgs(process.argv.slice(2))
  const checks = []
  const record = (name, ok, detail) => {
    checks.push({ name, ok, detail })
  }

  const exePath = path.join(targetDir, 'SemaPathReplicaDev.exe')
  const manifestPath = path.join(targetDir, 'version-manifest.json')
  const appPkgPath = path.join(targetDir, 'resources', 'app', 'package.json')
  const mainEntryPath = path.join(targetDir, 'resources', 'app', 'out', 'main', 'index.js')
  const rendererEntryPath = path.join(targetDir, 'resources', 'app', 'out', 'renderer', 'index.html')
  const bundledNodePath = path.join(
    targetDir,
    'resources',
    'app.asar.unpacked',
    'runtime',
    'node',
    'node.exe'
  )
  const sqliteBinaryPath = path.join(
    targetDir,
    'resources',
    'app.asar.unpacked',
    'node_modules',
    'better-sqlite3-multiple-ciphers',
    'build',
    'Release',
    'better_sqlite3.node'
  )
  const powerBiBridgePath = path.join(
    targetDir,
    'resources',
    'powerbi-bridge',
    'SemaPath.PowerBiBridge.exe'
  )
  const feishuPluginPath = path.join(
    targetDir,
    'resources',
    'app.asar.unpacked',
    'plugins',
    'deepchat-plugin-feishu-0.1.0-beta.1-win32-x64.dcplugin'
  )

  const requiredFiles = [
    ['executable', exePath],
    ['version-manifest', manifestPath],
    ['app-package-json', appPkgPath],
    ['main-entry', mainEntryPath],
    ['renderer-entry', rendererEntryPath],
    ['bundled-node', bundledNodePath],
    ['sqlite-abi145-native', sqliteBinaryPath],
    ['powerbi-bridge-exe', powerBiBridgePath],
    ['official-feishu-plugin', feishuPluginPath]
  ]

  for (const [label, filePath] of requiredFiles) {
    const ok = await exists(filePath)
    record(`file:${label}`, ok, ok ? filePath : `Missing: ${filePath}`)
  }

  // 校验随包 Node 版本与指纹
  if (await exists(bundledNodePath)) {
    const nodeVer = spawnSync(bundledNodePath, ['--version'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000
    })
    const version = (nodeVer.stdout || '').trim()
    const digest = await sha256File(bundledNodePath)
    const expectedDigest = '9a4eb5f1c29c6a2e93852ead46b999e284a6a5ca8bab4d4e241d587d025a52de'
    record(
      'runtime:bundled-node-integrity',
      version === 'v24.18.0' && digest === expectedDigest,
      { version, sha256: digest }
    )
  }

  // 校验独立包身份与无开发源码/敏感凭据混入
  if (await exists(appPkgPath)) {
    const pkg = JSON.parse(await fs.readFile(appPkgPath, 'utf8'))
    record('identity:package-name', pkg.name === 'semapath-replica', {
      name: pkg.name,
      version: pkg.version
    })
  }
  const forbiddenLeaks = [
    path.join(targetDir, 'resources', 'app', 'src'),
    path.join(targetDir, 'resources', 'app', 'test'),
    path.join(targetDir, 'resources', 'app', '.env'),
    path.join(targetDir, 'resources', 'app', '.git')
  ]
  const foundLeaks = []
  for (const leak of forbiddenLeaks) {
    if (await exists(leak)) foundLeaks.push(leak)
  }
  record('hygiene:no-source-or-secrets-in-app', foundLeaks.length === 0, {
    foundLeaks
  })

  // 校验升级历史链（version-manifest.json）
  let manifest = null
  if (await exists(manifestPath)) {
    manifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
    const hasHistory =
      manifest?.mode === 'incremental-directory' &&
      Array.isArray(manifest?.history) &&
      manifest.history.length > 0 &&
      typeof manifest?.lastUpdate?.updatedAt === 'string'
    record('upgrade:manifest-history', hasHistory, {
      version: manifest?.version,
      lastUpdatedAt: manifest?.lastUpdate?.updatedAt,
      historyCount: manifest?.history?.length ?? 0
    })
  }

  // 校验工作区与发布区增量同步幂等性（dry-run 差异是否为 0）
  const dryRun = spawnSync(
    process.execPath,
    [path.join(projectRoot, 'scripts', 'update-replica-app.mjs'), '--skip-build', '--dry-run'],
    {
      cwd: projectRoot,
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30000
    }
  )
  const dryRunOut = (dryRun.stdout || '').trim()
  const syncedClean =
    dryRun.status === 0 && /updated=0\s*\|\s*deleted=0/.test(dryRunOut)
  record('upgrade:incremental-sync-clean', syncedClean, {
    exitCode: dryRun.status,
    output: dryRunOut
  })

  // 诚实记录 Authenticode 签名状态（未商业签名时不伪造通过，仅作透明披露）
  const signature = (await exists(exePath))
    ? checkAuthenticode(exePath)
    : { checked: false, status: 'MissingExecutable', signer: null }

  const failed = checks.filter((item) => !item.ok)
  const report = {
    checkedAt: new Date().toISOString(),
    targetDir,
    overallOk: failed.length === 0,
    passedCount: checks.length - failed.length,
    failedCount: failed.length,
    authenticode: signature,
    externalBoundariesPending: [
      'Clean Windows x64 VM fresh NSIS install/upgrade/uninstall & rollback acceptance',
      'Commercial Authenticode code-signing certificate & SmartScreen reputation',
      'Real LLM provider semantic acceptance (D04/D09) & real external MySQL/PBIX/Entra Power BI (D13)'
    ],
    checks
  }

  if (jsonOut) {
    await fs.mkdir(path.dirname(jsonOut), { recursive: true })
    await fs.writeFile(jsonOut, JSON.stringify(report, null, 2) + '\n', 'utf8')
  }

  console.log(JSON.stringify(report, null, 2))
  if (!report.overallOk) {
    process.exitCode = 1
  }
}

await main()
