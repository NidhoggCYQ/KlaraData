<template>
  <div data-testid="plugins-hub-page" class="flex h-full min-h-0 w-full flex-col bg-background">
    <!-- Top bar matching SemaPath 1:1 -->
    <header
      class="flex h-11 shrink-0 items-center justify-between border-b border-border/70 px-5 window-drag-region"
    >
      <span class="text-sm font-medium text-foreground">
        {{ t('analysis.extensions.title') }}
      </span>
      <div class="window-no-drag-region flex items-center gap-2">
        <RouterLink
          :to="{ name: 'analysis' }"
          data-testid="plugins-back-to-analysis"
          class="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Icon icon="lucide:chart-no-axes-combined" class="size-3.5" />
          <span>{{ t('settings.pluginsHub.backToWorkbench') }}</span>
        </RouterLink>
        <button
          type="button"
          class="inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          @click="handleNewTask"
        >
          <Icon icon="lucide:plus" class="size-3.5" />
          <span>{{ t('analysis.newTask') }}</span>
        </button>
      </div>
    </header>

    <!-- Header & 4-tab underline navigation -->
    <div class="shrink-0 px-8 pt-6">
      <h1 class="text-[22px] font-semibold tracking-tight text-foreground">
        {{ t('analysis.extensions.title') }}
      </h1>
      <p class="mt-1.5 text-xs text-muted-foreground">
        {{ t('analysis.extensions.subtitle') }}
      </p>

      <div class="mt-5 border-b border-border/70">
        <nav class="flex min-w-0 items-center gap-1" :aria-label="t('analysis.extensions.title')">
          <button
            type="button"
            data-testid="plugins-open-settings-security"
            class="inline-flex h-9 items-center gap-2 border-b-2 border-transparent px-3 text-[13px] text-muted-foreground transition-colors hover:text-foreground"
            @click="openSettingsSurface"
          >
            <Icon icon="lucide:sliders-horizontal" class="size-3.5" />
            <span>{{ t('analysis.extensions.tabTools') }}</span>
          </button>

          <RouterLink
            v-for="tab in tabs"
            :key="tab.name"
            :to="{ name: tab.name }"
            class="inline-flex h-9 items-center gap-2 border-b-2 px-3 text-[13px] transition-colors"
            :class="
              activeTab === tab.key
                ? 'border-foreground font-medium text-foreground'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            "
          >
            <Icon :icon="tab.icon" class="size-3.5" />
            <span>{{ t(tab.titleKey) }}</span>
          </RouterLink>
        </nav>
      </div>

      <p
        v-if="scopeBannerText"
        data-testid="plugins-hub-scope-banner"
        class="mt-2.5 text-xs leading-5 text-muted-foreground"
      >
        {{ scopeBannerText }}
      </p>
    </div>

    <div v-if="!isAcpUnavailable" class="min-h-0 flex-1 overflow-hidden">
      <RouterView />
    </div>

    <section
      v-else
      data-testid="plugins-acp-unavailable"
      role="status"
      class="flex min-h-0 flex-1 items-center justify-center px-6 py-12"
    >
      <div class="flex max-w-md flex-col items-center text-center">
        <div
          class="flex size-12 items-center justify-center rounded-xl border border-border bg-muted/40"
        >
          <Icon icon="lucide:unplug" class="size-6 text-muted-foreground" aria-hidden="true" />
        </div>
        <h2 class="mt-4 text-xl font-semibold tracking-normal">
          {{ t('settings.pluginsHub.acpUnavailableTitle') }}
        </h2>
        <p class="mt-2 text-sm leading-6 text-muted-foreground">
          {{ t('settings.pluginsHub.acpUnavailableDescription') }}
        </p>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { useAgentStore } from '@/stores/ui/agent'
import { useSessionStore } from '@/stores/ui/session'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const agentStore = useAgentStore()
const sessionStore = useSessionStore()

const openSettingsSurface = () => {
  void router.push({ name: 'in-app-settings', params: { section: 'acp' } })
}

const handleNewTask = async () => {
  await router.push({ name: 'chat' })
  await sessionStore.startNewConversation({ refresh: true })
}

const tabs = [
  {
    key: 'skills',
    name: 'plugins-skills',
    titleKey: 'analysis.extensions.tabSkills',
    icon: 'lucide:wand-sparkles'
  },
  {
    key: 'mcp',
    name: 'plugins-mcp',
    titleKey: 'analysis.extensions.tabMcp',
    icon: 'lucide:server'
  },
  {
    key: 'plugins',
    name: 'plugins',
    titleKey: 'analysis.extensions.tabPlugins',
    icon: 'lucide:puzzle'
  }
] as const

const activeTab = computed(() => {
  const routeName = String(route.name ?? '')
  if (routeName.includes('skills')) {
    return 'skills'
  }
  if (routeName.includes('mcp')) {
    return 'mcp'
  }
  return 'plugins'
})

const selectedAgentName = computed(() => {
  const agent = agentStore.selectedAgent
  return agent?.name?.trim() || t('settings.pluginsHub.currentAgentFallback')
})

const scopeBannerText = computed(() => {
  if (activeTab.value === 'plugins') {
    return t('settings.pluginsHub.scopeGlobalPlugins')
  }
  if (activeTab.value === 'skills') {
    return ''
  }
  return t('settings.pluginsHub.scopeCurrentAgent', { agent: selectedAgentName.value })
})

const isAcpAgent = computed(() => {
  const agent = agentStore.selectedAgent
  return Boolean(agent && (agent.agentType ?? agent.type) === 'acp')
})

const isAcpUnavailable = computed(() => isAcpAgent.value && activeTab.value === 'mcp')
</script>

<style scoped>
.window-drag-region {
  -webkit-app-region: drag;
}
.window-no-drag-region {
  -webkit-app-region: no-drag;
}
</style>
