<template>
  <div data-testid="in-app-settings-page" class="flex h-full min-h-0 w-full flex-col bg-background">
    <header
      class="flex h-11 shrink-0 items-center justify-between border-b border-border/70 px-5 window-drag-region"
    >
      <span class="text-sm font-medium text-foreground">{{ t('routes.settings') }}</span>
      <button
        type="button"
        class="window-no-drag-region inline-flex h-7 items-center gap-1.5 rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        @click="handleNewTask"
      >
        <Icon icon="lucide:plus" class="size-3.5" />
        <span>{{ t('analysis.newTask') }}</span>
      </button>
    </header>

    <div
      class="flex h-9 shrink-0 items-center gap-1.5 border-b border-border/60 px-5 text-xs text-muted-foreground"
    >
      <span>{{ t('routes.settings') }}</span>
      <Icon icon="lucide:chevron-right" class="size-3 opacity-60" />
      <span>{{ activeGroupLabel }}</span>
      <Icon icon="lucide:chevron-right" class="size-3 opacity-60" />
      <span class="font-medium text-foreground">{{ activeItemLabel }}</span>
    </div>

    <div class="flex min-h-0 flex-1 overflow-hidden">
      <aside
        data-testid="settings-navigation"
        class="w-52 shrink-0 overflow-y-auto border-r border-border/70 bg-background px-3 py-4"
      >
        <div class="mb-3 px-2 text-sm font-semibold text-foreground">
          {{ t('routes.settings') }}
        </div>
        <div class="flex flex-col gap-5">
          <div v-for="group in groupedItems" :key="group.key" class="flex flex-col gap-1">
            <div class="px-2 text-[11px] font-medium text-muted-foreground/80">
              {{ group.label }}
            </div>
            <button
              v-for="item in group.items"
              :key="item.routeName"
              type="button"
              :data-testid="getTabTestId(item.routeName)"
              class="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors"
              :class="
                activeRouteName === item.routeName
                  ? 'bg-accent text-foreground font-medium'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              "
              @click="selectSection(item.routeName)"
            >
              <Icon :icon="item.icon" class="size-4 shrink-0" />
              <span class="truncate">{{ t(item.titleKey) }}</span>
            </button>
          </div>
        </div>
      </aside>

      <div class="min-h-0 flex-1 overflow-hidden bg-background">
        <component :is="activeComponent" v-if="activeComponent" :key="activeRouteName" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Icon } from '@iconify/vue'
import { settingsRouteComponents } from '../../settings/settingsRouteComponents'
import { useProviderStore } from '@/stores/providerStore'
import { useModelStore } from '@/stores/modelStore'
import { useSessionStore } from '@/stores/ui/session'

type SettingsRouteKey = keyof typeof settingsRouteComponents

interface NavEntry {
  routeName: SettingsRouteKey
  slug: string
  titleKey: string
  icon: string
}

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const providerStore = useProviderStore()
const modelStore = useModelStore()
const sessionStore = useSessionStore()

const groupedItems = computed<Array<{ key: string; label: string; items: NavEntry[] }>>(() => [
  {
    key: 'basic',
    label: t('settings.controlCenter.groups.setup'),
    items: [
      {
        routeName: 'settings-overview',
        slug: 'overview',
        titleKey: 'routes.settings-overview',
        icon: 'lucide:gauge'
      },
      {
        routeName: 'settings-common',
        slug: 'common',
        titleKey: 'routes.settings-common',
        icon: 'lucide:settings'
      },
      {
        routeName: 'settings-display',
        slug: 'display',
        titleKey: 'routes.settings-display',
        icon: 'lucide:monitor'
      },
      {
        routeName: 'settings-notifications-hooks',
        slug: 'notifications-hooks',
        titleKey: 'routes.settings-notifications-hooks',
        icon: 'lucide:bell'
      },
      {
        routeName: 'settings-prompt',
        slug: 'prompt',
        titleKey: 'routes.settings-prompt',
        icon: 'lucide:book-open-text'
      },
      {
        routeName: 'settings-shortcut',
        slug: 'shortcut',
        titleKey: 'routes.settings-shortcut',
        icon: 'lucide:keyboard'
      }
    ]
  },
  {
    key: 'agent',
    label: t('settings.controlCenter.groups.models'),
    items: [
      {
        routeName: 'settings-provider',
        slug: 'provider',
        titleKey: 'routes.settings-provider',
        icon: 'lucide:cloud-cog'
      },
      {
        routeName: 'settings-memory',
        slug: 'memory',
        titleKey: 'routes.settings-memory',
        icon: 'lucide:brain'
      },
      {
        routeName: 'settings-knowledge-base',
        slug: 'knowledge-base',
        titleKey: 'routes.settings-knowledge-base',
        icon: 'lucide:book-marked'
      },
      {
        routeName: 'settings-deepchat-agents',
        slug: 'deepchat-agents',
        titleKey: 'routes.settings-deepchat-agents',
        icon: 'lucide:bot'
      },
      {
        routeName: 'settings-acp',
        slug: 'acp',
        titleKey: 'routes.settings-acp',
        icon: 'lucide:shield-check'
      }
    ]
  },
  {
    key: 'data',
    label: t('settings.controlCenter.groups.system'),
    items: [
      {
        routeName: 'settings-database',
        slug: 'database',
        titleKey: 'routes.settings-database',
        icon: 'lucide:database'
      },
      {
        routeName: 'settings-environments',
        slug: 'environments',
        titleKey: 'routes.settings-environments',
        icon: 'lucide:folders'
      },
      {
        routeName: 'settings-toolchains',
        slug: 'toolchains',
        titleKey: 'routes.settings-toolchains',
        icon: 'lucide:hammer'
      },
      {
        routeName: 'settings-about',
        slug: 'about',
        titleKey: 'routes.settings-about',
        icon: 'lucide:info'
      }
    ]
  }
])

const allEntries = computed(() => groupedItems.value.flatMap((group) => group.items))

const activeRouteName = computed<SettingsRouteKey>(() => {
  const raw = String(route.params.section ?? 'provider').trim()
  const matched = allEntries.value.find((entry) => entry.slug === raw || entry.routeName === raw)
  return matched?.routeName ?? 'settings-provider'
})

const activeGroupLabel = computed(() => {
  const found = groupedItems.value.find((group) =>
    group.items.some((item) => item.routeName === activeRouteName.value)
  )
  return found?.label ?? t('settings.controlCenter.groups.models')
})

const activeItemLabel = computed(() => {
  const found = allEntries.value.find((item) => item.routeName === activeRouteName.value)
  return found ? t(found.titleKey) : t('routes.settings-provider')
})

const componentCache = new Map<SettingsRouteKey, ReturnType<typeof defineAsyncComponent>>()

const activeComponent = computed(() => {
  const key = activeRouteName.value
  let comp = componentCache.get(key)
  if (!comp) {
    const loader = settingsRouteComponents[key]
    if (!loader) return null
    comp = defineAsyncComponent(loader)
    componentCache.set(key, comp)
  }
  return comp
})

const getTabTestId = (name: string) => `settings-tab-${name.replace(/^settings-/, '')}`

const selectSection = (routeName: SettingsRouteKey) => {
  const entry = allEntries.value.find((item) => item.routeName === routeName)
  if (!entry) return
  void router.push({ name: 'in-app-settings', params: { section: entry.slug } })
}

const handleNewTask = async () => {
  await router.push({ name: 'chat' })
  await sessionStore.startNewConversation({ refresh: true })
}

const ensureStoresReady = async () => {
  if (!providerStore.initialized) {
    await Promise.resolve(
      providerStore.ensureInitialized?.() ?? providerStore.initialize?.()
    ).catch(() => undefined)
  }
  if (!modelStore.initialized) {
    await Promise.resolve(modelStore.initialize?.()).catch(() => undefined)
  }
}

watch(
  activeRouteName,
  (name) => {
    if (name === 'settings-provider') {
      void ensureStoresReady()
    }
  },
  { immediate: true }
)

onMounted(() => {
  void ensureStoresReady()
})
</script>

<style scoped>
.window-drag-region {
  -webkit-app-region: drag;
}
.window-no-drag-region {
  -webkit-app-region: no-drag;
}
</style>
