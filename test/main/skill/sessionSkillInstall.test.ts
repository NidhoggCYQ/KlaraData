import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  captureWorkspaceSkillInstall,
  isWorkspaceSkillInstall,
  registerWorkspaceSkillInstall
} from '@/skill/sessionSkillInstall'

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'semapath-session-skill-'))
})
afterEach(async () => {
  if (path.relative(tmpdir(), path.dirname(directory))) throw new Error('Unsafe fixture directory')
  await rm(directory, { recursive: true, force: true })
})

async function fixture(name: string, marker = name) {
  const folder = path.join(directory, '.agents', 'skills', name)
  await mkdir(folder, { recursive: true })
  await writeFile(
    path.join(folder, 'SKILL.md'),
    ['---', 'name: ' + name, 'description: Isolated fixture', '---', marker].join('\r\n')
  )
  return folder
}

describe('Authorized workspace skill install registration', () => {
  it('recognizes a standalone local installation, independently of the safe resolver', async () => {
    expect(isWorkspaceSkillInstall('npx.cmd --yes skills add ./fixtures --skill alpha')).toBe(true)
    expect(isWorkspaceSkillInstall('npx skills add ./fixtures -g')).toBe(false)
    expect(isWorkspaceSkillInstall('npx skills add ./fixtures; next')).toBe(false)
    expect(
      await captureWorkspaceSkillInstall(path.join(directory, 'outside'), directory)
    ).toBeNull()
  })
  it('imports new files into the owning Agent and activates only successfully installed names', async () => {
    await fixture('unchanged')
    await fixture('disabled', 'old')
    const snapshot = (await captureWorkspaceSkillInstall(directory, directory))!
    await fixture('disabled', 'update')
    const folder = await fixture('added')
    const service = {
      resolveSessionAgentId: vi.fn(async () => 'agent-a'),
      installFromFolderForAgent: vi.fn(async (_agent: string, candidate: string) =>
        candidate === folder ? { success: true, skillName: 'added' } : { success: false }
      ),
      addActiveSkills: vi.fn(async (_id: string, names: string[]) => names)
    }
    const result = await registerWorkspaceSkillInstall('current-session', snapshot, service)
    expect(result).toEqual({ installed: ['added'], skipped: ['disabled'] })
    expect(service.installFromFolderForAgent).toHaveBeenCalledTimes(2)
    expect(service.installFromFolderForAgent).toHaveBeenCalledWith('agent-a', folder)
    expect(service.addActiveSkills).toHaveBeenCalledWith('current-session', ['added'])
  })
  it('does not add software after approval execution has been cancelled', async () => {
    const snapshot = (await captureWorkspaceSkillInstall(directory, directory))!
    await fixture('candidate')
    const controller = new AbortController()
    controller.abort()
    const service = {
      resolveSessionAgentId: vi.fn(async () => 'agent-a'),
      installFromFolderForAgent: vi.fn(),
      addActiveSkills: vi.fn()
    }
    await expect(
      registerWorkspaceSkillInstall('session', snapshot, service, controller.signal)
    ).resolves.toEqual({ installed: [], skipped: [] })
    expect(service.resolveSessionAgentId).not.toHaveBeenCalled()
    expect(service.installFromFolderForAgent).not.toHaveBeenCalled()
  })
})
