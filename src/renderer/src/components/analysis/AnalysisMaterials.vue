<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { Button } from '@shadcn/components/ui/button'
import { Input } from '@shadcn/components/ui/input'
import {
  AlertDialog,
  AlertDialogAsyncAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@shadcn/components/ui/alert-dialog'
import { createAnalysisClient } from '@api/AnalysisClient'
import { AnalysisErrorCodes, type AnalysisTask } from '@shared/analysis'
import type {
  AnalysisMaterial,
  AnalysisMaterialPreview,
  AnalysisMaterialSearchResult
} from '@shared/analysisMaterial'

const props = defineProps<{ task: AnalysisTask; initialId?: string }>()
const emit = defineEmits<{ updated: [task: AnalysisTask] }>()
const { t } = useI18n()
const client = createAnalysisClient()
const panel = ref<HTMLElement>()
const preview = ref<AnalysisMaterialPreview | null>(null)
const pendingRemoval = ref<AnalysisMaterial | null>(null)
const removalOpen = ref(false)
const searchQuery = ref('')
const activeQuery = ref('')
const searchResult = ref<AnalysisMaterialSearchResult | null>(null)
const searching = ref(false)
let searchToken = 0
function requestRemoval(item: AnalysisMaterial) {
  pendingRemoval.value = item
  removalOpen.value = true
}
const selected = ref('')
const error = ref('')
const notice = ref('')
const working = ref(false)

function formatError(cause: unknown): string {
  const code = cause instanceof Error ? cause.message : ''
  return AnalysisErrorCodes.some((item) => item === code)
    ? t('analysis.errors.' + code)
    : t('analysis.errors.STORAGE_ERROR')
}

async function act(action: () => Promise<void>) {
  if (working.value) return
  error.value = ''
  notice.value = ''
  working.value = true
  try {
    await action()
  } catch (cause) {
    error.value = formatError(cause)
  } finally {
    working.value = false
  }
}

async function executeSearch(queryText: string) {
  const trimmed = queryText.trim()
  if (!trimmed) {
    clearSearch()
    return
  }
  const token = ++searchToken
  const targetTaskId = props.task.id
  searching.value = true
  error.value = ''
  try {
    const result = await client.searchMaterials(targetTaskId, trimmed)
    if (token !== searchToken || props.task.id !== targetTaskId) return
    activeQuery.value = trimmed
    searchResult.value = result
  } catch (cause) {
    if (token !== searchToken || props.task.id !== targetTaskId) return
    error.value = formatError(cause)
  } finally {
    if (token === searchToken) searching.value = false
  }
}

function clearSearch() {
  searchToken += 1
  searchQuery.value = ''
  activeQuery.value = ''
  searchResult.value = null
  searching.value = false
}

async function pick() {
  await act(async () => {
    const old = new Set(props.task.materials?.map((item) => item.id))
    const updated = await client.pickMaterials(props.task.id)
    const added = updated.materials?.filter((item) => !old.has(item.id)) ?? []
    emit('updated', updated)
    if (added.length) notice.value = t('analysis.materials.added', { count: added.length })
    if (activeQuery.value) {
      await executeSearch(activeQuery.value)
    }
  })
}
function closePreview() {
  preview.value = null
  selected.value = ''
}
async function inspect(id: string) {
  if (working.value) return
  selected.value = id
  preview.value = null
  await act(async () => {
    preview.value = await client.previewMaterial(props.task.id, id)
  })
}
async function save(id: string) {
  await act(async () => {
    if (await client.saveMaterial(props.task.id, id)) notice.value = t('analysis.materials.saved')
  })
}
async function remove() {
  const entry = pendingRemoval.value
  if (!entry) return
  await act(async () => {
    const updated = await client.removeMaterial(props.task.id, entry.id)
    emit('updated', updated)
    if (selected.value === entry.id) {
      selected.value = ''
      preview.value = null
    }
    pendingRemoval.value = null
    removalOpen.value = false
    notice.value = t('analysis.materials.removed')
    if (activeQuery.value) {
      await executeSearch(activeQuery.value)
    }
  })
}
watch(
  () => props.task.id,
  () => {
    clearSearch()
    closePreview()
    error.value = ''
    notice.value = ''
  }
)
watch(
  () => props.initialId,
  async (id) => {
    if (!id || !props.task.materials?.some((item) => item.id === id)) return
    await inspect(id)
    await nextTick()
    panel.value?.scrollIntoView({ block: 'nearest', behavior: 'instant' })
  },
  { immediate: true }
)
watch(
  () => props.task.materials,
  (items) => {
    const ids = new Set(items?.map((item) => item.id) ?? [])
    if (selected.value && !ids.has(selected.value)) {
      selected.value = ''
      preview.value = null
    }
    if (searchResult.value) {
      const remaining = searchResult.value.matches.filter((match) => ids.has(match.material.id))
      if (remaining.length !== searchResult.value.matches.length) {
        searchResult.value = {
          ...searchResult.value,
          searchedCount: ids.size,
          matches: remaining
        }
      }
    }
  }
)
onBeforeUnmount(() => {
  searchToken += 1
})
const size = (bytes: number) =>
  new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 }).format(bytes / 1024) + ' KB'
</script>

<template>
  <section
    ref="panel"
    class="materials-panel"
    data-testid="analysis-materials"
    :aria-label="t('analysis.materials.title')"
    :aria-busy="working"
  >
    <div class="materials-heading">
      <h2>{{ t('analysis.materials.title') }}</h2>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="material-add"
        :disabled="working"
        @click="pick"
      >
        <Icon icon="lucide:paperclip" aria-hidden="true" />{{ t('analysis.materials.add') }}
      </Button>
    </div>
    <p v-if="error" class="material-error" role="alert" data-testid="material-error">{{ error }}</p>
    <p v-if="notice" role="status" data-testid="material-notice">{{ notice }}</p>
    <form
      v-if="task.materials?.length || activeQuery"
      class="material-search-bar"
      data-testid="material-search-form"
      @submit.prevent="executeSearch(searchQuery)"
    >
      <Input
        v-model="searchQuery"
        type="search"
        class="material-search-input"
        data-testid="material-search-input"
        :placeholder="t('analysis.materials.searchPlaceholder')"
        :aria-label="t('analysis.materials.searchPlaceholder')"
        :disabled="working || searching"
      />
      <Button
        type="submit"
        variant="outline"
        size="sm"
        data-testid="material-search-submit"
        :disabled="working || searching || !searchQuery.trim()"
      >
        <Icon icon="lucide:search" aria-hidden="true" />{{ t('analysis.materials.searchButton') }}
      </Button>
      <Button
        v-if="activeQuery || searchQuery"
        type="button"
        variant="ghost"
        size="sm"
        data-testid="material-search-clear"
        :disabled="working || searching"
        @click="clearSearch"
      >
        {{ t('analysis.materials.searchClear') }}
      </Button>
    </form>
    <div v-if="searchResult" class="material-search-results" data-testid="material-search-results">
      <p class="materials-muted" data-testid="material-search-summary">
        {{
          t('analysis.materials.searchSummary', {
            matches: searchResult.matches.length,
            total: searchResult.searchedCount,
            query: searchResult.query
          })
        }}
      </p>
      <p
        v-if="!searchResult.matches.length"
        class="materials-muted"
        data-testid="material-search-empty"
      >
        {{ t('analysis.materials.searchEmpty') }}
      </p>
      <ul v-else class="material-search-list">
        <li
          v-for="match in searchResult.matches"
          :key="match.material.id"
          :data-testid="'material-search-hit-' + match.material.id"
        >
          <div class="material-search-hit-head">
            <button
              type="button"
              class="material-name"
              :data-testid="'material-search-open-' + match.material.id"
              :disabled="working"
              @click="inspect(match.material.id)"
            >
              <Icon
                :icon="match.material.kind === 'pdf' ? 'lucide:file-text' : 'lucide:paperclip'"
                aria-hidden="true"
              />
              <span>{{ match.material.name }}</span>
            </button>
            <span class="materials-muted">
              {{ t('analysis.materials.matchedIn.' + match.matchedIn) }} ·
              {{ t('analysis.materials.matchCount', { count: match.matchCount }) }}
            </span>
          </div>
          <p
            v-if="match.snippet"
            class="material-search-snippet"
            :data-testid="'material-search-snippet-' + match.material.id"
            v-text="match.snippet"
          />
        </li>
      </ul>
      <p
        v-if="searchResult.skippedPdfCount > 0"
        class="materials-muted"
        data-testid="material-search-pdf-note"
      >
        {{ t('analysis.materials.searchPdfNote', { count: searchResult.skippedPdfCount }) }}
      </p>
      <p
        v-if="searchResult.skippedUnreadableCount > 0"
        class="material-error"
        data-testid="material-search-unreadable-note"
      >
        {{
          t('analysis.materials.searchUnreadableNote', {
            count: searchResult.skippedUnreadableCount
          })
        }}
      </p>
    </div>
    <p v-if="!task.materials?.length" class="materials-muted">
      {{ t('analysis.materials.empty') }}
    </p>
    <ul v-else class="materials-list">
      <li v-for="item in task.materials" :key="item.id" :data-testid="'material-row-' + item.id">
        <button
          type="button"
          class="material-name"
          :aria-current="selected === item.id ? 'true' : undefined"
          :data-testid="'material-open-' + item.id"
          :disabled="working"
          @click="inspect(item.id)"
        >
          <Icon
            :icon="item.kind === 'pdf' ? 'lucide:file-text' : 'lucide:paperclip'"
            aria-hidden="true"
          />
          <span>{{ item.name }}</span>
        </button>
        <span class="materials-muted">{{ size(item.bytes) }}</span>
        <div class="material-actions">
          <Button
            type="button"
            variant="outline"
            size="sm"
            :data-testid="'material-save-' + item.id"
            :disabled="working"
            @click="save(item.id)"
          >
            {{ t('analysis.materials.saveCopy') }}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            :data-testid="'material-remove-' + item.id"
            :disabled="working"
            @click="requestRemoval(item)"
          >
            {{ t('analysis.materials.remove') }}
          </Button>
        </div>
      </li>
    </ul>
    <div v-if="preview" class="material-preview" data-testid="material-preview">
      <div class="materials-heading">
        <h3>{{ preview.material.name }}</h3>
        <Button type="button" variant="ghost" size="sm" @click="closePreview">
          {{ t('analysis.materials.close') }}
        </Button>
      </div>
      <template v-if="preview.text !== null">
        <p v-if="preview.truncated" class="materials-muted">
          {{ t('analysis.materials.truncated') }}
        </p>
        <pre tabindex="0" data-testid="material-text" v-text="preview.text" />
      </template>
      <p v-else class="materials-muted">{{ t('analysis.materials.pdf') }}</p>
      <p class="materials-muted material-digest">SHA-256 · {{ preview.material.sha256 }}</p>
    </div>
    <AlertDialog v-model:open="removalOpen">
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{{ t('analysis.materials.removeTitle') }}</AlertDialogTitle>
          <AlertDialogDescription>{{
            t('analysis.materials.removeDescription', { name: pendingRemoval?.name ?? '' })
          }}</AlertDialogDescription>
        </AlertDialogHeader>
        <p v-if="error" role="alert" class="material-error">{{ error }}</p>
        <AlertDialogFooter>
          <AlertDialogCancel>{{ t('analysis.cancel') }}</AlertDialogCancel>
          <AlertDialogAsyncAction
            data-testid="material-confirm-remove"
            variant="destructive"
            :disabled="working"
            @click="remove"
            >{{ t('analysis.materials.remove') }}</AlertDialogAsyncAction
          >
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </section>
</template>

<style scoped>
.materials-panel {
  display: grid;
  gap: 8px;
  padding: 12px 0;
  margin: 0 24px;
  border-bottom: 1px solid var(--border);
}
.materials-heading,
.material-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
h2,
h3 {
  font-size: 0.925rem;
  font-weight: 650;
  overflow-wrap: anywhere;
}
.materials-muted,
.material-error {
  font-size: 0.8125rem;
}
.materials-muted {
  color: var(--muted-foreground);
}
.material-error {
  color: var(--destructive);
}
.materials-list {
  margin: 0;
  padding: 0;
  list-style: none;
}
.materials-list li {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
  gap: 12px;
  padding: 5px 0;
  border-top: 1px solid var(--border);
}
.material-name {
  display: flex;
  gap: 7px;
  align-items: center;
  text-align: start;
  min-width: 0;
  overflow-wrap: anywhere;
  color: var(--analysis-blue);
  font-weight: 550;
  font-size: 0.875rem;
}
.material-name[aria-current],
.material-name:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}
.material-name svg {
  flex: none;
}
.material-preview {
  display: grid;
  gap: 6px;
  background: var(--muted);
  padding: 8px 12px;
}
.material-preview pre {
  padding: 9px 10px;
  background: var(--background);
  font-size: 0.8125rem;
  white-space: pre-wrap;
  overflow: auto;
  overflow-wrap: anywhere;
  max-height: 280px;
}
.material-digest {
  word-break: break-all;
}
.material-search-bar {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.material-search-input {
  flex: 1 1 200px;
  min-width: 0;
  height: 32px;
}
.material-search-results {
  display: grid;
  gap: 6px;
  padding: 8px 12px;
  background: var(--muted);
  border-radius: 6px;
}
.material-search-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 8px;
}
.material-search-list li {
  display: grid;
  gap: 4px;
  padding-top: 6px;
  border-top: 1px solid var(--border);
}
.material-search-list li:first-child {
  padding-top: 0;
  border-top: 0;
}
.material-search-hit-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.material-search-snippet {
  margin: 0;
  font-size: 0.8125rem;
  color: var(--foreground);
  overflow-wrap: anywhere;
}
@media (max-width: 850px) {
  .materials-panel {
    margin-inline: 12px;
  }
  .materials-list li {
    grid-template-columns: minmax(0, 1fr) auto;
  }
  .material-actions {
    grid-column: 1 / -1;
    justify-content: start;
  }
}
</style>
