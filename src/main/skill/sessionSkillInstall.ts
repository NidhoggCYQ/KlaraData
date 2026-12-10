import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, realpath } from 'node:fs/promises'
import path from 'node:path'
import type { SkillServicePort } from '@shared/types/skill'

type Candidate = { folder: string; digest: string }
type SkillDirectorySnapshot = { directory: string; packages: Map<string, Candidate> }

export function isWorkspaceSkillInstall(command: string) {
  const text = command.trim()
  return (
    /^npx(?:\.cmd)?(?:[ \t]+(?:-y|--yes))?[ \t]+skills[ \t]+add[ \t]+[^\r\n|;&<>\x24\x60]+$/i.test(
      text
    ) && !/(?:^|[ \t])(?:-g|--global|--all)(?:=|[ \t]|$)/i.test(text)
  )
}

export async function captureWorkspaceSkillInstall(workspace: string, cwd: string) {
  const root = await realpath(workspace).catch(() => null)
  const directory = await realpath(cwd).catch(() => null)
  if (!root || !directory) return null
  const relative = path.relative(root, directory)
  if (relative === '..' || relative.startsWith('..' + path.sep) || path.isAbsolute(relative))
    return null
  return { directory, packages: await snapshotPackages(directory) }
}

async function snapshotPackages(directory: string) {
  const packages = new Map<string, Candidate>()
  const expected = path.join(directory, '.agents', 'skills')
  const root = await realpath(expected).catch(() => null)
  if (!root || path.relative(expected, root) !== '') return packages
  const entries = await readdir(root, { withFileTypes: true }).catch(() => [])
  for (const entry of entries.slice(0, 256)) {
    if (!entry.isDirectory() || !/^[a-z0-9][a-z0-9._-]{0,79}$/.test(entry.name)) continue
    const folder = path.join(root, entry.name)
    const resolved = await realpath(folder).catch(() => null)
    if (!resolved || path.relative(folder, resolved) !== '') continue
    try {
      const file = path.join(resolved, 'SKILL.md')
      const info = await lstat(file)
      if (!info.isFile() || info.size > 256 * 1024) continue
      const bytes = await readFile(file)
      if (bytes.byteLength > 256 * 1024) continue
      packages.set(entry.name, { folder, digest: createHash('sha256').update(bytes).digest('hex') })
    } catch {
      // A missing or incomplete manifest cannot be registered.
    }
  }
  return packages
}

type SkillRegistrationPort = Pick<
  SkillServicePort,
  'resolveSessionAgentId' | 'installFromFolderForAgent' | 'addActiveSkills'
>
export async function registerWorkspaceSkillInstall(
  sessionId: string,
  previous: SkillDirectorySnapshot,
  skills: SkillRegistrationPort,
  signal?: AbortSignal
) {
  const installed: string[] = []
  const skipped: string[] = []
  if (signal?.aborted || !skills.addActiveSkills) return { installed, skipped }
  const agentId = await skills.resolveSessionAgentId(sessionId)
  if (!agentId) return { installed, skipped }
  const current = await snapshotPackages(previous.directory)
  for (const [name, item] of current) {
    if (signal?.aborted) break
    if (previous.packages.get(name)?.digest === item.digest) continue
    const outcome = await skills.installFromFolderForAgent(agentId, item.folder)
    if (outcome.success && outcome.skillName) installed.push(outcome.skillName)
    else skipped.push(name)
  }
  if (installed.length && !signal?.aborted) await skills.addActiveSkills(sessionId, installed)
  return { installed, skipped }
}
