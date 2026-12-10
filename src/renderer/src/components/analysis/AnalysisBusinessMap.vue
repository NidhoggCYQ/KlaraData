<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { Button } from '@shadcn/components/ui/button'
import { Input } from '@shadcn/components/ui/input'
import { createAnalysisClient } from '@api/AnalysisClient'
import { AnalysisErrorCodes, type AnalysisTask } from '@shared/analysis'
import {
  BUSINESS_EDGE_KINDS,
  BUSINESS_NODE_KINDS,
  type BusinessEdge,
  type BusinessNode
} from '@shared/analysisBusinessGraph'

const props = defineProps<{ task: AnalysisTask }>()
const emit = defineEmits<{ updated: [task: AnalysisTask]; inspect: [run: string, value: string] }>()
const { t } = useI18n()
const client = createAnalysisClient()
const revisions = computed(() => props.task.businessGraphs ?? [])
const revision = ref(-1)
const older = ref(0)
const draft = ref<{ baseVersion: number; nodes: BusinessNode[]; edges: BusinessEdge[] }>({
  baseVersion: 0,
  nodes: [],
  edges: []
})
const draftOpened = ref(false)
const visible = computed(() =>
  revision.value === 0
    ? draft.value
    : revisions.value.find((item) => item.version === revision.value)
)
const nodes = computed(() => visible.value?.nodes ?? [])
const edges = computed(() => visible.value?.edges ?? [])
const selectedId = ref('')
const selectedNode = computed(() => nodes.value.find((node) => node.id === selectedId.value))
const working = ref(false)
const error = ref('')
const notice = ref('')
const viewport = ref<HTMLDivElement>()
const svg = ref<SVGSVGElement>()
const zoom = ref(1)
const nodeWidth = 192
const nodeHeight = 52
const clamp = (scale: number) => Math.max(0.12, Math.min(2, scale))

watch(
  revisions,
  (items) => {
    if (revision.value < 0) revision.value = items.at(-1)?.version ?? 0
  },
  { immediate: true }
)
watch(revision, () => {
  older.value = 0
  selectedId.value = ''
  nodeForm.value = null
})

function startDraft() {
  const latest = revisions.value.at(-1)
  draft.value = {
    baseVersion: latest?.version ?? 0,
    nodes:
      latest?.nodes.map((node) => ({
        ...node,
        ...(node.reference ? { reference: { ...node.reference } } : {})
      })) ?? [],
    edges: latest?.edges.map((edge) => ({ ...edge })) ?? []
  }
  draftOpened.value = true
  revision.value = 0
}
type NodeForm = {
  id: string
  title: string
  kind: BusinessNode['kind']
  detail: string
  parentId: string
  runId: string
  valueId: string
}
const nodeForm = ref<NodeForm | null>(null)
function edit(node?: BusinessNode) {
  nodeForm.value = {
    id: node?.id ?? '',
    title: node?.title ?? '',
    kind: node?.kind ?? 'question',
    detail: node?.detail ?? '',
    parentId: node?.parentId ?? '',
    runId: node?.reference?.runId ?? '',
    valueId: node?.reference?.valueId ?? ''
  }
}
const publishedRuns = computed(() =>
  props.task.runs
    .filter((run) => run.answer.status === 'published' && run.values.length)
    .toReversed()
)
const chosenRun = computed(() =>
  publishedRuns.value.find((run) => run.id === nodeForm.value?.runId)
)
function putNode() {
  const form = nodeForm.value
  if (!form?.title.trim() || (form.runId && (!form.valueId || !chosenRun.value))) return
  const list = draft.value.nodes
  const id = form.id || crypto.randomUUID()
  const node: BusinessNode = {
    id,
    title: form.title.trim(),
    kind: form.kind,
    detail: form.detail.trim(),
    ...(form.parentId ? { parentId: form.parentId } : {}),
    ...(chosenRun.value && form.valueId
      ? {
          reference: {
            runId: chosenRun.value.id,
            candidateHash: chosenRun.value.answer.candidateHash,
            valueId: form.valueId
          }
        }
      : {})
  }
  const index = list.findIndex((item) => item.id === id)
  if (index < 0) list.push(node)
  else list.splice(index, 1, node)
  nodeForm.value = null
  void locate(id)
}
function removeNode(id: string) {
  draft.value.nodes = draft.value.nodes
    .filter((node) => node.id !== id)
    .map((node) => (node.parentId === id ? { ...node, parentId: undefined } : node))
  draft.value.edges = draft.value.edges.filter((edge) => edge.from !== id && edge.to !== id)
  selectedId.value = ''
  nodeForm.value = null
}
const edgeForm = ref<BusinessEdge>({ from: '', to: '', kind: 'relates' })
function putEdge() {
  const edge = edgeForm.value
  if (
    !edge.from ||
    !edge.to ||
    edge.from === edge.to ||
    draft.value.edges.some(
      (item) => item.from === edge.from && item.to === edge.to && item.kind === edge.kind
    )
  )
    return
  draft.value.edges.push({ ...edge })
  edgeForm.value = { from: '', to: '', kind: 'relates' }
}

const layout = computed(() => {
  const positioned = new Map<string, { node: BusinessNode; x: number; y: number }>()
  const children = new Map<string, BusinessNode[]>()
  for (const node of nodes.value) {
    const parent = node.parentId ?? ''
    const list = children.get(parent) ?? []
    list.push(node)
    children.set(parent, list)
  }
  let column = 0
  let row = 0
  const visit = (node: BusinessNode, level: number) => {
    if (positioned.has(node.id)) return
    const depth = Math.min(level, 14)
    positioned.set(node.id, { node, x: 18 + depth * 235, y: 18 + row++ * 74 })
    column = Math.max(column, depth)
    for (const child of children.get(node.id) ?? []) visit(child, level + 1)
  }
  for (const node of children.get('') ?? []) visit(node, 0)
  for (const node of nodes.value) visit(node, 0)
  const connections = [
    ...nodes.value
      .filter((node) => node.parentId)
      .map((node) => ({
        from: node.parentId!,
        to: node.id,
        kind: 'parent'
      })),
    ...edges.value
  ].flatMap((edge) => {
    const a = positioned.get(edge.from)
    const b = positioned.get(edge.to)
    if (!a || !b) return []
    const x0 = a.x + nodeWidth
    const x1 = b.x > a.x ? b.x : b.x + nodeWidth
    const y0 = a.y + nodeHeight / 2
    const y1 = b.y + nodeHeight / 2
    const sweep = Math.max(24, (x1 - x0) / 2)
    return [
      {
        key: [edge.from, edge.to, edge.kind].join('/'),
        cross: edge.kind !== 'parent',
        path:
          'M ' +
          x0 +
          ' ' +
          y0 +
          ' C ' +
          (x0 + sweep) +
          ' ' +
          y0 +
          ', ' +
          (x1 + (b.x > a.x ? -sweep : sweep)) +
          ' ' +
          y1 +
          ', ' +
          x1 +
          ' ' +
          y1
      }
    ]
  })
  return {
    nodes: [...positioned.values()],
    connections,
    width: 18 + column * 235 + nodeWidth + 45,
    height: Math.max(95, 18 + row * 74)
  }
})
function fit() {
  if (!viewport.value) return
  zoom.value = clamp(
    Math.min(
      1,
      viewport.value.clientWidth / layout.value.width,
      viewport.value.clientHeight / layout.value.height
    )
  )
}
async function locate(id: string) {
  selectedId.value = id
  await nextTick()
  const box = layout.value.nodes.find(({ node }) => node.id === id)
  if (viewport.value && box) {
    viewport.value.scrollTo({
      left: (box.x + nodeWidth / 2) * zoom.value - viewport.value.clientWidth / 2,
      top: (box.y + nodeHeight / 2) * zoom.value - viewport.value.clientHeight / 2,
      behavior: 'instant'
    })
  }
}
function truncate(title: string) {
  const letters = Array.from(title)
  let used = 0
  let end = 0
  for (const letter of letters) {
    used += letter.codePointAt(0)! < 128 ? 1 : 2
    if (used > 22) break
    end++
  }
  return letters.slice(0, end).join('') + (end < letters.length ? '…' : '')
}
const differences = computed(() => {
  const prior = revisions.value.find((item) => item.version === older.value)
  if (!prior || !visible.value) return null
  const all = new Map([...prior.nodes, ...nodes.value].map((node) => [node.id, node.title]))
  const notes = [...all].flatMap(([id, title]) => {
    const a = prior.nodes.find((node) => node.id === id)
    const b = nodes.value.find((node) => node.id === id)
    if (JSON.stringify(a) === JSON.stringify(b)) return []
    return [{ id, title, state: !a ? 'added' : !b ? 'removed' : 'changed' }]
  })
  const edgeKey = (edge: BusinessEdge) => [edge.from, edge.to, edge.kind].join('/')
  const beforeEdges = new Set(prior.edges.map(edgeKey))
  const afterEdges = new Set(edges.value.map(edgeKey))
  return {
    notes,
    added: [...afterEdges].filter((key) => !beforeEdges.has(key)).length,
    removed: [...beforeEdges].filter((key) => !afterEdges.has(key)).length
  }
})
async function act(operation: () => Promise<void>) {
  if (working.value) return
  working.value = true
  error.value = ''
  notice.value = ''
  try {
    await operation()
  } catch (cause) {
    const code = cause instanceof Error ? cause.message : ''
    error.value = AnalysisErrorCodes.some((item) => item === code)
      ? t('analysis.errors.' + code)
      : t('analysis.errors.STORAGE_ERROR')
  } finally {
    working.value = false
  }
}
async function save() {
  await act(async () => {
    const task = await client.saveBusinessGraph(props.task.id, draft.value)
    revision.value = task.businessGraphs?.at(-1)?.version ?? 0
    draftOpened.value = false
    emit('updated', task)
  })
}
async function exportPng() {
  await act(async () => {
    if (!svg.value) return
    const clone = svg.value.cloneNode(true) as SVGSVGElement
    const { width, height } = layout.value
    const live = [svg.value, ...svg.value.querySelectorAll('*')]
    const converted = [clone, ...clone.querySelectorAll('*')]
    for (const [index, element] of converted.entries()) {
      const style = getComputedStyle(live[index])
      for (const property of [
        'fill',
        'stroke',
        'stroke-width',
        'stroke-dasharray',
        'font-family',
        'font-size',
        'font-weight'
      ])
        (element as SVGElement).style.setProperty(property, style.getPropertyValue(property))
    }
    clone.setAttribute('width', String(width))
    clone.setAttribute('height', String(height))
    const url = URL.createObjectURL(
      new Blob([new XMLSerializer().serializeToString(clone)], {
        type: 'image/svg+xml;charset=utf-8'
      })
    )
    try {
      const img = new Image()
      img.src = url
      await img.decode()
      const canvas = document.createElement('canvas')
      const scale = Math.min(
        2,
        Math.sqrt(15_000_000 / (width * height)),
        8192 / Math.max(width, height)
      )
      canvas.width = Math.ceil(width * scale)
      canvas.height = Math.ceil(height * scale)
      const context = canvas.getContext('2d')
      if (!context) throw new Error('GRAPH_LIMIT')
      context.drawImage(img, 0, 0, canvas.width, canvas.height)
      const image = canvas.toDataURL('image/png').split(',')[1]
      if (!image || image.length > 8 * 1024 * 1024) throw new Error('GRAPH_LIMIT')
      const saved = await client.exportBusinessGraph(props.task.id, image)
      if (saved) notice.value = t('analysis.graph.exported')
    } finally {
      URL.revokeObjectURL(url)
    }
  })
}
</script>

<template>
  <section
    class="business-map"
    aria-labelledby="business-map-title"
    data-testid="analysis-business-map"
  >
    <header class="graph-heading">
      <h2 id="business-map-title">{{ t('analysis.graph.title') }}</h2>
      <div class="graph-toolbar">
        <label v-if="revisions.length" class="graph-inline">
          {{ t('analysis.graph.version') }}
          <select v-model="revision" :disabled="working" data-testid="graph-version">
            <option v-if="draftOpened" :value="0">{{ t('analysis.graph.draft') }}</option>
            <option
              v-for="item in revisions.toReversed()"
              :key="item.version"
              :value="item.version"
            >
              v{{ item.version }} · {{ new Date(item.createdAt).toLocaleString() }}
            </option>
          </select>
        </label>
        <Button
          v-if="revision !== 0 || !draftOpened"
          size="sm"
          variant="outline"
          data-testid="graph-edit"
          :disabled="working"
          @click="startDraft"
        >
          <Icon icon="lucide:pencil" aria-hidden="true" />{{ t('analysis.graph.edit') }}
        </Button>
        <Button v-else size="sm" data-testid="graph-save" :disabled="working" @click="save">{{
          t('analysis.graph.save')
        }}</Button>
        <Button
          v-if="nodes.length"
          size="sm"
          variant="outline"
          data-testid="graph-png"
          :disabled="working"
          @click="exportPng"
          >{{ t('analysis.graph.png') }}</Button
        >
      </div>
    </header>
    <p v-if="error" role="alert" class="graph-error">{{ error }}</p>
    <p v-if="notice" role="status">{{ notice }}</p>
    <div v-if="nodes.length" class="graph-toolbar graph-controls">
      <label class="graph-inline">
        {{ t('analysis.graph.locate') }}
        <select
          :value="selectedId"
          data-testid="graph-locate"
          @change="locate(($event.target as HTMLSelectElement).value)"
        >
          <option value="" disabled>{{ t('analysis.graph.chooseNode') }}</option>
          <option v-for="node in nodes" :key="node.id" :value="node.id">{{ node.title }}</option>
        </select>
      </label>
      <Button
        type="button"
        variant="outline"
        size="sm"
        :aria-label="t('analysis.graph.zoomOut')"
        @click="zoom = clamp(zoom / 1.2)"
        >−</Button
      >
      <output>{{ Math.round(zoom * 100) }}%</output>
      <Button
        type="button"
        variant="outline"
        size="sm"
        :aria-label="t('analysis.graph.zoomIn')"
        @click="zoom = clamp(zoom * 1.2)"
        >+</Button
      >
      <Button type="button" variant="ghost" size="sm" @click="fit">{{
        t('analysis.graph.fit')
      }}</Button>
    </div>
    <div
      v-if="nodes.length"
      ref="viewport"
      class="graph-viewport"
      :style="{ '--graph-height': Math.min(420, Math.max(150, layout.height * zoom + 26)) + 'px' }"
      tabindex="0"
      :aria-label="t('analysis.graph.title')"
    >
      <svg
        ref="svg"
        xmlns="http://www.w3.org/2000/svg"
        role="group"
        :aria-label="t('analysis.graph.title')"
        :viewBox="'0 0 ' + layout.width + ' ' + layout.height"
        :width="layout.width * zoom"
        :height="layout.height * zoom"
      >
        <rect class="graph-paper" width="100%" height="100%" />
        <path
          v-for="edge in layout.connections"
          :key="edge.key"
          :d="edge.path"
          class="graph-path"
          :class="{ 'graph-cross': edge.cross }"
        />
        <g
          v-for="{ node, x, y } in layout.nodes"
          :key="node.id"
          tabindex="0"
          role="button"
          :data-testid="'graph-node-' + node.id"
          :aria-label="node.title"
          :aria-pressed="selectedId === node.id"
          :transform="'translate(' + x + ',' + y + ')'"
          @click="locate(node.id)"
          @keydown.enter.prevent="locate(node.id)"
          @keydown.space.prevent="locate(node.id)"
        >
          <title>{{ node.title }}</title>
          <rect class="graph-ticket" :width="nodeWidth" :height="nodeHeight" rx="4" />
          <rect
            class="graph-mark"
            :class="'graph-mark-' + node.kind"
            x="0"
            y="6"
            width="3"
            height="40"
            rx="1"
          />
          <text class="graph-type" x="12" y="18">{{ t('analysis.graph.kinds.' + node.kind) }}</text>
          <text class="graph-label" x="12" y="39">{{ truncate(node.title) }}</text>
        </g>
      </svg>
    </div>
    <p v-else class="graph-empty">{{ t('analysis.graph.empty') }}</p>
    <div v-if="selectedNode" class="graph-inspector">
      <div>
        <strong>{{ selectedNode.title }}</strong>
        <p v-if="selectedNode.detail">{{ selectedNode.detail }}</p>
      </div>
      <div class="graph-toolbar">
        <Button
          v-if="selectedNode.reference"
          variant="outline"
          size="sm"
          data-testid="graph-open-evidence"
          @click="emit('inspect', selectedNode.reference.runId, selectedNode.reference.valueId)"
        >
          {{ t('analysis.evidence') }}
        </Button>
        <template v-if="revision === 0 && draftOpened">
          <Button variant="outline" size="sm" @click="edit(selectedNode)">{{
            t('analysis.graph.editNode')
          }}</Button>
          <Button variant="ghost" size="sm" @click="removeNode(selectedNode.id)">{{
            t('analysis.graph.removeNode')
          }}</Button>
        </template>
      </div>
    </div>
    <div v-if="revision === 0 && draftOpened" class="graph-editor">
      <Button
        v-if="!nodeForm"
        variant="outline"
        size="sm"
        data-testid="graph-new-node"
        :disabled="nodes.length >= 60"
        @click="edit()"
      >
        <Icon icon="lucide:plus" aria-hidden="true" />{{ t('analysis.graph.addNode') }}
      </Button>
      <form v-else class="graph-form" @submit.prevent="putNode">
        <div class="graph-fields">
          <label
            >{{ t('analysis.graph.nodeTitle')
            }}<Input v-model="nodeForm.title" required maxlength="160"
          /></label>
          <label
            >{{ t('analysis.graph.kind')
            }}<select v-model="nodeForm.kind" :aria-label="t('analysis.graph.kind')">
              <option v-for="kind in BUSINESS_NODE_KINDS" :key="kind" :value="kind">
                {{ t('analysis.graph.kinds.' + kind) }}
              </option>
            </select></label
          >
          <label
            >{{ t('analysis.graph.parent')
            }}<select v-model="nodeForm.parentId" :aria-label="t('analysis.graph.parent')">
              <option value="">{{ t('analysis.graph.root') }}</option>
              <option
                v-for="item in nodes.filter((node) => node.id !== nodeForm?.id)"
                :key="item.id"
                :value="item.id"
              >
                {{ item.title }}
              </option>
            </select></label
          >
          <label
            >{{ t('analysis.graph.linkResult')
            }}<select
              v-model="nodeForm.runId"
              data-testid="graph-reference-run"
              @change="nodeForm.valueId = ''"
            >
              <option value="">{{ t('analysis.graph.noReference') }}</option>
              <option v-for="run in publishedRuns" :key="run.id" :value="run.id">
                {{ run.plan.question || run.measureLabel }} ·
                {{ new Date(run.createdAt).toLocaleString() }}
              </option>
            </select></label
          >
          <label v-if="chosenRun"
            >{{ t('analysis.graph.linkValue')
            }}<select
              v-model="nodeForm.valueId"
              :aria-label="t('analysis.graph.linkValue')"
              required
            >
              <option value="" disabled>{{ t('analysis.graph.chooseValue') }}</option>
              <option v-for="value in chosenRun.values" :key="value.id" :value="value.id">
                {{ value.category }} · {{ value.value }}
              </option>
            </select></label
          >
          <label class="graph-wide"
            >{{ t('analysis.graph.detail')
            }}<textarea v-model="nodeForm.detail" maxlength="900" rows="2" />
          </label>
        </div>
        <div class="graph-toolbar">
          <Button
            type="submit"
            size="sm"
            data-testid="graph-apply-node"
            :disabled="!nodeForm.title.trim() || (!!nodeForm.runId && !nodeForm.valueId)"
            >{{ t('analysis.graph.applyNode') }}</Button
          >
          <Button type="button" variant="ghost" size="sm" @click="nodeForm = null">{{
            t('analysis.cancel')
          }}</Button>
        </div>
      </form>
      <form
        v-if="nodes.length > 1 && edges.length < 120"
        class="graph-form"
        @submit.prevent="putEdge"
      >
        <h3>{{ t('analysis.graph.cross') }}</h3>
        <div class="graph-fields">
          <label v-for="side in ['from', 'to'] as const" :key="side"
            >{{ t('analysis.graph.' + side) }}
            <select v-model="edgeForm[side]" required :data-testid="'graph-edge-' + side">
              <option value="" disabled>{{ t('analysis.graph.chooseNode') }}</option>
              <option v-for="item in nodes" :key="item.id" :value="item.id">
                {{ item.title }}
              </option>
            </select>
          </label>
          <label
            >{{ t('analysis.graph.relation')
            }}<select v-model="edgeForm.kind" :aria-label="t('analysis.graph.relation')">
              <option v-for="kind in BUSINESS_EDGE_KINDS" :key="kind" :value="kind">
                {{ t('analysis.graph.relations.' + kind) }}
              </option>
            </select></label
          >
        </div>
        <Button
          type="submit"
          size="sm"
          variant="outline"
          data-testid="graph-apply-edge"
          :disabled="!edgeForm.from || !edgeForm.to || edgeForm.from === edgeForm.to"
          >{{ t('analysis.graph.addEdge') }}</Button
        >
      </form>
    </div>
    <ul v-if="edges.length" class="graph-edges">
      <li v-for="(edge, index) in edges" :key="edge.from + edge.to + edge.kind">
        {{ nodes.find((node) => node.id === edge.from)?.title }} ·
        {{ t('analysis.graph.relations.' + edge.kind) }} ·
        {{ nodes.find((node) => node.id === edge.to)?.title }}
        <button
          v-if="revision === 0 && draftOpened"
          type="button"
          @click="draft.edges.splice(index, 1)"
        >
          {{ t('analysis.graph.removeEdge') }}
        </button>
      </li>
    </ul>
    <section v-if="revision > 0 && revisions.length > 1" class="graph-compare">
      <label class="graph-inline"
        >{{ t('analysis.graph.compare') }}
        <select v-model="older" data-testid="graph-compare">
          <option :value="0">{{ t('analysis.graph.chooseVersion') }}</option>
          <option
            v-for="item in revisions.filter((item) => item.version !== revision)"
            :key="item.version"
            :value="item.version"
          >
            v{{ item.version }}
          </option>
        </select>
      </label>
      <div v-if="differences" data-testid="graph-difference">
        <p>
          {{
            t('analysis.graph.edgeChanges', {
              added: differences.added,
              removed: differences.removed
            })
          }}
        </p>
        <ul>
          <li v-for="item in differences.notes" :key="item.id">
            {{ t('analysis.graph.changes.' + item.state) }} · {{ item.title }}
          </li>
        </ul>
      </div>
    </section>
  </section>
</template>

<style scoped>
.business-map {
  display: grid;
  gap: 12px;
  padding: 20px 24px;
  min-width: 0;
}
.graph-heading,
.graph-toolbar,
.graph-inline,
.graph-inspector {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.graph-heading,
.graph-inspector {
  justify-content: space-between;
}
.graph-heading h2,
.graph-form h3 {
  font-size: 1rem;
  font-weight: 650;
}
.graph-inline {
  flex-direction: row;
}
.graph-inline,
.graph-controls,
.graph-inspector,
.graph-edges,
.graph-compare {
  font-size: 0.875rem;
}
.graph-toolbar output {
  min-width: 45px;
  text-align: center;
  font-variant-numeric: tabular-nums;
}
.graph-viewport {
  overflow: auto;
  height: min(42vh, var(--graph-height));
  border: 1px solid var(--border);
  background: var(--muted);
}
.graph-paper {
  fill: var(--muted);
}
.graph-path {
  stroke: var(--muted-foreground);
  stroke-width: 1.5px;
  fill: none;
}
.graph-cross {
  stroke: var(--analysis-blue);
  stroke-dasharray: 5px 4px;
}
.graph-ticket {
  fill: var(--background);
  stroke: var(--muted-foreground);
  stroke-width: 1px;
}
.graph-viewport g {
  cursor: pointer;
}
.graph-viewport g:focus-visible,
.graph-viewport g[aria-pressed='true'] {
  outline: none;
}
.graph-viewport g:focus-visible .graph-ticket,
.graph-viewport g[aria-pressed='true'] .graph-ticket {
  stroke: var(--analysis-blue);
  stroke-width: 3px;
}
.graph-mark {
  fill: var(--analysis-blue);
}
.graph-mark-gap {
  fill: #bc681d;
}
.graph-mark-action {
  fill: #0b8173;
}
.graph-mark-finding {
  fill: #7f58ae;
}
.graph-type {
  fill: var(--muted-foreground);
  font-size: 11px;
}
.graph-label {
  fill: var(--foreground);
  font-size: 14px;
  font-weight: 650;
}
.graph-error {
  color: var(--destructive);
}
.graph-empty {
  border-block: 1px solid var(--border);
  padding: 14px 0;
  color: var(--muted-foreground);
}
.graph-inspector,
.graph-editor,
.graph-compare {
  border-block-start: 1px solid var(--border);
  padding-block-start: 10px;
}
.graph-inspector p {
  white-space: pre-line;
  overflow-wrap: anywhere;
}
.graph-form,
.graph-editor {
  display: grid;
  justify-items: start;
  gap: 10px;
}
.graph-form {
  width: 100%;
}
.graph-form + .graph-form {
  border-top: 1px solid var(--border);
  padding-top: 10px;
}
.graph-fields {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(175px, 100%), 1fr));
  gap: 8px 12px;
  width: 100%;
}
.graph-fields label {
  display: grid;
  gap: 4px;
  min-width: 0;
  font-size: 0.875rem;
}
.graph-wide {
  grid-column: 1 / -1;
}
select,
textarea {
  min-width: 0;
  max-width: 100%;
  max-inline-size: 100%;
  padding: 6px 9px;
  border: 1px solid var(--border);
  border-radius: 5px;
  background: var(--background);
}
.graph-toolbar select {
  max-width: min(260px, 70vw);
}
.graph-edges,
.graph-compare ul {
  list-style: disc;
  padding-inline-start: 22px;
}
.graph-edges button {
  text-decoration: underline;
  text-underline-offset: 3px;
  margin-inline-start: 8px;
  color: var(--analysis-blue);
}
.graph-compare label {
  margin-block-end: 8px;
}
@media (max-width: 900px) {
  .business-map {
    padding: 14px;
  }
}
</style>
