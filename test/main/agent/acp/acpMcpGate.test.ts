import { describe, expect, it, vi } from 'vitest'
import { AcpSessionManager } from '@/agent/acp/runtime/acpSessionManager'

describe('D14-B ACP MCP permission & subagent whitelist gate', () => {
  function createManager(options: {
    mcpEnabled: boolean
    selections: string[]
    servers: Record<string, any>
  }) {
    const agentSettings = {
      getAgentMcpSelections: vi.fn().mockResolvedValue(options.selections)
    } as any
    const mcpSettings = {
      getMcpEnabled: vi.fn().mockResolvedValue(options.mcpEnabled),
      getMcpServers: vi.fn().mockResolvedValue(options.servers)
    } as any

    return new AcpSessionManager({
      providerId: 'acp',
      processManager: {} as any,
      sessionPersistence: {} as any,
      agentSettings,
      mcpSettings
    })
  }

  it('blocks all MCP servers when global MCP master toggle is disabled', async () => {
    const manager = createManager({
      mcpEnabled: false,
      selections: ['local-echo'],
      servers: {
        'local-echo': {
          type: 'stdio',
          command: 'node',
          args: ['echo.mjs'],
          env: {},
          enabled: true,
          disable: false
        }
      }
    })

    const servers = await manager.resolveMcpServersForAgent('claude-code')
    expect(servers).toEqual([])
  })

  it('filters disabled MCP servers and intersects with allowed parent whitelist', async () => {
    const manager = createManager({
      mcpEnabled: true,
      selections: ['enabled-allowed', 'enabled-unlisted', 'disabled-flag', 'disable-legacy'],
      servers: {
        'enabled-allowed': {
          type: 'stdio',
          command: 'node',
          args: ['a.mjs'],
          env: {},
          enabled: true,
          disable: false
        },
        'enabled-unlisted': {
          type: 'stdio',
          command: 'node',
          args: ['b.mjs'],
          env: {},
          enabled: true,
          disable: false
        },
        'disabled-flag': {
          type: 'stdio',
          command: 'node',
          args: ['c.mjs'],
          env: {},
          enabled: false,
          disable: false
        },
        'disable-legacy': {
          type: 'stdio',
          command: 'node',
          args: ['d.mjs'],
          env: {},
          enabled: true,
          disable: true
        }
      }
    })

    const regularServers = await manager.resolveMcpServersForAgent('claude-code')
    expect(regularServers.map((s) => s.name)).toEqual(['enabled-allowed', 'enabled-unlisted'])

    const restrictedSubagentServers = await manager.resolveMcpServersForAgent(
      'claude-code',
      undefined,
      ['enabled-allowed', 'disabled-flag']
    )
    expect(restrictedSubagentServers.map((s) => s.name)).toEqual(['enabled-allowed'])
  })
})
