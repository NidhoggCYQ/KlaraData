<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import DcButton from '@dc-ui/components/button/DcButton.vue'
import { createAnalysisClient } from '@api/AnalysisClient'

const { t } = useI18n()
const client = createAnalysisClient()
const action = ref<'export' | 'restore'>()
const error = ref('')
const message = ref('')
const restored = ref('')

async function run(method: 'export' | 'restore') {
  if (action.value) return
  action.value = method
  error.value = ''
  message.value = ''
  restored.value = ''
  try {
    const result = await (method === 'export'
      ? client.exportProjectBackup()
      : client.restoreProjectBackup())
    if (result.status === 'error') {
      error.value = t('analysis.backup.errors.' + result.code)
    } else if (result.status === 'done') {
      message.value = t(
        'analysis.backup.' + (method === 'export' ? 'exported' : 'restored'),
        result
      )
      if (method === 'restore') restored.value = result.path
    }
  } catch {
    error.value = t('analysis.backup.errors.storage')
  } finally {
    action.value = undefined
  }
}
</script>

<template>
  <section
    class="rounded-xl border border-border bg-card/30 p-4"
    :aria-label="t('analysis.backup.title')"
    :aria-busy="!!action"
    data-testid="analysis-backup-card"
  >
    <div class="flex flex-col gap-4">
      <div class="space-y-1">
        <h2 class="flex items-center gap-2 text-sm font-semibold">
          <Icon icon="lucide:archive" class="size-4" aria-hidden="true" />
          {{ t('analysis.backup.title') }}
        </h2>
        <p class="text-sm text-muted-foreground">{{ t('analysis.backup.description') }}</p>
      </div>
      <div class="flex flex-col gap-2 sm:flex-row">
        <DcButton
          variant="outline"
          :disabled="!!action"
          data-testid="analysis-backup-export"
          @click="run('export')"
        >
          {{ t('analysis.backup.export') }}
        </DcButton>
        <DcButton
          variant="outline"
          :disabled="!!action"
          data-testid="analysis-backup-restore"
          @click="run('restore')"
        >
          {{ t('analysis.backup.restore') }}
        </DcButton>
      </div>
      <p v-if="action" role="status" class="text-sm text-muted-foreground">
        {{ t('analysis.backup.working') }}
      </p>
      <p
        v-if="error"
        role="alert"
        data-testid="analysis-backup-error"
        class="text-sm text-destructive"
      >
        {{ error }}
      </p>
      <p
        v-if="message"
        role="status"
        data-testid="analysis-backup-status"
        class="break-all text-sm"
      >
        {{ message }}
      </p>
      <div v-if="restored" class="space-y-1 text-sm">
        <p class="text-muted-foreground">{{ t('analysis.backup.openProfile') }}</p>
        <code class="block select-all break-all" data-testid="analysis-backup-profile">{{
          restored
        }}</code>
      </div>
    </div>
  </section>
</template>
