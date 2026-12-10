<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref } from 'vue'
import { watchDebounced } from '@vueuse/core'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { Button } from '@shadcn/components/ui/button'
import { Input } from '@shadcn/components/ui/input'
import { createAnalysisClient } from '@api/AnalysisClient'
import { AnalysisErrorCodes } from '@shared/analysis'
import {
  AnalysisArtifactPurposeSchema,
  type AnalysisArtifact,
  type AnalysisArtifactPage
} from '@shared/analysisArtifacts'

const emit = defineEmits<{ back: []; open: [item: AnalysisArtifact] }>()
const { t } = useI18n()
const client = createAnalysisClient()
const query = ref('')
const purpose = ref<AnalysisArtifact['purpose'] | ''>('')
const page = ref<AnalysisArtifactPage>({ items: [], total: 0, next: null })
const offset = ref(0)
const loading = ref(true)
const saving = ref(false)
const error = ref('')
const notice = ref('')
let version = 0

function showError(cause: unknown) {
  const code =
    cause instanceof Error &&
    AnalysisErrorCodes.includes(cause.message as (typeof AnalysisErrorCodes)[number])
      ? cause.message
      : 'STORAGE_ERROR'
  error.value = t(`analysis.errors.${code}`)
}

async function load(at = 0) {
  const token = ++version
  loading.value = true
  error.value = ''
  try {
    const result = await client.artifacts({
      query: query.value,
      purpose: purpose.value || undefined,
      offset: at
    })
    if (token !== version) return
    page.value = result
    offset.value = at
  } catch (cause) {
    if (token === version) showError(cause)
  } finally {
    if (token === version) loading.value = false
  }
}

async function saveBundle(item: AnalysisArtifact) {
  if (saving.value) return
  saving.value = true
  error.value = ''
  notice.value = ''
  try {
    const path = await client.saveReport(item.taskId, item.id, 'bundle')
    if (path) notice.value = t('analysis.reports.saved', { path })
  } catch (cause) {
    showError(cause)
  } finally {
    saving.value = false
  }
}

function status(item: AnalysisArtifact) {
  if (['present', 'missing', 'changed'].includes(item.status))
    return t(`analysis.artifacts.status.${item.status}`)
  return t(`analysis.reports.status.${item.status}`)
}

onMounted(() => void load())
watchDebounced([query, purpose], () => void load(), { debounce: 200, maxWait: 800 })
onBeforeUnmount(() => {
  version++
})
</script>

<template>
  <section
    class="artifact-center"
    data-testid="analysis-artifact-center"
    :aria-busy="loading || saving"
  >
    <header class="artifact-heading">
      <h1>{{ t('analysis.artifacts.title') }}</h1>
      <Button type="button" variant="outline" size="sm" @click="emit('back')">
        {{ t('analysis.artifacts.back') }}
      </Button>
    </header>

    <form class="artifact-filters" @submit.prevent="load()">
      <Input
        v-model="query"
        maxlength="160"
        data-testid="artifact-search"
        :placeholder="t('analysis.artifacts.search')"
        :aria-label="t('analysis.artifacts.search')"
      />
      <select
        v-model="purpose"
        data-testid="artifact-purpose"
        :aria-label="t('analysis.artifacts.purpose')"
      >
        <option value="">{{ t('analysis.artifacts.allPurposes') }}</option>
        <option v-for="value in AnalysisArtifactPurposeSchema.options" :key="value" :value="value">
          {{ t(`analysis.artifacts.purposes.${value}`) }}
        </option>
      </select>
      <Button type="button" variant="outline" :disabled="loading || saving" @click="load(offset)">
        {{ t('analysis.reports.refresh') }}
      </Button>
    </form>
    <p v-if="error" class="analysis-notice" role="alert" data-testid="artifact-error">
      {{ error }}
    </p>
    <p v-if="notice" class="analysis-muted" role="status" data-testid="artifact-saved">
      {{ notice }}
    </p>
    <p v-if="loading && !page.items.length" class="analysis-muted" role="status">
      {{ t('common.loading') }}
    </p>
    <p v-else-if="!page.items.length" class="analysis-muted" role="status">
      {{ t('analysis.artifacts.empty') }}
    </p>
    <div v-else class="artifact-table">
      <table>
        <thead>
          <tr>
            <th scope="col">{{ t('analysis.artifacts.name') }}</th>
            <th scope="col">{{ t('analysis.artifacts.purpose') }}</th>
            <th scope="col">{{ t('analysis.artifacts.task') }}</th>
            <th scope="col">{{ t('analysis.artifacts.state') }}</th>
            <th scope="col">
              <span class="sr-only">{{ t('analysis.artifacts.actions') }}</span>
            </th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="item in page.items"
            :key="item.kind + item.taskId + item.id"
            :data-testid="'artifact-row-' + item.id"
            :data-artifact-status="item.status"
          >
            <td>
              <button
                type="button"
                class="artifact-link"
                :title="item.name"
                :data-testid="'artifact-open-' + item.id"
                @click="emit('open', item)"
              >
                <Icon
                  :icon="
                    item.kind === 'report'
                      ? 'lucide:file-text'
                      : item.kind === 'material'
                        ? 'lucide:paperclip'
                        : 'lucide:file-spreadsheet'
                  "
                  aria-hidden="true"
                />
                <span>{{ item.name }}</span>
              </button>
            </td>
            <td>{{ t(`analysis.artifacts.purposes.${item.purpose}`) }}</td>
            <td>{{ item.taskTitle }}</td>
            <td>{{ status(item) }}</td>
            <td>
              <Button
                v-if="item.kind === 'report' && item.status === 'ready'"
                type="button"
                variant="outline"
                size="sm"
                :disabled="saving"
                :data-testid="'artifact-bundle-' + item.id"
                @click="saveBundle(item)"
              >
                {{ t('analysis.reports.saveBundle') }}
              </Button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <footer v-if="page.total > 50" class="artifact-pages">
      <Button
        type="button"
        variant="outline"
        size="sm"
        :disabled="loading || !offset"
        @click="load(Math.max(0, offset - 50))"
      >
        {{ t('analysis.artifacts.previous') }}
      </Button>
      <p aria-live="polite">{{ offset + 1 }}–{{ offset + page.items.length }} / {{ page.total }}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        :disabled="loading || page.next === null"
        @click="load(page.next ?? offset)"
      >
        {{ t('analysis.artifacts.next') }}
      </Button>
    </footer>
  </section>
</template>

<style scoped>
.artifact-center {
  width: min(1150px, 100%);
  margin-inline: auto;
  padding: 28px clamp(16px, 4vw, 36px);
}
.artifact-heading,
.artifact-filters,
.artifact-pages {
  display: flex;
  align-items: center;
  gap: 12px;
}
.artifact-heading {
  justify-content: space-between;
  margin-bottom: 22px;
}
.artifact-heading h1 {
  font-size: 22px;
  font-weight: 650;
  margin: 0;
}
.artifact-filters {
  flex-wrap: wrap;
  margin-bottom: 18px;
}
.artifact-filters input {
  flex: 1 1 220px;
  width: auto;
}
.artifact-filters select {
  width: auto;
  flex: 0 1 200px;
  min-height: 36px;
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 6px;
  background: var(--background);
  color: var(--foreground);
  padding-inline: 10px;
}
.artifact-table {
  overflow-x: auto;
  border: 1px solid var(--border);
  border-radius: 8px;
}
.artifact-table table {
  min-width: 660px;
  width: 100%;
  text-align: start;
  font-size: 13px;
}
.artifact-table :is(th, td) {
  border-bottom: 1px solid var(--border);
  padding: 12px 10px;
  text-align: start;
  vertical-align: middle;
  overflow-wrap: anywhere;
}
.artifact-table th {
  font-weight: 600;
  color: var(--analysis-muted);
}
.artifact-table tbody tr:last-child td {
  border-bottom: 0;
}
.artifact-link {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font: inherit;
  color: var(--foreground);
  text-align: start;
  cursor: pointer;
}
.artifact-link:hover span {
  text-decoration: underline;
}
.artifact-link:focus-visible,
.artifact-filters select:focus-visible {
  outline: 2px solid var(--analysis-blue);
  outline-offset: 3px;
}
.artifact-link svg {
  flex: none;
  color: var(--analysis-muted);
}
.artifact-pages {
  justify-content: center;
  margin-top: 16px;
  color: var(--analysis-muted);
  font-size: 13px;
}
</style>
