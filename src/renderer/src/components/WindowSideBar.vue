<template>
  <TooltipProvider :delay-duration="200">
    <div
      data-testid="window-sidebar"
      class="window-sidebar-shell flex h-full shrink-0 flex-col overflow-hidden bg-[var(--workbench-sidebar-bg)] window-drag-region transition-[width] duration-[var(--dc-motion-fast)] ease-[var(--dc-ease-out-express)] motion-reduce:transition-none"
      :class="collapsed ? 'w-12' : 'w-[208px]'"
    >
      <!-- Collapsed narrow rail -->
      <div
        v-if="collapsed"
        class="window-no-drag-region flex h-full w-12 flex-col items-center gap-1.5 py-2.5"
      >
        <DcButton
          icon="lucide:panel-left-open"
          size="icon"
          data-testid="window-sidebar-toggle"
          :label="t('chat.sidebar.expandSidebar')"
          :tooltip="t('chat.sidebar.expandSidebar')"
          tooltip-side="right"
          class="h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          @click="sidebarStore.toggleSidebar()"
        />
        <DcButton
          data-testid="app-new-chat-button"
          size="icon"
          icon="lucide:plus"
          icon-size="4"
          tooltip-side="right"
          :tooltip="t('analysis.newTask')"
          class="h-8 w-8 rounded-lg border border-border/80 bg-white/[0.02] text-foreground hover:bg-accent"
          @click="handleNewChat"
        />
        <DcButton
          data-testid="app-search-command-button"
          size="icon"
          icon="lucide:search"
          icon-size="4"
          tooltip-side="right"
          :tooltip="t('chat.spotlight.placeholder')"
          class="h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          @click="spotlightStore.toggleSpotlight()"
        />
        <DcButton
          size="icon"
          icon="lucide:clock"
          icon-size="4"
          tooltip-side="right"
          :tooltip="t('routes.settings-scheduled-tasks')"
          class="h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          @click="openScheduledTasks"
        />
        <DcButton
          data-testid="app-plugins-button"
          size="icon"
          icon="lucide:layout-grid"
          icon-size="4"
          tooltip-side="right"
          :tooltip="t('routes.plugins')"
          class="h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          @click="openPlugins"
        />
        <DcButton
          data-testid="sidebar-analysis-button"
          size="icon"
          icon="lucide:folder"
          icon-size="4"
          tooltip-side="right"
          :tooltip="t('analysis.title')"
          class="h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          @click="openAnalysisWorkbench"
        />

        <div class="flex-1"></div>

        <DcButton
          v-if="showRemoteControlButton"
          data-testid="remote-control-button"
          size="icon"
          icon="lucide:monitor-cloud"
          tooltip-side="right"
          :tooltip="remoteControlTooltip"
          class="h-8 w-8 rounded-lg"
          :class="remoteControlButtonClass"
          :icon-class="remoteControlIconClass"
          @click="openRemoteSettings"
        />
        <DcButton
          data-testid="window-sidebar-theme-toggle"
          size="icon"
          tooltip-side="right"
          :tooltip="`${t('chat.sidebar.themeToggle')} · ${themeModeLabel}`"
          class="h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          @click="themeStore.cycleTheme()"
        >
          <Icon :icon="themeIcon" class="size-4" />
        </DcButton>
        <DcButton
          size="icon"
          icon="lucide:help-circle"
          icon-size="4"
          tooltip-side="right"
          :tooltip="t('analysis.guide.title')"
          class="h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          @click="openGettingStarted"
        />
        <DcButton
          icon="lucide:settings"
          size="icon"
          data-testid="app-settings-button"
          :label="t('routes.settings')"
          :tooltip="t('routes.settings')"
          tooltip-side="right"
          class="h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground"
          @click="openSettings"
        />
      </div>

      <!-- Expanded 1:1 SemaPath single-column sidebar -->
      <div
        v-else
        data-testid="window-sidebar-session-column"
        class="window-sidebar-session-column window-no-drag-region flex h-full w-full min-w-0 flex-col"
      >
        <!-- Brand Header -->
        <div class="flex h-11 shrink-0 items-center justify-between px-3 pt-1">
          <button
            type="button"
            class="flex min-w-0 items-center gap-2 rounded-md py-1 text-left transition-opacity hover:opacity-90"
            @click="handleNewChat"
          >
            <SemaPathMark size="sm" />
            <span class="truncate text-[14px] font-semibold tracking-tight text-foreground">
              KlaraData
            </span>
          </button>

          <DcButton
            icon="lucide:panel-left-close"
            size="icon"
            data-testid="window-sidebar-toggle"
            :label="t('chat.sidebar.collapseSidebar')"
            :tooltip="t('chat.sidebar.collapseSidebar')"
            tooltip-side="right"
            class="h-7 w-7 rounded-md bg-transparent text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
            @click="sidebarStore.toggleSidebar()"
          />
        </div>

        <!-- Primary Action Row: + 新任务 & Search -->
        <div class="flex shrink-0 items-center gap-1.5 px-3 pt-1.5 pb-2.5">
          <button
            data-testid="app-new-chat-button"
            type="button"
            class="flex h-8 min-w-0 flex-1 items-center gap-2 rounded-lg border border-border/90 bg-white/[0.02] px-2.5 text-left text-[13px] font-medium text-foreground transition-colors hover:bg-accent/70"
            @click="handleNewChat"
          >
            <Icon icon="lucide:plus" class="size-3.5 shrink-0 text-foreground/85" />
            <span class="truncate">{{ t('analysis.newTask') }}</span>
          </button>

          <DcButton
            data-testid="app-search-command-button"
            size="icon"
            icon="lucide:search"
            icon-size="4"
            tooltip-side="right"
            :tooltip="t('chat.spotlight.placeholder')"
            :title="t('chat.spotlight.placeholder')"
            class="h-8 w-8 shrink-0 rounded-lg bg-transparent text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
            @click="spotlightStore.toggleSpotlight()"
          />
        </div>

        <!-- Quick Navigation Links -->
        <nav class="shrink-0 space-y-0.5 px-2 pb-2" :aria-label="t('routes.chat')">
          <button
            data-testid="sidebar-scheduled-tasks-button"
            type="button"
            class="flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors"
            :class="
              scheduledTasksRouteActive
                ? 'bg-accent text-foreground font-medium'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            "
            @click="openScheduledTasks"
          >
            <Icon icon="lucide:clock" class="size-4 shrink-0" />
            <span class="min-w-0 flex-1 truncate">{{ t('routes.settings-scheduled-tasks') }}</span>
          </button>

          <button
            data-testid="app-plugins-button"
            type="button"
            class="flex h-8 w-full items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors"
            :class="
              pluginsRouteActive
                ? 'bg-accent text-foreground font-medium'
                : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
            "
            @click="openPlugins"
          >
            <Icon icon="lucide:layout-grid" class="size-4 shrink-0" />
            <span class="min-w-0 flex-1 truncate">{{ t('routes.plugins') }}</span>
          </button>

          <!-- Active Workspace / Analysis Workbench Row -->
          <div class="flex items-center gap-0.5">
            <button
              data-testid="sidebar-analysis-button"
              type="button"
              class="flex h-8 min-w-0 flex-1 items-center gap-2.5 rounded-lg px-2 text-left text-[13px] transition-colors"
              :class="
                analysisRouteActive
                  ? 'bg-accent text-foreground font-medium'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              "
              :title="t('analysis.title')"
              @click="openAnalysisWorkbench"
            >
              <Icon icon="lucide:folder" class="size-4 shrink-0" />
              <span class="min-w-0 flex-1 truncate">{{ activeWorkspaceLabel }}</span>
            </button>

            <DropdownMenu>
              <DropdownMenuTrigger as-child>
                <button
                  type="button"
                  data-testid="sidebar-workspace-switcher"
                  class="flex h-8 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                  :aria-label="t('chat.sidebar.workspace')"
                >
                  <Icon icon="lucide:chevron-down" class="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" class="w-52">
                <DcDropdownActionItem
                  icon="lucide:chart-no-axes-combined"
                  :label="t('analysis.title')"
                  @select="openAnalysisWorkbench"
                />
                <DcDropdownActionItem
                  icon="lucide:folder-plus"
                  :label="t('chat.sidebar.addWorkspace')"
                  :disabled="isAddingWorkspace"
                  @select="handleAddWorkspace"
                />
                <DropdownMenuSeparator />
                <DcDropdownActionItem
                  data-testid="sidebar-agent-all-button"
                  icon="lucide:layers"
                  :label="t('chat.sidebar.allAgents')"
                  @select="handleAgentSelect(null)"
                />
                <DcDropdownActionItem
                  v-for="agent in agentStore.enabledAgents"
                  :key="agent.id"
                  data-testid="sidebar-agent-button"
                  :data-agent-id="agent.id"
                  :data-agent-type="agent.agentType ?? agent.type"
                  :data-selected="String(sidebarSelectedAgentId === agent.id)"
                  icon="lucide:bot"
                  :label="agent.name"
                  @select="handleAgentSelect(agent.id)"
                />
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </nav>

        <div class="mx-3 border-t border-border/70"></div>

        <!-- Tasks Section Header -->
        <div class="flex shrink-0 items-center justify-between gap-1 px-3 pt-2.5 pb-1">
          <span class="truncate text-xs font-medium text-muted-foreground">
            {{ t('analysis.tasksHeading') }}
          </span>
          <div class="flex items-center gap-0.5">
            <DcButton
              size="icon-sm"
              icon="lucide:folder-plus"
              icon-size="3.5"
              data-testid="window-sidebar-add-workspace-button"
              :tooltip="t('chat.sidebar.addWorkspace')"
              :aria-label="t('chat.sidebar.addWorkspace')"
              :disabled="isAddingWorkspace"
              variant="ghost"
              class="h-6 w-6 rounded-md text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              @click="handleAddWorkspace"
            />
            <DcButton
              size="icon-sm"
              icon="lucide:folder-kanban"
              icon-size="3.5"
              :tooltip="
                sessionStore.groupMode === 'project'
                  ? t('chat.sidebar.groupByDate')
                  : t('chat.sidebar.groupByProject')
              "
              variant="ghost"
              class="h-6 w-6 rounded-md transition-colors"
              :class="
                sessionStore.groupMode === 'project'
                  ? 'bg-accent/80 text-foreground'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              "
              @click="sessionStore.toggleGroupMode()"
            />
            <DcButton
              size="icon-sm"
              icon="lucide:list-filter"
              icon-size="3.5"
              data-testid="sidebar-session-filter-toggle"
              :tooltip="t('chat.sidebar.searchPlaceholder')"
              variant="ghost"
              class="h-6 w-6 rounded-md transition-colors"
              :class="
                showSessionFilter || sessionSearchQuery
                  ? 'bg-accent/80 text-foreground'
                  : 'text-muted-foreground hover:bg-accent/60 hover:text-foreground'
              "
              @click="toggleSessionFilter"
            />
          </div>
        </div>

        <div v-if="showSessionFilter || sessionSearchQuery" class="shrink-0 px-3 pb-2">
          <div class="relative">
            <Icon
              icon="lucide:search"
              class="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              v-model="sessionSearchQuery"
              data-testid="sidebar-session-search-input"
              type="search"
              :placeholder="t('chat.sidebar.searchPlaceholder')"
              :aria-label="t('chat.sidebar.searchAriaLabel')"
              class="h-7 pr-2 pl-7 text-xs"
              @keydown.esc.prevent="sessionSearchQuery = ''"
            />
          </div>
        </div>

        <div
          v-if="!sessionStore.hasLoadedInitialPage && sessionStore.loading"
          class="flex flex-col gap-2 px-3 pb-3"
          data-testid="window-sidebar-loading-first-page"
        >
          <Skeleton
            v-for="row in 6"
            :key="`session-skeleton-${row}`"
            class="h-9 rounded-lg bg-muted/50"
          />
        </div>

        <!-- Empty state -->
        <div
          v-if="
            sessionStore.hasLoadedInitialPage &&
            pinnedSessions.length === 0 &&
            !chatSectionGroup &&
            workspaceGroups.length === 0
          "
          class="flex flex-1 flex-col items-center px-3 pt-6"
        >
          <div
            class="flex w-full flex-col items-center rounded-xl bg-white/[0.02] px-3 py-8 text-center"
          >
            <div
              class="mb-3 flex h-9 w-9 items-center justify-center rounded-lg bg-muted/60 text-muted-foreground"
            >
              <Icon icon="lucide:message-square-plus" class="size-4" />
            </div>
            <div class="text-[13px] font-medium text-foreground/90">
              {{
                normalizedSessionSearchQuery
                  ? t('chat.sidebar.searchEmptyTitle')
                  : t('chat.sidebar.emptyTitle')
              }}
            </div>
            <div class="mt-1 text-xs text-muted-foreground">
              {{
                normalizedSessionSearchQuery
                  ? sessionStore.hasMore
                    ? t('chat.sidebar.searchLoadedRangeDescription')
                    : t('chat.sidebar.searchEmptyDescription')
                  : t('chat.sidebar.emptyDescription')
              }}
            </div>
          </div>
        </div>

        <!-- Session list -->
        <div
          v-else
          ref="sessionListRef"
          class="session-list flex-1 overflow-y-auto px-1.5"
          @scroll.passive="handleSessionListScroll"
        >
          <div v-if="pinnedSessions.length > 0" class="pt-1">
            <button
              type="button"
              class="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-accent/40 hover:text-foreground"
              data-group-id="__pinned__"
              :aria-expanded="!isPinnedSectionCollapsed"
              @click="togglePinnedSection"
            >
              <span class="flex size-5 shrink-0 items-center justify-center">
                <Icon
                  :icon="isPinnedSectionCollapsed ? 'lucide:folder-closed' : 'lucide:folder-open'"
                  class="size-3.5"
                />
              </span>
              <span class="truncate">
                {{ t('chat.sidebar.pinned') }}
              </span>
            </button>

            <div v-show="!isPinnedSectionCollapsed" class="space-y-0.5">
              <WindowSideBarSessionItem
                v-for="session in pinnedSessions"
                :key="`pinned-${session.id}`"
                :session="session"
                :active="sessionStore.activeSessionId === session.id"
                region="pinned"
                :hero-hidden="pinFlightSessionId === session.id"
                :hero-placeholder="pinFlightSessionId === session.id"
                :force-pin-docked="pinDockedSessionId === session.id"
                :pin-feedback-mode="pinFeedbackSessionId === session.id ? pinFeedbackMode : null"
                :search-query="sessionSearchQuery"
                :shortcut-badge-label="getShortcutBadgeLabelForSession(session.id)"
                :shortcut-badge-visible="hasShortcutBadgeForSession(session.id)"
                @select="handleSessionClick"
                @toggle-pin="handleTogglePin"
                @delete="openDeleteDialog"
              />
            </div>
          </div>

          <div v-if="chatSectionGroup" class="mt-2 rounded-lg p-0.5">
            <div
              class="group flex w-full items-center gap-1 rounded-md pr-1 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-accent/40 hover:text-foreground focus-within:bg-accent/40 focus-within:text-foreground"
              :class="
                revealedWorkspaceGroupId === CHAT_SECTION_GROUP_ID
                  ? 'bg-accent/70 ring-1 ring-primary/20'
                  : ''
              "
            >
              <button
                type="button"
                class="flex min-w-0 flex-1 items-center px-2 py-1 text-left"
                :data-group-id="getGroupIdentifier(chatSectionGroup)"
                :aria-expanded="!isGroupCollapsed(chatSectionGroup)"
                @click="toggleGroup(chatSectionGroup)"
              >
                <span class="truncate">
                  {{ t('chat.sidebar.chatSection') }}
                </span>
              </button>
              <DcButton
                type="button"
                data-testid="window-sidebar-chat-new-button"
                size="icon-sm"
                icon="lucide:plus"
                icon-size="3.5"
                variant="ghost"
                :tooltip="t('common.newChat')"
                @click.stop="handleNewChatForProject(defaultChatWorkspacePath || null)"
              />
            </div>

            <TransitionGroup
              v-show="!isGroupCollapsed(chatSectionGroup)"
              name="chat-session-row"
              tag="div"
              class="space-y-0.5"
              :class="{ 'chat-session-rows-static': chatSessionRowsStatic }"
            >
              <WindowSideBarSessionItem
                v-for="session in chatSectionGroup.sessions"
                :key="session.id"
                :session="session"
                :active="sessionStore.activeSessionId === session.id"
                region="grouped"
                :hero-hidden="pinFlightSessionId === session.id"
                :hero-placeholder="pinFlightSessionId === session.id"
                :force-pin-docked="pinDockedSessionId === session.id"
                :pin-feedback-mode="pinFeedbackSessionId === session.id ? pinFeedbackMode : null"
                :search-query="sessionSearchQuery"
                :shortcut-badge-label="getShortcutBadgeLabelForSession(session.id)"
                :shortcut-badge-visible="hasShortcutBadgeForSession(session.id)"
                @select="handleSessionClick"
                @toggle-pin="handleTogglePin"
                @delete="openDeleteDialog"
              />
            </TransitionGroup>
          </div>

          <draggable
            :model-value="workspaceGroups"
            item-key="id"
            tag="div"
            handle=".sidebar-project-folder-target"
            :animation="150"
            ghost-class="sidebar-project-group-ghost"
            chosen-class="sidebar-project-group-chosen"
            :disabled="!canReorderProjectGroups"
            @start="handleProjectGroupDragStart"
            @end="handleProjectGroupDragEnd"
            @update:model-value="handleProjectGroupModelUpdate"
          >
            <template #item="{ element: group }">
              <div>
                <div
                  class="group mt-1.5 flex w-full select-none items-center gap-1 rounded-md pr-1 text-xs font-medium text-muted-foreground transition-colors duration-150 hover:bg-accent/40 hover:text-foreground focus-within:bg-accent/40 focus-within:text-foreground"
                  :class="[
                    isProjectGroupDragging ? 'pointer-events-none' : '',
                    revealedWorkspaceGroupId === getGroupIdentifier(group)
                      ? 'bg-accent/70 ring-1 ring-primary/20'
                      : ''
                  ]"
                >
                  <Tooltip>
                    <TooltipTrigger as-child>
                      <button
                        type="button"
                        class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 py-1 text-left"
                        :class="
                          isProjectGroupReorderTarget(group) && canReorderProjectGroups
                            ? 'sidebar-project-folder-target cursor-grab active:cursor-grabbing'
                            : ''
                        "
                        :data-group-id="getGroupIdentifier(group)"
                        :aria-expanded="getWorkspaceGroupAriaExpanded(group)"
                        @click="handleWorkspaceGroupClick(group)"
                      >
                        <span class="flex size-5 shrink-0 items-center justify-center">
                          <Icon
                            :icon="getGroupIcon(group)"
                            :data-icon="getGroupIcon(group)"
                            data-testid="window-sidebar-group-icon"
                            class="size-3.5"
                          />
                        </span>
                        <span class="truncate">
                          {{ getGroupLabel(group) }}
                        </span>
                        <DcBadge
                          v-if="isDefaultWorkspaceGroup(group)"
                          variant="active"
                          data-testid="window-sidebar-default-workspace-badge"
                          class="ms-auto px-1 py-0 text-[10px]"
                        >
                          {{ t('settings.environments.badges.default') }}
                        </DcBadge>
                        <span
                          v-if="isTrueEmptyWorkspaceGroup(group)"
                          data-testid="window-sidebar-empty-workspace-label"
                          class="ms-auto shrink-0 text-[10px] font-normal text-muted-foreground/70"
                        >
                          {{ t('chat.sidebar.emptyWorkspace') }}
                        </span>
                        <span
                          v-if="isWorkspaceUnavailable(group)"
                          class="ms-auto flex shrink-0 items-center"
                          :title="
                            t('chat.input.workspaceUnavailableTooltip', {
                              path: getWorkspacePath(group)
                            })
                          "
                        >
                          <Icon
                            icon="lucide:circle-alert"
                            data-testid="window-sidebar-workspace-unavailable"
                            aria-hidden="true"
                            class="size-3.5 text-amber-500"
                          />
                        </span>
                        <span v-if="isWorkspaceUnavailable(group)" class="sr-only">
                          {{
                            t('chat.input.workspaceUnavailableTooltip', {
                              path: getWorkspacePath(group)
                            })
                          }}
                        </span>
                      </button>
                    </TooltipTrigger>
                    <TooltipContent
                      v-if="isProjectDirectoryGroup(group)"
                      side="right"
                      data-testid="workspace-path-tooltip"
                      class="max-w-72 text-wrap break-words"
                    >
                      {{ getGroupIdentifier(group) }}
                    </TooltipContent>
                  </Tooltip>

                  <DcButton
                    v-if="canStartConversationInProjectGroup(group)"
                    type="button"
                    data-testid="window-sidebar-project-new-button"
                    size="icon-sm"
                    icon="lucide:plus"
                    icon-size="3.5"
                    variant="ghost"
                    :tooltip="t('common.newChat')"
                    class="flex items-center justify-center rounded-md text-muted-foreground transition-all duration-150 hover:bg-accent/60 hover:text-foreground focus-visible:opacity-100"
                    :class="
                      isTrueEmptyWorkspaceGroup(group)
                        ? 'opacity-100'
                        : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'
                    "
                    @click.stop="handleNewChatForWorkspaceGroup(group)"
                  />

                  <DropdownMenu v-if="isActiveProjectDirectoryGroup(group)">
                    <DropdownMenuTrigger as-child>
                      <DcButton
                        type="button"
                        size="icon-sm"
                        icon="lucide:ellipsis"
                        icon-size="3.5"
                        :tooltip="t('common.more')"
                        variant="ghost"
                        :aria-label="t('chat.sidebar.projectGroupActions')"
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" class="w-48">
                      <DcDropdownActionItem
                        icon="lucide:message-square-plus"
                        :label="t('common.newChat')"
                        :disabled="!canStartConversationInProjectGroup(group)"
                        data-testid="window-sidebar-new-chat-workspace-menu-item"
                        @select="handleNewChatForWorkspaceGroup(group)"
                      />
                      <DcDropdownActionItem
                        icon="lucide:folder-open"
                        :label="t('chat.sidebar.openWorkspaceFolder')"
                        :disabled="!canOpenWorkspace(group) || workspaceOperationPending"
                        data-testid="window-sidebar-open-workspace-menu-item"
                        @select="handleOpenWorkspace(group)"
                      />
                      <DcDropdownActionItem
                        icon="lucide:star"
                        :label="t('settings.environments.actions.setDefault')"
                        :disabled="!canSetDefaultWorkspace(group) || workspaceOperationPending"
                        data-testid="window-sidebar-set-default-workspace-menu-item"
                        @select="handleSetDefaultWorkspace(group)"
                      />
                      <DropdownMenuSeparator />
                      <DcDropdownActionItem
                        icon="lucide:chevrons-up"
                        :label="t('chat.sidebar.moveProjectGroupTop')"
                        :disabled="!canMoveProjectGroup(group, -1)"
                        @select="handleMoveProjectGroup(group, 'top')"
                      />
                      <DcDropdownActionItem
                        icon="lucide:chevron-up"
                        :label="t('chat.sidebar.moveProjectGroupUp')"
                        :disabled="!canMoveProjectGroup(group, -1)"
                        @select="handleMoveProjectGroup(group, 'up')"
                      />
                      <DcDropdownActionItem
                        icon="lucide:chevron-down"
                        :label="t('chat.sidebar.moveProjectGroupDown')"
                        :disabled="!canMoveProjectGroup(group, 1)"
                        @select="handleMoveProjectGroup(group, 'down')"
                      />
                      <DcDropdownActionItem
                        icon="lucide:chevrons-down"
                        :label="t('chat.sidebar.moveProjectGroupBottom')"
                        :disabled="!canMoveProjectGroup(group, 1)"
                        @select="handleMoveProjectGroup(group, 'bottom')"
                      />
                      <DropdownMenuSeparator />
                      <DcDropdownActionItem
                        icon="lucide:archive"
                        :label="t('settings.environments.actions.archive')"
                        data-testid="window-sidebar-archive-workspace-menu-item"
                        :disabled="isArchivingWorkspace || workspaceOperationPending"
                        @select="requestWorkspaceArchive(group)"
                      />
                      <DropdownMenuSeparator />
                      <DcDropdownActionItem
                        icon="lucide:folders"
                        :label="t('chat.sidebar.manageWorkspaces')"
                        data-testid="window-sidebar-manage-workspaces-menu-item"
                        @select="openWorkspaceSettings"
                      />
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>

                <div v-show="!isGroupCollapsed(group)" class="space-y-0.5">
                  <WindowSideBarSessionItem
                    v-for="session in group.sessions"
                    :key="session.id"
                    :session="session"
                    :active="sessionStore.activeSessionId === session.id"
                    region="grouped"
                    :hero-hidden="pinFlightSessionId === session.id"
                    :hero-placeholder="pinFlightSessionId === session.id"
                    :force-pin-docked="pinDockedSessionId === session.id"
                    :pin-feedback-mode="
                      pinFeedbackSessionId === session.id ? pinFeedbackMode : null
                    "
                    :search-query="sessionSearchQuery"
                    :shortcut-badge-label="getShortcutBadgeLabelForSession(session.id)"
                    :shortcut-badge-visible="hasShortcutBadgeForSession(session.id)"
                    @select="handleSessionClick"
                    @toggle-pin="handleTogglePin"
                    @delete="openDeleteDialog"
                  />
                </div>
              </div>
            </template>
          </draggable>

          <p
            v-if="normalizedSessionSearchQuery && sessionStore.hasMore && !sessionStore.loadingMore"
            data-testid="sidebar-session-search-loaded-range"
            class="px-2 py-3 text-center text-xs text-muted-foreground/70"
          >
            {{ t('chat.sidebar.searchLoadedRangeDescription') }}
          </p>

          <div
            v-if="sessionStore.loadingMore"
            class="px-2 py-3 text-center text-xs text-muted-foreground/70"
          >
            {{ t('common.loading') }}
          </div>

          <div
            v-if="sessionStore.error && sessionStore.hasLoadedInitialPage"
            data-testid="sidebar-session-pagination-error"
            class="flex items-center justify-between gap-2 px-2 py-3 text-xs text-destructive"
            role="status"
          >
            <span class="min-w-0 flex-1 truncate">{{ sessionStore.error }}</span>
            <DcButton
              data-testid="sidebar-session-pagination-retry"
              type="button"
              variant="outline"
              size="sm"
              class="h-7 shrink-0 px-2 text-xs"
              :disabled="sessionStore.loadingMore || !sessionStore.hasMore"
              @click="sessionStore.loadNextPage()"
            >
              {{ t('common.browser.reload') }}
            </DcButton>
          </div>
        </div>

        <!-- Bottom Compact Single-Row Footer (1:1 SemaPath) -->
        <footer
          class="flex h-10 shrink-0 items-center justify-between gap-0.5 border-t border-border/60 px-2"
        >
          <button
            type="button"
            class="flex min-w-0 flex-1 items-center gap-1.5 rounded-md px-1 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
            :title="t('analysis.title')"
            @click="openAnalysisWorkbench"
          >
            <Icon icon="lucide:user" class="size-3.5 shrink-0" />
            <span class="truncate">{{ t('analysis.localWorkspace') }}</span>
          </button>

          <div class="flex shrink-0 items-center gap-0">
            <DcButton
              v-if="showRemoteControlButton"
              data-testid="remote-control-button"
              size="icon"
              icon="lucide:monitor-cloud"
              tooltip-side="top"
              :tooltip="remoteControlTooltip"
              class="h-6 w-6 rounded-md"
              :class="remoteControlButtonClass"
              :icon-class="remoteControlIconClass"
              @click="openRemoteSettings"
            />
            <DcButton
              data-testid="window-sidebar-theme-toggle"
              size="icon"
              tooltip-side="top"
              :tooltip="`${t('chat.sidebar.themeToggle')} · ${themeModeLabel}`"
              class="h-6 w-6 rounded-md bg-transparent text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
              @click="themeStore.cycleTheme()"
            >
              <Icon :icon="themeIcon" class="size-3.5" />
            </DcButton>
            <DcButton
              data-testid="sidebar-getting-started-button"
              size="icon"
              icon="lucide:help-circle"
              icon-size="3.5"
              tooltip-side="top"
              :tooltip="t('analysis.guide.title')"
              :title="t('analysis.guide.title')"
              class="h-6 w-6 rounded-md bg-transparent text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
              @click="openGettingStarted"
            />
            <DcButton
              icon="lucide:settings"
              icon-size="3.5"
              size="icon"
              data-testid="app-settings-button"
              :label="t('routes.settings')"
              :tooltip="t('routes.settings')"
              tooltip-side="top"
              :title="t('routes.settings')"
              class="h-6 w-6 rounded-md bg-transparent text-muted-foreground shadow-none hover:bg-accent hover:text-foreground"
              @click="openSettings"
            />
          </div>
        </footer>
      </div>
    </div>
  </TooltipProvider>

  <Dialog v-model:open="deleteDialogOpen">
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{{ t('dialog.delete.title') }}</DialogTitle>
        <DialogDescription>{{ t('dialog.delete.description') }}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DcButton variant="outline" @click="deleteDialogOpen = false">{{
          t('dialog.cancel')
        }}</DcButton>
        <DcButton variant="destructive" @click="handleDeleteConfirm">{{
          t('dialog.delete.confirm')
        }}</DcButton>
      </DialogFooter>
    </DialogContent>
  </Dialog>

  <Dialog v-model:open="archiveWorkspaceDialogOpen">
    <DialogContent data-testid="window-sidebar-archive-workspace-dialog">
      <DialogHeader>
        <DialogTitle>
          {{
            t('settings.environments.confirm.archiveTitle', {
              name: archiveTargetWorkspace?.name ?? ''
            })
          }}
        </DialogTitle>
        <DialogDescription>
          {{ t('settings.environments.confirm.archiveDescription') }}
        </DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <DcButton
          data-testid="window-sidebar-archive-workspace-cancel"
          variant="outline"
          :disabled="isArchivingWorkspace"
          @click="archiveWorkspaceDialogOpen = false"
        >
          {{ t('common.cancel') }}
        </DcButton>
        <DcButton
          data-testid="window-sidebar-archive-workspace-confirm"
          :disabled="isArchivingWorkspace"
          @click="handleArchiveWorkspaceConfirm"
        >
          <Icon
            v-if="isArchivingWorkspace"
            icon="lucide:loader-circle"
            class="mr-2 size-4 animate-spin"
          />
          {{ t('settings.environments.actions.archive') }}
        </DcButton>
      </DialogFooter>
    </DialogContent>
  </Dialog>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue'
import { useRouter } from 'vue-router'
import draggable from 'vuedraggable'
import { Icon } from '@iconify/vue'
import { DcButton } from '@dc-ui/components/button'
import { DcBadge } from '@dc-ui/components/badge'
import { DcDropdownActionItem } from '@dc-ui/components/dropdown-action-item'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger
} from '@shadcn/components/ui/tooltip'
import { Input } from '@shadcn/components/ui/input'
import { Skeleton } from '@shadcn/components/ui/skeleton'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@shadcn/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@shadcn/components/ui/dropdown-menu'
import { createSettingsClient } from '@api/SettingsClient'
import { useAgentStore } from '@/stores/ui/agent'
import { useProjectStore } from '@/stores/ui/project'
import {
  useSessionStore,
  type SessionGroup,
  type StartNewConversationOptions,
  type UISession
} from '@/stores/ui/session'
import { useSpotlightStore } from '@/stores/ui/spotlight'
import { usePluginCatalogStore } from '@/stores/pluginCatalog'
import {
  CHAT_SECTION_GROUP_ID,
  useSidebarWorkspaceGroups
} from '@/composables/sidebar/useSidebarWorkspaceGroups'
import { useSessionListAutoFill } from '@/composables/sidebar/useSessionListAutoFill'
import { useSessionPinFlight } from '@/composables/sidebar/useSessionPinFlight'
import { useSidebarSessionShortcuts } from '@/composables/sidebar/useSidebarSessionShortcuts'
import { useProjectGroupReorder } from '@/composables/sidebar/useProjectGroupReorder'
import { useSidebarWorkspaceActions } from '@/composables/sidebar/useSidebarWorkspaceActions'
import { useSidebarRemoteControl } from '@/composables/sidebar/useSidebarRemoteControl'
import SemaPathMark from './icons/SemaPathMark.vue'
import WindowSideBarSessionItem from './WindowSideBarSessionItem.vue'
import { useI18n } from 'vue-i18n'
import { useSidebarStore } from '@/stores/ui/sidebar'
import { useThemeStore } from '@/stores/theme'

const settingsClient = createSettingsClient()
const { t } = useI18n()
const router = useRouter()
const agentStore = useAgentStore()
const projectStore = useProjectStore()
const sessionStore = useSessionStore()
const sidebarStore = useSidebarStore()
const spotlightStore = useSpotlightStore()
const themeStore = useThemeStore()
const pluginCatalogStore = usePluginCatalogStore()

// line-md 过渡图标自带线条流动动画：切到该模式时，线条会绘制/morph 成对应形状
const themeIcon = computed(() => {
  switch (themeStore.themeMode) {
    case 'light':
      // 线条流动收拢成太阳（光线逐根画出）
      return 'line-md:moon-to-sunny-outline-transition'
    case 'dark':
      // 太阳线条流动 morph 成月亮
      return 'line-md:sunny-outline-to-moon-transition'
    default:
      // 显示器轮廓线条逐段绘制
      return 'line-md:monitor'
  }
})

const themeModeLabel = computed(() => {
  switch (themeStore.themeMode) {
    case 'light':
      return t('chat.sidebar.themeLight')
    case 'dark':
      return t('chat.sidebar.themeDark')
    default:
      return t('chat.sidebar.themeSystem')
  }
})

const collapsed = computed(() => sidebarStore.collapsed)
const sessionSearchQuery = ref('')
const showSessionFilter = ref(false)
const pluginsRouteActive = computed(() =>
  String(router?.currentRoute?.value?.name ?? '').startsWith('plugins')
)
const scheduledTasksRouteActive = computed(
  () => router?.currentRoute?.value?.name === 'scheduled-tasks'
)
const analysisRouteActive = computed(() => router?.currentRoute?.value?.name === 'analysis')
const activeWorkspaceLabel = computed(() => {
  const name = projectStore.selectedProject?.name?.trim()
  if (name && name.toLowerCase() !== 'deepchat') return name
  return t('analysis.title')
})
const toggleSessionFilter = () => {
  showSessionFilter.value = !showSessionFilter.value
  if (!showSessionFilter.value) {
    sessionSearchQuery.value = ''
  }
}
let agentSwitchSeq = 0
let agentSwitchQueue: Promise<void> = Promise.resolve()

const sidebarSelectedAgentId = computed(() => {
  const activeSessionAgentId = sessionStore.activeSession?.agentId?.trim()
  if (sessionStore.hasActiveSession && activeSessionAgentId) {
    return activeSessionAgentId
  }

  const selectedAgentId =
    typeof agentStore.selectedAgentId === 'string' ? agentStore.selectedAgentId.trim() : ''
  return selectedAgentId || null
})

const sessionListRef = ref<HTMLElement | null>(null)
// Shared with the reorder/auto-fill/group composables: a group drag pauses collapse
// sync, scroll pagination and viewport auto-fill until the drop settles.
const isProjectGroupDragging = ref(false)
const deleteTargetSession = ref<UISession | null>(null)

const deleteDialogOpen = computed({
  get: () => deleteTargetSession.value !== null,
  set: (open: boolean) => {
    if (!open) {
      deleteTargetSession.value = null
    }
  }
})

const {
  showRemoteControlButton,
  remoteControlTooltip,
  remoteControlButtonClass,
  remoteControlIconClass,
  openRemoteSettings
} = useSidebarRemoteControl({ pluginCatalogStore, settingsClient, router, t })

const {
  pinFlightSessionId,
  pinDockedSessionId,
  pinFeedbackSessionId,
  pinFeedbackMode,
  handleTogglePin
} = useSessionPinFlight({ sessionStore, sessionListRef })

const {
  normalizedSessionSearchQuery,
  pinnedSessions,
  defaultChatWorkspacePath,
  chatSectionGroup,
  workspaceGroups,
  visibleGroups,
  isPinnedSectionCollapsed,
  isProjectDirectoryGroup,
  isActiveProjectDirectoryGroup,
  isWorkspaceUnavailable,
  canStartConversationInProjectGroup,
  isTrueEmptyWorkspaceGroup,
  getWorkspaceEnvironment,
  getGroupIdentifier,
  getWorkspacePath,
  getGroupIcon,
  isGroupCollapsed,
  getWorkspaceGroupAriaExpanded,
  canAutoFillSessionList,
  visibleSessionFingerprint,
  togglePinnedSection,
  toggleGroup
} = useSidebarWorkspaceGroups({
  sessionStore,
  projectStore,
  selectedAgentId: sidebarSelectedAgentId,
  searchQuery: sessionSearchQuery,
  suspendCollapseSync: isProjectGroupDragging
})

const { handleSessionListScroll, ensureSessionListFilled } = useSessionListAutoFill({
  sessionStore,
  sessionListRef,
  collapsed,
  canAutoFill: canAutoFillSessionList,
  suspended: isProjectGroupDragging,
  fillCheckSources: [
    sidebarSelectedAgentId,
    normalizedSessionSearchQuery,
    visibleSessionFingerprint
  ]
})

const { getShortcutBadgeLabelForSession, hasShortcutBadgeForSession, hideShortcutBadges } =
  useSidebarSessionShortcuts({
    collapsed,
    pinnedSessions,
    visibleGroups,
    isPinnedSectionCollapsed,
    isGroupCollapsed,
    excludedSessionId: pinFlightSessionId,
    hasOwnOverlayOpen: () => spotlightStore.open || deleteDialogOpen.value,
    selectSession: (sessionId) => void sessionStore.selectSession(sessionId)
  })

const {
  canReorderProjectGroups,
  isProjectGroupReorderTarget,
  handleProjectGroupModelUpdate,
  canMoveProjectGroup,
  handleMoveProjectGroup,
  handleProjectGroupDragStart,
  handleProjectGroupDragEnd
} = useProjectGroupReorder({
  sessionStore,
  projectStore,
  sessionListRef,
  collapsed,
  normalizedSearchQuery: normalizedSessionSearchQuery,
  pinFlightSessionId,
  workspaceGroups,
  isProjectGroupDragging,
  isActiveProjectDirectoryGroup,
  getGroupIdentifier,
  getWorkspacePath,
  ensureSessionListFilled,
  onDragStart: hideShortcutBadges
})

const {
  isAddingWorkspace,
  revealedWorkspaceGroupId,
  workspaceOperationPending,
  archiveTargetWorkspace,
  isArchivingWorkspace,
  archiveWorkspaceDialogOpen,
  canOpenWorkspace,
  canSetDefaultWorkspace,
  isDefaultWorkspaceGroup,
  handleAddWorkspace,
  handleOpenWorkspace,
  handleSetDefaultWorkspace,
  requestWorkspaceArchive,
  handleArchiveWorkspaceConfirm
} = useSidebarWorkspaceActions({
  sessionStore,
  projectStore,
  sessionListRef,
  searchQuery: sessionSearchQuery,
  defaultChatWorkspacePath,
  defaultProjectPath: () => projectStore.defaultProjectPath,
  getWorkspaceEnvironment,
  t
})

const sessionRowsStatic = ref(sessionStore.loading || sessionStore.loadingMore)
const chatSessionRowsStatic = computed(
  () => sessionRowsStatic.value || pinFlightSessionId.value !== null
)

watch(
  () => sessionStore.loading || sessionStore.loadingMore,
  (loading) => {
    if (loading) {
      sessionRowsStatic.value = true
      return
    }

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!sessionStore.loading && !sessionStore.loadingMore) {
          sessionRowsStatic.value = false
        }
      })
    })
  },
  { immediate: true }
)

const getGroupLabel = (group: SessionGroup) => (group.labelKey ? t(group.labelKey) : group.label)

const handleWorkspaceGroupClick = (group: SessionGroup) => {
  if (isTrueEmptyWorkspaceGroup(group)) {
    void handleNewChatForProject(getWorkspacePath(group))
    return
  }

  toggleGroup(group)
}

const openSettings = () => {
  void router?.push({ name: 'in-app-settings', params: { section: 'provider' } })
}

const openWorkspaceSettings = () => {
  void router?.push({ name: 'in-app-settings', params: { section: 'environments' } })
}

const openPlugins = () => {
  void router?.push({ name: 'plugins-skills' })
}

const openScheduledTasks = () => {
  void router?.push({ name: 'scheduled-tasks' })
}

const openGettingStarted = () => {
  void router?.push({ name: 'getting-started' })
}

const openAnalysisWorkbench = () => {
  void router?.push({
    name: 'analysis',
    query:
      router?.currentRoute?.value?.name === 'chat' && sessionStore.activeSessionId
        ? { session: sessionStore.activeSessionId }
        : {}
  })
}

const navigateToChat = async () => {
  if (!router) {
    return
  }

  if (router.currentRoute.value.name !== 'chat') {
    await router.push({ name: 'chat' })
  }
}

const startNewChat = async (options: StartNewConversationOptions) => {
  try {
    await navigateToChat()
  } catch (error) {
    console.warn('[WindowSideBar] Failed to switch to chat route:', error)
  } finally {
    await sessionStore.startNewConversation(options)
  }
}

const handleNewChat = async () => {
  await startNewChat({ refresh: true })
}

const handleNewChatForProject = async (projectPath: string | null) => {
  await projectStore.selectProject(projectPath, 'manual')
  await startNewChat({ refresh: true, projectDir: projectPath })
}

const handleNewChatForWorkspaceGroup = async (group: SessionGroup) => {
  if (!canStartConversationInProjectGroup(group)) {
    return
  }
  await handleNewChatForProject(getWorkspacePath(group))
}

const handleAgentSelect = async (id: string | null) => {
  if (collapsed.value) {
    sidebarStore.setCollapsed(false)
  }

  const requestSeq = ++agentSwitchSeq

  agentSwitchQueue = agentSwitchQueue
    .then(async () => {
      const currentAgentId = sidebarSelectedAgentId.value
      const nextAgentId = currentAgentId === id ? null : id
      if (nextAgentId === currentAgentId) {
        return
      }

      if (sessionStore.hasActiveSession) {
        try {
          await sessionStore.closeSession()
        } catch (error) {
          console.warn(
            '[WindowSideBar] Failed to close active session before switching agent:',
            error
          )
          return
        }
      }

      if (requestSeq !== agentSwitchSeq) {
        return
      }

      agentStore.setSelectedAgent(nextAgentId)
    })
    .catch((error) => {
      console.warn('[WindowSideBar] Agent switch pipeline failed:', error)
    })

  await agentSwitchQueue
}

const handleSessionClick = async (session: { id: string }) => {
  try {
    await navigateToChat()
  } catch (error) {
    console.warn('[WindowSideBar] Failed to switch to chat route:', error)
  } finally {
    await sessionStore.selectSession(session.id)
  }
}

const openDeleteDialog = (session: UISession) => {
  deleteTargetSession.value = session
}

const handleDeleteConfirm = async () => {
  const targetSession = deleteTargetSession.value
  if (!targetSession) {
    return
  }

  try {
    await sessionStore.deleteSession(targetSession.id)
  } catch (error) {
    console.error(t('common.error.deleteChatFailed'), error)
  }

  deleteTargetSession.value = null
}

onMounted(() => {
  void projectStore.fetchEnvironments()
})
</script>

<style scoped>
.window-drag-region {
  -webkit-app-region: drag;
}

.window-no-drag-region {
  -webkit-app-region: no-drag;
}

.window-sidebar-shell {
  contain: layout style;
}

.window-sidebar-session-column {
  backface-visibility: hidden;
}

.session-list {
  overflow-anchor: none;
}

.chat-session-row-enter-active {
  transition:
    opacity var(--dc-motion-fast) var(--dc-ease-out-soft),
    transform var(--dc-motion-fast) var(--dc-ease-out-soft);
}

.chat-session-row-enter-from {
  opacity: 0;
  transform: translateY(-4px);
}

.chat-session-row-move {
  transition: transform var(--dc-motion-default) var(--dc-ease-out-express);
}

.chat-session-rows-static .chat-session-row-enter-active,
.chat-session-rows-static .chat-session-row-move {
  transition: none;
}

.chat-session-rows-static .chat-session-row-enter-from {
  opacity: 1;
  transform: translateY(0);
}

:deep(.sidebar-project-group-ghost) {
  opacity: 0.45;
}

:deep(.sidebar-project-group-chosen) {
  background: hsl(var(--accent) / 0.35);
}

button,
input {
  -webkit-app-region: no-drag;
}

:global(.sidebar-pin-flight) {
  transform: translateZ(0);
  backface-visibility: hidden;
}

:global(.sidebar-pin-flight .pin-button) {
  visibility: visible !important;
  opacity: 1 !important;
  pointer-events: none;
  border-color: transparent;
  background-color: transparent;
  box-shadow: none;
  backdrop-filter: none;
  transform: translate3d(0, -50%, 0) scale(1);
  transition: none;
}

:global(.sidebar-pin-flight .session-content) {
  transform: translateX(var(--pin-text-shift)) !important;
}

.theme-icon-wrap {
  display: grid;
  place-items: center;
  width: 1.15rem;
  height: 1.15rem;
}

.theme-icon {
  /* 两个图标堆叠在同一网格单元，自动居中且不占额外空间 */
  grid-area: 1 / 1;
  width: 1.15rem;
  height: 1.15rem;
  /* 提升到独立合成层，让过渡跑在 GPU 合成线程上，
     避免被切换主题时的全局重绘阻塞而掉帧 */
  will-change: transform, opacity;
}

/* 形态变化交给 line-md 的线条流动动画；这里再叠加淡入缩放增强存在感 */
.theme-icon-enter-active {
  transition:
    opacity var(--dc-motion-default) var(--dc-ease-out-soft),
    transform var(--dc-motion-default) var(--dc-ease-out-express);
}

.theme-icon-leave-active {
  transition:
    opacity var(--dc-motion-fast) var(--dc-ease-out-soft),
    transform var(--dc-motion-fast) var(--dc-ease-out-express);
}

.theme-icon-enter-from {
  opacity: 0;
  transform: scale(0.4);
}

.theme-icon-leave-to {
  opacity: 0;
  transform: scale(0.7);
}

@media (prefers-reduced-motion: reduce) {
  .window-sidebar-shell,
  .window-sidebar-session-column,
  .chat-session-row-enter-active,
  .chat-session-row-move {
    transition: none;
  }

  .chat-session-row-enter-from {
    opacity: 1;
    transform: translateY(0);
  }

  .theme-icon-enter-active,
  .theme-icon-leave-active {
    transition: none;
  }
}
</style>
