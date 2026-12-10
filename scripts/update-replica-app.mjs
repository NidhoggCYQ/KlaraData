import fs from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'

const root = path.resolve(import.meta.dirname, '..')
const defaultTarget = path.resolve(root, '..', '..', '应用区', 'SemaPathReplica')

function parseArgs(argv) {
  const options = {
    scope: 'all',
    target: process.env.SEMAPATH_APP_DIR || defaultTarget,
    skipBuild: false,
    dryRun: false
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--scope' && argv[i + 1]) {
      options.scope = argv[++i]
    } else if (arg === '--target' && argv[i + 1]) {
      options.target = path.resolve(argv[++i])
    } else if (arg === '--skip-build') {
      options.skipBuild = true
    } else if (arg === '--dry-run') {
      options.dryRun = true
    } else if (arg === '--help' || arg === '-h') {
      console.log(
        [
          'Usage: node scripts/update-replica-app.mjs [options]',
          '  --scope all|ui|main|resources|powerbi   Incremental update scope (default: all)',
          '  --target <dir>                          Target app directory',
          '  --skip-build                            Sync existing build outputs without rebuilding',
          '  --dry-run                               Show changes without writing files'
        ].join('\n')
      )
      process.exit(0)
    } else {
      throw new Error(`Unknown option: ${arg}`)
    }
  }
  if (!['all', 'ui', 'main', 'resources', 'powerbi'].includes(options.scope)) {
    throw new Error(`Unsupported scope: ${options.scope}`)
  }
  return options
}

async function sha256File(filePath) {
  const bytes = await fs.readFile(filePath)
  return createHash('sha256').update(bytes).digest('hex')
}

function sha256Text(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

function ensureAppNotRunning() {
  if (process.platform !== 'win32') return
  const result = spawnSync(
    'tasklist.exe',
    ['/FI', 'IMAGENAME eq SemaPathReplicaDev.exe', '/FO', 'CSV', '/NH'],
    { encoding: 'utf8', timeout: 5000, windowsHide: true }
  )
  const output = (result.stdout || '').trim()
  if (output.toLowerCase().includes('semapathreplicadev.exe')) {
    throw new Error('应用区程序正在运行，请先关闭 SemaPath Replica 后再执行增量更新。')
  }
}

function runPnpm(args) {
  const cacheRoot = process.env.SEMAPATH_DEV_CACHE
  const pnpmEntry = cacheRoot
    ? path.join(cacheRoot, 'toolchains', 'pnpm-10.34.5', 'node_modules', 'pnpm', 'bin', 'pnpm.cjs')
    : null
  const result =
    pnpmEntry && existsSync(pnpmEntry)
      ? spawnSync(process.execPath, [pnpmEntry, ...args], {
          cwd: root,
          stdio: 'inherit',
          windowsHide: true
        })
      : spawnSync('pnpm', args, { cwd: root, stdio: 'inherit', shell: true, windowsHide: true })
  if (result.error || result.status !== 0) {
    throw new Error(`Build step failed: pnpm ${args.join(' ')}`)
  }
}

function runNodeScript(scriptArgs) {
  const result = spawnSync(process.execPath, scriptArgs, {
    cwd: root,
    stdio: 'inherit',
    windowsHide: true
  })
  if (result.error || result.status !== 0) {
    throw new Error(`Script step failed: node ${scriptArgs.join(' ')}`)
  }
}

function bundleOfficialPlugins() {
  runNodeScript([
    'scripts/plugin.mjs',
    'bundle',
    '--name',
    'feishu',
    '--platform',
    process.platform,
    '--arch',
    process.arch
  ])
}

async function listFilesRecursive(dir, base = dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await listFilesRecursive(full, base)))
    } else if (entry.isFile()) {
      files.push(path.relative(base, full))
    }
  }
  return files
}

async function runPool(items, concurrency, worker) {
  let index = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index++]
      await worker(current)
    }
  })
  await Promise.all(workers)
}

async function syncDirectory(srcDir, dstDir, stats, options = {}) {
  const { mirrorDelete = true, filter = () => true, dryRun = false, label = '' } = options
  if (!existsSync(srcDir)) return

  const srcFiles = (await listFilesRecursive(srcDir)).filter((rel) => filter(rel))
  const srcSet = new Set(srcFiles.map((rel) => rel.toLowerCase()))

  await runPool(srcFiles, 16, async (rel) => {
    const srcFile = path.join(srcDir, rel)
    const dstFile = path.join(dstDir, rel)
    const srcStat = await fs.stat(srcFile)
    let needsCopy = true
    if (existsSync(dstFile)) {
      const dstStat = await fs.stat(dstFile)
      if (srcStat.size === dstStat.size) {
        if (Math.abs(srcStat.mtimeMs - dstStat.mtimeMs) < 2) {
          needsCopy = false
        } else {
          const [srcHash, dstHash] = await Promise.all([sha256File(srcFile), sha256File(dstFile)])
          if (srcHash === dstHash) {
            needsCopy = false
            if (!dryRun) {
              await fs.utimes(dstFile, srcStat.atime, srcStat.mtime).catch(() => {})
            }
          }
        }
      }
    }
    if (!needsCopy) {
      stats.unchangedCount += 1
      return
    }
    if (!dryRun) {
      await fs.mkdir(path.dirname(dstFile), { recursive: true })
      await fs.copyFile(srcFile, dstFile)
      await fs.utimes(dstFile, srcStat.atime, srcStat.mtime).catch(() => {})
    }
    stats.copiedCount += 1
    stats.bytesWritten += srcStat.size
    if (stats.changedFiles.length < 40) {
      stats.changedFiles.push(`+ ${label ? `${label}/` : ''}${rel.replace(/\\/g, '/')}`)
    }
  })

  if (mirrorDelete && existsSync(dstDir)) {
    const dstFiles = (await listFilesRecursive(dstDir)).filter((rel) => filter(rel))
    for (const rel of dstFiles) {
      if (!srcSet.has(rel.toLowerCase())) {
        const dstFile = path.join(dstDir, rel)
        if (!dryRun) {
          await fs.rm(dstFile, { force: true })
        }
        stats.deletedCount += 1
        if (stats.changedFiles.length < 40) {
          stats.changedFiles.push(`- ${label ? `${label}/` : ''}${rel.replace(/\\/g, '/')}`)
        }
      }
    }
  }
}

async function syncSingleFile(srcFile, dstFile, stats, label, dryRun) {
  if (!existsSync(srcFile)) return
  let needsCopy = true
  if (existsSync(dstFile)) {
    const [srcHash, dstHash] = await Promise.all([sha256File(srcFile), sha256File(dstFile)])
    if (srcHash === dstHash) needsCopy = false
  }
  if (!needsCopy) {
    stats.unchangedCount += 1
    return
  }
  const srcStat = await fs.stat(srcFile)
  if (!dryRun) {
    await fs.mkdir(path.dirname(dstFile), { recursive: true })
    await fs.copyFile(srcFile, dstFile)
  }
  stats.copiedCount += 1
  stats.bytesWritten += srcStat.size
  if (stats.changedFiles.length < 40) {
    stats.changedFiles.push(`~ ${label}`)
  }
}

function getGitHead() {
  const result = spawnSync('git', ['rev-parse', '--short', 'HEAD'], {
    cwd: root,
    encoding: 'utf8'
  })
  return result.status === 0 ? result.stdout.trim() : 'unknown'
}

async function main() {
  const startedAt = Date.now()
  const options = parseArgs(process.argv.slice(2))
  const targetDir = options.target
  const appDir = path.join(targetDir, 'resources', 'app')
  const unpackedDir = path.join(targetDir, 'resources', 'app.asar.unpacked')
  const manifestPath = path.join(targetDir, 'version-manifest.json')

  if (!existsSync(path.join(targetDir, 'SemaPathReplicaDev.exe')) || !existsSync(appDir)) {
    throw new Error(
      `目标应用区未初始化或不是目录模式：${targetDir}（缺少 SemaPathReplicaDev.exe 或 resources/app）`
    )
  }

  ensureAppNotRunning()

  if (!options.skipBuild) {
    if (options.scope === 'ui') {
      runPnpm(['exec', 'node', 'scripts/build-replica-ui.mjs'])
    } else if (options.scope === 'main') {
      runPnpm(['exec', 'node', 'scripts/build-replica-main.mjs'])
    } else if (options.scope === 'powerbi') {
      runPnpm(['run', 'build:powerbi'])
    } else if (options.scope === 'all') {
      runPnpm(['run', 'build'])
      bundleOfficialPlugins()
    } else if (options.scope === 'resources') {
      bundleOfficialPlugins()
    }
  }

  const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
  const dependenciesHash = sha256Text(JSON.stringify(pkg.dependencies ?? {}))

  let previousManifest = null
  if (existsSync(manifestPath)) {
    try {
      previousManifest = JSON.parse(await fs.readFile(manifestPath, 'utf8'))
    } catch {
      previousManifest = null
    }
  }

  if (previousManifest?.dependenciesHash && previousManifest.dependenciesHash !== dependenciesHash) {
    console.warn(
      '[WARN] package.json 中的生产依赖已发生变化。如新增了运行期依赖，请先重新生成应用区底座或同步新增包。'
    )
  }

  const stats = {
    copiedCount: 0,
    deletedCount: 0,
    unchangedCount: 0,
    bytesWritten: 0,
    changedFiles: []
  }

  const syncMain = options.scope === 'all' || options.scope === 'main'
  const syncUi = options.scope === 'all' || options.scope === 'ui'
  const syncResources = options.scope === 'all' || options.scope === 'resources'
  const syncPowerBi = options.scope === 'all' || options.scope === 'powerbi'

  if (syncMain) {
    await syncDirectory(path.join(root, 'out', 'main'), path.join(appDir, 'out', 'main'), stats, {
      mirrorDelete: true,
      filter: (rel) => rel.replace(/\\/g, '/') !== 'lightOcrHelper.js',
      dryRun: options.dryRun,
      label: 'out/main'
    })
    await syncSingleFile(
      path.join(root, 'out', 'main', 'lightOcrHelper.js'),
      path.join(unpackedDir, 'out', 'main', 'lightOcrHelper.js'),
      stats,
      'unpacked/out/main/lightOcrHelper.js',
      options.dryRun
    )
    await syncDirectory(
      path.join(root, 'out', 'preload'),
      path.join(appDir, 'out', 'preload'),
      stats,
      {
        mirrorDelete: true,
        dryRun: options.dryRun,
        label: 'out/preload'
      }
    )
    for (const cliFile of ['deepchat', 'deepchat.cmd', 'deepchat.mjs']) {
      await syncSingleFile(
        path.join(root, 'out', 'cli', cliFile),
        path.join(unpackedDir, 'cli', cliFile),
        stats,
        `unpacked/cli/${cliFile}`,
        options.dryRun
      )
    }
    await syncSingleFile(
      path.join(root, 'package.json'),
      path.join(appDir, 'package.json'),
      stats,
      'package.json',
      options.dryRun
    )
  }

  if (syncUi) {
    await syncDirectory(
      path.join(root, 'out', 'renderer'),
      path.join(appDir, 'out', 'renderer'),
      stats,
      {
        mirrorDelete: true,
        dryRun: options.dryRun,
        label: 'out/renderer'
      }
    )
  }

  if (syncResources) {
    await syncDirectory(
      path.join(root, 'resources'),
      path.join(appDir, 'resources'),
      stats,
      {
        mirrorDelete: true,
        dryRun: options.dryRun,
        label: 'resources'
      }
    )
    await syncDirectory(
      path.join(root, 'resources', 'skills'),
      path.join(unpackedDir, 'resources', 'skills'),
      stats,
      {
        mirrorDelete: true,
        dryRun: options.dryRun,
        label: 'unpacked/resources/skills'
      }
    )
    await syncDirectory(
      path.join(root, 'resources', 'cdn'),
      path.join(unpackedDir, 'resources', 'cdn'),
      stats,
      {
        mirrorDelete: true,
        dryRun: options.dryRun,
        label: 'unpacked/resources/cdn'
      }
    )
    await syncDirectory(
      path.join(root, 'build', 'bundled-plugins'),
      path.join(unpackedDir, 'plugins'),
      stats,
      {
        mirrorDelete: true,
        filter: (rel) => rel.toLowerCase().endsWith('.dcplugin'),
        dryRun: options.dryRun,
        label: 'unpacked/plugins'
      }
    )
    await syncSingleFile(
      path.join(root, 'package.json'),
      path.join(appDir, 'package.json'),
      stats,
      'package.json',
      options.dryRun
    )
  }

  if (syncPowerBi) {
    await syncDirectory(
      path.join(root, 'out', 'powerbi-bridge'),
      path.join(targetDir, 'resources', 'powerbi-bridge'),
      stats,
      {
        mirrorDelete: true,
        dryRun: options.dryRun,
        label: 'powerbi-bridge'
      }
    )
  }

  const durationMs = Date.now() - startedAt
  const updateRecord = {
    updatedAt: new Date().toISOString(),
    version: pkg.version,
    gitHead: getGitHead(),
    scope: options.scope,
    copiedCount: stats.copiedCount,
    deletedCount: stats.deletedCount,
    unchangedCount: stats.unchangedCount,
    bytesWritten: stats.bytesWritten,
    durationMs,
    changedFilesPreview: stats.changedFiles
  }

  if (!options.dryRun) {
    const history = Array.isArray(previousManifest?.history) ? previousManifest.history : []
    const nextManifest = {
      appName: pkg.productName || 'SemaPath Replica',
      version: pkg.version,
      mode: 'incremental-directory',
      targetDir,
      dependenciesHash,
      lastUpdate: updateRecord,
      history: [updateRecord, ...history].slice(0, 20)
    }
    await fs.writeFile(manifestPath, `${JSON.stringify(nextManifest, null, 2)}\n`, 'utf8')
  }

  const writtenMB = (stats.bytesWritten / (1024 * 1024)).toFixed(2)
  console.log(
    `[Incremental Update${options.dryRun ? ' DRY-RUN' : ''}] scope=${options.scope} | updated=${stats.copiedCount} | deleted=${stats.deletedCount} | skipped=${stats.unchangedCount} | written=${writtenMB} MB | time=${durationMs} ms`
  )
  if (stats.changedFiles.length > 0) {
    for (const line of stats.changedFiles.slice(0, 15)) {
      console.log(`  ${line}`)
    }
    if (stats.changedFiles.length > 15) {
      console.log(`  ... and ${stats.changedFiles.length - 15} more`)
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
})
