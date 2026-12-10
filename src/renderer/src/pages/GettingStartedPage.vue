<script setup lang="ts">
import { useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import TaskGettingStarted from '@/components/analysis/TaskGettingStarted.vue'
import { useSessionStore } from '@/stores/ui/session'

const { t } = useI18n()
const router = useRouter()
const sessionStore = useSessionStore()

const handleBack = () => {
  void router.push({ name: 'chat' })
}

const handleNewTask = async () => {
  await router.push({ name: 'chat' })
  await sessionStore.startNewConversation({ refresh: true })
}

const handleGuideAction = (kind: 'model' | 'task' | 'data' | 'file' | 'advanced' | 'manual') => {
  if (kind === 'model') {
    void router.push({ name: 'in-app-settings', params: { section: 'provider' } })
    return
  }
  if (kind === 'advanced') {
    void router.push({ name: 'plugins-skills' })
    return
  }
  void router.push({ name: 'analysis' })
}
</script>

<template>
  <div class="flex h-full min-h-0 w-full flex-col bg-background">
    <header
      class="flex h-11 shrink-0 items-center justify-between border-b border-border/70 px-5 window-drag-region"
    >
      <span class="text-sm font-medium text-foreground">{{ t('analysis.guide.title') }}</span>
      <button
        type="button"
        class="window-no-drag-region inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        @click="handleNewTask"
      >
        <Icon icon="lucide:plus" class="size-3.5" />
        <span>{{ t('analysis.newTask') }}</span>
      </button>
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto">
      <TaskGettingStarted
        :has-task="false"
        :has-files="false"
        :has-results="false"
        :busy="false"
        @back="handleBack"
        @action="handleGuideAction"
      />
    </div>
  </div>
</template>

<style scoped>
.window-drag-region {
  -webkit-app-region: drag;
}
.window-no-drag-region {
  -webkit-app-region: no-drag;
}
</style>
