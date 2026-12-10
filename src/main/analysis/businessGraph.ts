import type { AnalysisTask } from '@shared/analysis'
import type { BusinessGraphChange, BusinessReference } from '@shared/analysisBusinessGraph'
import { AnalysisError } from './errors'
import { assertRunIntegrity } from './integrity'

export function businessReference(task: AnalysisTask, reference: BusinessReference) {
  const run = task.runs.find((run) => run.id === reference.runId)
  const value = run?.values.find((value) => value.id === reference.valueId)
  if (
    !run ||
    !value ||
    run.answer.status !== 'published' ||
    run.answer.candidateHash !== reference.candidateHash
  )
    throw new AnalysisError('GRAPH_REFERENCE')
  assertRunIntegrity(run)
  return { run, value }
}

export function appendBusinessGraph(task: AnalysisTask, change: BusinessGraphChange) {
  const previous = task.businessGraphs?.at(-1)
  if (change.baseVersion !== (previous?.version ?? 0)) throw new AnalysisError('WORKSPACE_CONFLICT')
  if ((task.businessGraphs?.length ?? 0) >= 100) throw new AnalysisError('GRAPH_LIMIT')
  const { nodes, edges } = change
  if (
    previous &&
    JSON.stringify({ nodes, edges }) ===
      JSON.stringify({
        nodes: previous.nodes,
        edges: previous.edges
      })
  )
    return false

  const byId = new Map(nodes.map((node) => [node.id, node]))
  const edgeKeys = new Set<string>()
  if (byId.size !== nodes.length) throw new AnalysisError('GRAPH_STRUCTURE')
  for (const edge of edges) {
    const key = [edge.from, edge.to, edge.kind].join('/')
    if (edge.from === edge.to || !byId.has(edge.from) || !byId.has(edge.to) || edgeKeys.has(key))
      throw new AnalysisError('GRAPH_STRUCTURE')
    edgeKeys.add(key)
  }
  const scopeByReference = new Map<string, Set<string>>()
  const scopeFor = (reference: BusinessReference) => {
    const key = [reference.runId, reference.candidateHash, reference.valueId].join('/')
    const existing = scopeByReference.get(key)
    if (existing) return existing
    const { run, value } = businessReference(task, reference)
    const scope = new Set(
      value.inputs.map((input) => {
        const baseline = input.side === 'baseline'
        const source = baseline ? run.metric?.baselineSource : run.source
        const sheet = baseline ? run.metric?.baseline?.binding.sheet : run.plan.sheet
        const header = baseline ? run.metric?.baseline?.binding.headerRow : run.plan.headerRow
        return JSON.stringify([source?.id, source?.sha256, sheet, header, input.row])
      })
    )
    scopeByReference.set(key, scope)
    return scope
  }
  for (const node of nodes) {
    const seen = new Set([node.id])
    const scope = node.reference && scopeFor(node.reference)
    let parentId = node.parentId
    while (parentId) {
      const parent = byId.get(parentId)
      if (!parent || seen.has(parentId)) throw new AnalysisError('GRAPH_STRUCTURE')
      seen.add(parentId)
      if (scope && parent.reference) {
        const parentScope = scopeFor(parent.reference)
        if (!scope.size || [...scope].some((input) => !parentScope.has(input)))
          throw new AnalysisError('GRAPH_SCOPE')
      }
      parentId = parent.parentId
    }
  }
  task.businessGraphs ??= []
  task.businessGraphs.push({
    version: (previous?.version ?? 0) + 1,
    createdAt: new Date().toISOString(),
    nodes,
    edges
  })
  return true
}

const pngHeader = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
export function graphPngBytes(image: string) {
  const data = Buffer.from(image, 'base64')
  if (
    data.length < 45 ||
    !data.subarray(0, 8).equals(pngHeader) ||
    data.readUInt32BE(8) !== 13 ||
    data.toString('ascii', 12, 16) !== 'IHDR' ||
    data.readUInt32BE(16) < 1 ||
    data.readUInt32BE(20) < 1 ||
    data.readUInt32BE(16) > 8192 ||
    data.readUInt32BE(20) > 8192 ||
    data.readUInt32BE(16) * data.readUInt32BE(20) > 16_000_000
  )
    throw new AnalysisError('GRAPH_LIMIT')
  return data
}
