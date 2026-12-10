import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import {
  PbiMeasureDraftSchema,
  PbiMeasureProposalSchema,
  PbiWritebackPolicySchema,
  type PbiBinding,
  type PbiMeasureDiffField,
  type PbiMeasureDraft,
  type PbiMeasureGovernanceState,
  type PbiMeasureProposal,
  type PbiMeasureSnapshot,
  type PbiSchema,
  type PbiWritebackPolicy
} from '@shared/analysisPowerBi'
import { AnalysisError } from '../errors'

const APPROVAL_TTL_MS = 15 * 60 * 1000
const MAX_PROPOSALS_PER_TASK = 50

const StoreSchema = z.object({
  version: z.literal(1),
  policies: z.record(z.string().uuid(), PbiWritebackPolicySchema),
  proposals: z.array(PbiMeasureProposalSchema)
})

type StoreState = z.infer<typeof StoreSchema>

export type PbiMeasureExecutor = {
  applyMeasure: (input: {
    binding: PbiBinding
    table: string
    measure: string
    action: 'create' | 'update'
    snapshot: PbiMeasureSnapshot
  }) => Promise<void>
  rollbackMeasure: (input: {
    binding: PbiBinding
    table: string
    measure: string
    restore: PbiMeasureSnapshot | null
  }) => Promise<void>
}

export function pbiSchemaFingerprint(schema: PbiSchema): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        tables: schema.tables,
        relationships: schema.relationships
      })
    )
    .digest('hex')
}

function diffMeasure(
  before: PbiMeasureSnapshot | null,
  after: PbiMeasureSnapshot
): PbiMeasureDiffField[] {
  const fields: Array<'expression' | 'formatString' | 'description'> = [
    'expression',
    'formatString',
    'description'
  ]
  return fields.map((field) => {
    const prev = before ? before[field] : null
    const next = after[field]
    return {
      field,
      before: prev,
      after: next,
      changed: prev !== next
    }
  })
}

function hashDiff(payload: {
  bindingId: string
  table: string
  measure: string
  action: 'create' | 'update'
  before: PbiMeasureSnapshot | null
  after: PbiMeasureSnapshot
  schemaSha256: string
}): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex')
}

function tokensEqual(expectedHex: string, suppliedHex: string): boolean {
  if (!/^[a-f0-9]{64}$/.test(expectedHex) || !/^[a-f0-9]{64}$/.test(suppliedHex)) return false
  return timingSafeEqual(Buffer.from(expectedHex, 'hex'), Buffer.from(suppliedHex, 'hex'))
}

export class PbiMeasureGovernanceStore {
  private cache: StoreState | undefined

  constructor(private readonly file: string) {}

  private load(): StoreState {
    if (this.cache) return this.cache
    try {
      const bytes = readFileSync(this.file)
      if (bytes.length > 4 * 1024 * 1024) throw new Error('Governance file too large')
      this.cache = StoreSchema.parse(JSON.parse(bytes.toString('utf8')))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.cache = { version: 1, policies: {}, proposals: [] }
      } else {
        throw new AnalysisError('STORAGE_ERROR')
      }
    }
    return this.cache
  }

  private save(next: StoreState): void {
    mkdirSync(path.dirname(this.file), { recursive: true })
    const tmp = this.file + '.tmp'
    writeFileSync(tmp, JSON.stringify(next), { encoding: 'utf8', mode: 0o600 })
    renameSync(tmp, this.file)
    this.cache = next
  }

  private policyFor(state: StoreState, taskId: string): PbiWritebackPolicy {
    return (
      state.policies[taskId] ?? {
        enabled: false,
        fabricDeferred: true,
        updatedAt: null
      }
    )
  }

  getState(taskId: string): PbiMeasureGovernanceState {
    const state = this.load()
    return {
      policy: this.policyFor(state, taskId),
      proposals: state.proposals
        .filter((item) => item.taskId === taskId)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    }
  }

  setWritebackEnabled(taskId: string, enabled: boolean): PbiMeasureGovernanceState {
    const state = this.load()
    const now = new Date().toISOString()
    const nextPolicy: PbiWritebackPolicy = {
      enabled: Boolean(enabled),
      fabricDeferred: true,
      updatedAt: now
    }
    // 禁用写回时立即作废该任务所有尚未消费的审批令牌，确保撤销即阻断
    const nextProposals = enabled
      ? state.proposals
      : state.proposals.map((item) =>
          item.taskId === taskId && item.status === 'approved'
            ? {
                ...item,
                status: 'draft' as const,
                approval: null,
                updatedAt: now
              }
            : item
        )
    this.save({
      ...state,
      policies: { ...state.policies, [taskId]: nextPolicy },
      proposals: nextProposals
    })
    return this.getState(taskId)
  }

  propose(
    taskId: string,
    binding: PbiBinding,
    schema: PbiSchema,
    rawDraft: PbiMeasureDraft
  ): PbiMeasureProposal {
    const draft = PbiMeasureDraftSchema.parse(rawDraft)
    const table = schema.tables.find((item) => item.name === draft.table)
    if (!table) throw new AnalysisError('PBI_NOT_FOUND')
    const existing = table.measures.find((item) => item.name === draft.measure)
    const before: PbiMeasureSnapshot | null = existing
      ? {
          expression: existing.expression,
          formatString: existing.formatString,
          description: existing.description
        }
      : null
    const after: PbiMeasureSnapshot = {
      expression: draft.expression,
      formatString: draft.formatString,
      description: draft.description
    }
    const diff = diffMeasure(before, after)
    if (!diff.some((entry) => entry.changed)) {
      throw new AnalysisError('PBI_APPROVAL_INVALID')
    }
    const action = before ? 'update' : 'create'
    const schemaSha256 = pbiSchemaFingerprint(schema)
    const diffSha256 = hashDiff({
      bindingId: binding.id,
      table: draft.table,
      measure: draft.measure,
      action,
      before,
      after,
      schemaSha256
    })
    const state = this.load()
    const existingTaskProposals = state.proposals.filter((item) => item.taskId === taskId)
    if (existingTaskProposals.length >= MAX_PROPOSALS_PER_TASK) {
      throw new AnalysisError('PBI_LIMIT')
    }
    const now = new Date().toISOString()
    const proposal: PbiMeasureProposal = PbiMeasureProposalSchema.parse({
      id: randomUUID(),
      taskId,
      bindingId: binding.id,
      modelName: binding.target.model.name,
      targetKind: binding.target.kind,
      table: draft.table,
      measure: draft.measure,
      action,
      before,
      after,
      diff,
      diffSha256,
      schemaSha256,
      status: 'draft',
      reason: draft.reason,
      createdAt: now,
      updatedAt: now,
      approval: null,
      decisionNote: null,
      appliedAt: null,
      rolledBackAt: null,
      rollbackOfProposalId: null
    })
    this.save({
      ...state,
      proposals: [...state.proposals, proposal]
    })
    return proposal
  }

  approve(
    taskId: string,
    proposalId: string,
    expectedDiffSha256: string,
    reviewerNote = '',
    nowMs = Date.now()
  ): PbiMeasureProposal {
    const state = this.load()
    if (!this.policyFor(state, taskId).enabled) {
      throw new AnalysisError('PBI_WRITEBACK_DISABLED')
    }
    const index = state.proposals.findIndex(
      (item) => item.taskId === taskId && item.id === proposalId
    )
    if (index < 0) throw new AnalysisError('NOT_FOUND')
    const current = state.proposals[index]
    if (current.status !== 'draft') throw new AnalysisError('PBI_APPROVAL_INVALID')
    if (current.diffSha256 !== expectedDiffSha256) throw new AnalysisError('PBI_APPROVAL_INVALID')

    const approvedAt = new Date(nowMs).toISOString()
    const expiresAt = new Date(nowMs + APPROVAL_TTL_MS).toISOString()
    const updated: PbiMeasureProposal = {
      ...current,
      status: 'approved',
      updatedAt: approvedAt,
      decisionNote: reviewerNote.trim() || null,
      approval: {
        token: randomBytes(32).toString('hex'),
        approvedAt,
        expiresAt,
        reviewerNote: reviewerNote.trim()
      }
    }
    const nextProposals = [...state.proposals]
    nextProposals[index] = updated
    this.save({ ...state, proposals: nextProposals })
    return updated
  }

  reject(taskId: string, proposalId: string, reviewerNote = ''): PbiMeasureProposal {
    const state = this.load()
    const index = state.proposals.findIndex(
      (item) => item.taskId === taskId && item.id === proposalId
    )
    if (index < 0) throw new AnalysisError('NOT_FOUND')
    const current = state.proposals[index]
    if (current.status !== 'draft' && current.status !== 'approved') {
      throw new AnalysisError('PBI_APPROVAL_INVALID')
    }
    const now = new Date().toISOString()
    const updated: PbiMeasureProposal = {
      ...current,
      status: 'rejected',
      updatedAt: now,
      approval: null,
      decisionNote: reviewerNote.trim() || current.decisionNote
    }
    const nextProposals = [...state.proposals]
    nextProposals[index] = updated
    this.save({ ...state, proposals: nextProposals })
    return updated
  }

  async apply(
    taskId: string,
    proposalId: string,
    approvalToken: string,
    currentBinding: PbiBinding,
    currentSchema: PbiSchema,
    executor: PbiMeasureExecutor,
    nowMs = Date.now()
  ): Promise<PbiMeasureProposal> {
    const state = this.load()
    if (!this.policyFor(state, taskId).enabled) {
      throw new AnalysisError('PBI_WRITEBACK_DISABLED')
    }
    const index = state.proposals.findIndex(
      (item) => item.taskId === taskId && item.id === proposalId
    )
    if (index < 0) throw new AnalysisError('NOT_FOUND')
    const current = state.proposals[index]
    if (current.status !== 'approved' || !current.approval) {
      throw new AnalysisError('PBI_APPROVAL_INVALID')
    }
    if (currentBinding.id !== current.bindingId) {
      throw new AnalysisError('PBI_MODEL_CHANGED')
    }
    if (
      Date.parse(current.approval.expiresAt) < nowMs ||
      !tokensEqual(current.approval.token, approvalToken)
    ) {
      throw new AnalysisError('PBI_APPROVAL_INVALID')
    }
    if (pbiSchemaFingerprint(currentSchema) !== current.schemaSha256) {
      throw new AnalysisError('PBI_MODEL_CHANGED')
    }

    await executor.applyMeasure({
      binding: currentBinding,
      table: current.table,
      measure: current.measure,
      action: current.action,
      snapshot: current.after
    })

    const now = new Date(nowMs).toISOString()
    const updated: PbiMeasureProposal = {
      ...current,
      status: 'applied',
      updatedAt: now,
      appliedAt: now,
      // 审批令牌一经使用立即清空销毁，杜绝重放
      approval: null
    }
    const nextProposals = [...state.proposals]
    nextProposals[index] = updated
    this.save({ ...state, proposals: nextProposals })
    return updated
  }

  async rollback(
    taskId: string,
    proposalId: string,
    currentBinding: PbiBinding,
    reviewerNote: string,
    executor: PbiMeasureExecutor,
    nowMs = Date.now()
  ): Promise<PbiMeasureProposal> {
    const state = this.load()
    if (!this.policyFor(state, taskId).enabled) {
      throw new AnalysisError('PBI_WRITEBACK_DISABLED')
    }
    const index = state.proposals.findIndex(
      (item) => item.taskId === taskId && item.id === proposalId
    )
    if (index < 0) throw new AnalysisError('NOT_FOUND')
    const current = state.proposals[index]
    if (current.status !== 'applied') {
      throw new AnalysisError('PBI_APPROVAL_INVALID')
    }
    if (currentBinding.id !== current.bindingId) {
      throw new AnalysisError('PBI_MODEL_CHANGED')
    }

    await executor.rollbackMeasure({
      binding: currentBinding,
      table: current.table,
      measure: current.measure,
      restore: current.before
    })

    const now = new Date(nowMs).toISOString()
    const updated: PbiMeasureProposal = {
      ...current,
      status: 'rolled_back',
      updatedAt: now,
      rolledBackAt: now,
      decisionNote: reviewerNote.trim() || current.decisionNote
    }
    const nextProposals = [...state.proposals]
    nextProposals[index] = updated
    this.save({ ...state, proposals: nextProposals })
    return updated
  }
}
