import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PbiBinding, PbiSchema } from '@shared/analysisPowerBi'

vi.unmock('fs')
vi.unmock('node:fs')

import {
  PbiMeasureGovernanceStore,
  type PbiMeasureExecutor
} from '@/analysis/powerbi/measureGovernance'

let tempDir: string
let storePath: string
const taskId = randomUUID()
const otherTaskId = randomUUID()

const localBinding: PbiBinding = {
  id: randomUUID(),
  target: {
    kind: 'local',
    model: {
      id: 'local-1',
      port: 54321,
      databaseId: 'sales-model-guid',
      name: '零售销售模型',
      processId: 4001,
      startedAt: '2026-12-03T10:00:00.000Z'
    }
  },
  createdAt: '2026-12-03T10:00:00.000Z'
}

const baseSchema: PbiSchema = {
  fetchedAt: '2026-12-03T10:01:00.000Z',
  source: 'local_tom',
  coverage: {
    tables: 'available',
    columns: 'available',
    measures: 'available',
    relationships: 'available'
  },
  tables: [
    {
      name: 'Sales',
      hidden: false,
      description: 'Retail sales',
      columns: [],
      measures: [
        {
          name: 'Total Revenue',
          expression: 'SUM(Sales[Amount])',
          formatString: '#,##0.00',
          description: 'Gross revenue',
          hidden: false
        }
      ]
    }
  ],
  relationships: [],
  issues: []
}

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'semapath-pbi-gov-'))
  storePath = path.join(tempDir, 'powerbi-measures.json')
})

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true })
})

describe('Power BI measure governance: human review, diff lock, authorization, rejection & rollback', () => {
  it('defaults to read-only locked with fabricDeferred=true and blocks approval/apply until explicitly unlocked', async () => {
    const store = new PbiMeasureGovernanceStore(storePath)
    const initial = store.getState(taskId)
    expect(initial.policy.enabled).toBe(false)
    expect(initial.policy.fabricDeferred).toBe(true)
    expect(initial.proposals).toHaveLength(0)

    const draft = store.propose(taskId, localBinding, baseSchema, {
      table: 'Sales',
      measure: 'Total Revenue',
      expression: 'SUM(Sales[NetAmount])',
      formatString: '#,##0.00',
      description: 'Net revenue after discounts',
      reason: '对齐净实收口径'
    })
    expect(draft.action).toBe('update')
    expect(draft.before?.expression).toBe('SUM(Sales[Amount])')
    expect(draft.diff.filter((d) => d.changed).map((d) => d.field)).toEqual([
      'expression',
      'description'
    ])

    // 默认锁定只读时，禁止审批
    expect(() => store.approve(taskId, draft.id, draft.diffSha256, 'LGTM')).toThrow(
      'PBI_WRITEBACK_DISABLED'
    )

    // 跨任务严格隔离
    expect(store.getState(otherTaskId).proposals).toHaveLength(0)
    expect(() => store.reject(otherTaskId, draft.id, 'nope')).toThrow('NOT_FOUND')
  })

  it('enforces diff hash check, one-time token expiry/tamper/replay defense, schema drift check, and rollback for both update and create', async () => {
    const store = new PbiMeasureGovernanceStore(storePath)
    store.setWritebackEnabled(taskId, true)

    const appliedLog: Array<{ action: string; measure: string; expression: string }> = []
    const rolledBackLog: Array<{ measure: string; restoreExpression: string | null }> = []
    const executor: PbiMeasureExecutor = {
      applyMeasure: vi.fn(async (input) => {
        appliedLog.push({
          action: input.action,
          measure: input.measure,
          expression: input.snapshot.expression
        })
      }),
      rollbackMeasure: vi.fn(async (input) => {
        rolledBackLog.push({
          measure: input.measure,
          restoreExpression: input.restore?.expression ?? null
        })
      })
    }

    // 1) 更新已有度量
    const updateProposal = store.propose(taskId, localBinding, baseSchema, {
      table: 'Sales',
      measure: 'Total Revenue',
      expression: 'SUM(Sales[NetAmount])',
      formatString: '#,##0.00',
      description: 'Net revenue',
      reason: '口径调整'
    })
    // 差异指纹不匹配必须拒绝
    expect(() => store.approve(taskId, updateProposal.id, '0'.repeat(64), 'bad')).toThrow(
      'PBI_APPROVAL_INVALID'
    )

    const t0 = Date.parse('2026-12-03T12:00:00.000Z')
    const approved = store.approve(
      taskId,
      updateProposal.id,
      updateProposal.diffSha256,
      '复核通过',
      t0
    )
    expect(approved.status).toBe('approved')
    expect(approved.approval?.token).toMatch(/^[a-f0-9]{64}$/)

    // 伪造令牌被拒
    await expect(
      store.apply(
        taskId,
        approved.id,
        'f'.repeat(64),
        localBinding,
        baseSchema,
        executor,
        t0 + 1000
      )
    ).rejects.toThrow('PBI_APPROVAL_INVALID')

    // 过期令牌被拒（超过 15 分钟）
    await expect(
      store.apply(
        taskId,
        approved.id,
        approved.approval!.token,
        localBinding,
        baseSchema,
        executor,
        t0 + 16 * 60 * 1000
      )
    ).rejects.toThrow('PBI_APPROVAL_INVALID')

    // 模型结构漂移被拒
    const driftedSchema: PbiSchema = {
      ...baseSchema,
      tables: [
        {
          ...baseSchema.tables[0],
          measures: [
            {
              ...baseSchema.tables[0].measures[0],
              expression: 'SUM(Sales[OtherCol])'
            }
          ]
        }
      ]
    }
    await expect(
      store.apply(
        taskId,
        approved.id,
        approved.approval!.token,
        localBinding,
        driftedSchema,
        executor,
        t0 + 2000
      )
    ).rejects.toThrow('PBI_MODEL_CHANGED')

    // 合法令牌 + 一致模型结构 -> 成功应用并消费令牌
    const applied = await store.apply(
      taskId,
      approved.id,
      approved.approval!.token,
      localBinding,
      baseSchema,
      executor,
      t0 + 3000
    )
    expect(applied.status).toBe('applied')
    expect(applied.approval).toBeNull()
    expect(appliedLog).toEqual([
      { action: 'update', measure: 'Total Revenue', expression: 'SUM(Sales[NetAmount])' }
    ])

    // 重放已消费令牌必须失败
    await expect(
      store.apply(
        taskId,
        approved.id,
        approved.approval!.token,
        localBinding,
        baseSchema,
        executor,
        t0 + 4000
      )
    ).rejects.toThrow('PBI_APPROVAL_INVALID')

    // 回滚更新度量 -> 恢复旧表达式
    const rolledBack = await store.rollback(
      taskId,
      applied.id,
      localBinding,
      '回退到旧版实收口径',
      executor,
      t0 + 5000
    )
    expect(rolledBack.status).toBe('rolled_back')
    expect(rolledBackLog).toEqual([
      { measure: 'Total Revenue', restoreExpression: 'SUM(Sales[Amount])' }
    ])

    // 2) 新建度量 + 跨重启加载 + 回滚删除（restore === null）
    const createProposal = store.propose(taskId, localBinding, baseSchema, {
      table: 'Sales',
      measure: 'Average Order Value',
      expression: 'DIVIDE(SUM(Sales[Amount]), DISTINCTCOUNT(Sales[OrderId]))',
      formatString: '#,##0.00',
      description: 'AOV',
      reason: '新增客单价指标'
    })
    expect(createProposal.action).toBe('create')
    expect(createProposal.before).toBeNull()

    const reloaded = new PbiMeasureGovernanceStore(storePath)
    const approvedCreate = reloaded.approve(
      taskId,
      createProposal.id,
      createProposal.diffSha256,
      '同意新增',
      t0 + 6000
    )
    const appliedCreate = await reloaded.apply(
      taskId,
      approvedCreate.id,
      approvedCreate.approval!.token,
      localBinding,
      baseSchema,
      executor,
      t0 + 7000
    )
    expect(appliedCreate.status).toBe('applied')
    await reloaded.rollback(
      taskId,
      appliedCreate.id,
      localBinding,
      '撤销新建度量',
      executor,
      t0 + 8000
    )
    expect(rolledBackLog.at(-1)).toEqual({
      measure: 'Average Order Value',
      restoreExpression: null
    })
  })

  it('revokes pending approval tokens immediately when writeback is locked back to read-only or proposal is rejected', () => {
    const store = new PbiMeasureGovernanceStore(storePath)
    store.setWritebackEnabled(taskId, true)
    const p1 = store.propose(taskId, localBinding, baseSchema, {
      table: 'Sales',
      measure: 'Margin',
      expression: 'SUM(Sales[Margin])',
      formatString: '#,##0.00',
      description: '',
      reason: '新增毛利'
    })
    store.approve(taskId, p1.id, p1.diffSha256, '批准')

    // 重新锁定只读 -> 待应用审批自动降回 draft 且令牌清空
    const locked = store.setWritebackEnabled(taskId, false)
    expect(locked.policy.enabled).toBe(false)
    expect(locked.proposals[0].status).toBe('draft')
    expect(locked.proposals[0].approval).toBeNull()

    // 显式拒绝留档
    const rejected = store.reject(taskId, p1.id, '业务口径尚未确认')
    expect(rejected.status).toBe('rejected')
    expect(rejected.decisionNote).toBe('业务口径尚未确认')
  })
})
