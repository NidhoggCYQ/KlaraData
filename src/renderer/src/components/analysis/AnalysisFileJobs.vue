<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Button } from '@shadcn/components/ui/button'
import { createAnalysisClient } from '@api/AnalysisClient'
import type { AnalysisFileJob } from '@shared/analysisFileExecution'

const props = defineProps<{ taskId: string }>()
const emit = defineEmits<{ source: [id: string] }>()
const { t } = useI18n()
const client = createAnalysisClient()
const jobs = ref<AnalysisFileJob[]>([])
const selected = ref('')
const job = computed(() => jobs.value.find((item) => item.id === selected.value))
const output = ref('')
const clipped = ref(false)
const pending = ref(false)
const error = ref('')
let cursor = 0
let loadedJob = ''
let stopped = false
let fetching = false
let timer: ReturnType<typeof setInterval> | undefined

async function refresh() {
  if (stopped || fetching) return
  fetching = true
  try {
    const items = await client.fileJobs(props.taskId)
    if (stopped) return
    jobs.value = items
    if (!items.some((item) => item.id === selected.value)) selected.value = items[0]?.id ?? ''
    const id = selected.value
    if (id !== loadedJob) {
      loadedJob = id
      output.value = ''
      cursor = 0
      clipped.value = false
    }
    if (!id || (cursor && job.value?.logCursor === cursor)) return
    const part = await client.fileJobLog(props.taskId, id, cursor)
    if (stopped || selected.value !== id) return
    const combined = (part.truncated ? '' : output.value) + part.output
    clipped.value ||= part.truncated || combined.length > 64 * 1024
    output.value = combined.slice(-64 * 1024)
    cursor = part.next
  } catch {
    if (!stopped) error.value = t('analysis.fileJobs.unavailable')
  } finally {
    fetching = false
  }
}
async function choose(event: Event) {
  selected.value = (event.target as HTMLSelectElement).value
  output.value = ''
  await refresh()
}
async function cancel() {
  if (pending.value || job.value?.state !== 'running') return
  pending.value = true
  error.value = ''
  try {
    await client.cancelFileJob(props.taskId, job.value.id)
    await refresh()
  } catch {
    error.value = t('analysis.fileJobs.stopFailed')
  } finally {
    pending.value = false
  }
}

onMounted(() => {
  void refresh()
  timer = setInterval(() => void refresh(), 1200)
})
onBeforeUnmount(() => {
  stopped = true
  if (timer) clearInterval(timer)
})
</script>

<template>
  <section v-if="jobs.length || error" class="file-job-panel" data-testid="analysis-file-jobs">
    <header class="file-job-heading">
      <h3>{{ t('analysis.fileJobs.title') }}</h3>
      <select
        v-if="jobs.length"
        :value="selected"
        :aria-label="t('analysis.fileJobs.select')"
        data-testid="file-job-select"
        @change="choose"
      >
        <option v-for="item in jobs" :key="item.id" :value="item.id">
          {{ new Date(item.startedAt).toLocaleString() }} ·
          {{ t(`analysis.fileJobs.status.${item.state}`) }} · {{ item.id.slice(0, 8) }}
        </option>
      </select>
    </header>
    <p v-if="error" class="analysis-notice" role="alert">{{ error }}</p>
    <template v-if="job">
      <div class="file-job-summary">
        <p
          class="analysis-muted"
          role="status"
          data-testid="file-job-state"
          :data-state="job.state"
        >
          {{ t(`analysis.fileJobs.status.${job.state}`) }}
          <span v-if="job.issue === 'cancelled'"> · {{ t('analysis.fileJobs.cancelled') }}</span>
          <span v-else-if="job.issue === 'timeout'"> · {{ t('analysis.fileJobs.timeout') }}</span>
          <span v-else-if="job.issue && job.state === 'failed'"> · {{ job.issue }}</span>
        </p>
        <Button
          v-if="job.state === 'running'"
          type="button"
          variant="outline"
          size="sm"
          data-testid="file-job-stop"
          :disabled="pending"
          @click="cancel"
        >
          {{ t('analysis.fileJobs.stop') }}
        </Button>
      </div>
      <p v-if="clipped" class="analysis-muted">{{ t('analysis.fileJobs.recent') }}</p>
      <pre v-if="output" class="file-job-log" data-testid="file-job-log">{{ output }}</pre>
      <p v-else class="analysis-muted">{{ t('analysis.fileJobs.noLog') }}</p>
      <div v-if="job.sources.length" class="file-job-results">
        <button
          v-for="source in job.sources"
          :key="source.id"
          type="button"
          class="evidence-link"
          :data-testid="'file-job-output-' + source.id"
          @click="emit('source', source.id)"
        >
          {{ source.name }}
        </button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.file-job-panel {
  padding: 16px 0;
  display: grid;
  gap: 10px;
}
.file-job-heading,
.file-job-summary,
.file-job-results {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 10px;
}
.file-job-heading h3,
.file-job-panel p {
  margin: 0;
}
.file-job-heading select {
  max-width: 100%;
  border: 1px solid var(--border);
  border-radius: 6px;
  padding: 6px 8px;
  background: var(--background);
  color: var(--foreground);
  font: inherit;
}
.file-job-log {
  max-height: 220px;
  overflow: auto;
  padding: 12px;
  margin: 0;
  border: 1px solid var(--border);
  border-radius: 7px;
  background: var(--background);
  color: var(--foreground);
  overflow-wrap: anywhere;
  white-space: pre-wrap;
  font-size: 12px;
}
.file-job-results {
  justify-content: flex-start;
}
</style>
