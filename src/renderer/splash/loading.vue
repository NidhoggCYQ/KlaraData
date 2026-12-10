<template>
  <div
    class="splash-shell"
    :class="{ 'splash-shell--manual-unlock': mode === 'unlock' || mode === 'recovery' }"
  >
    <div v-if="mode === 'unlock'" class="unlock-stage unlock-stage--manual">
      <div class="surface-glow" aria-hidden="true"></div>
      <form class="unlock-panel unlock-panel--manual" @submit.prevent="submitUnlock">
        <div class="brand-badge brand-badge--sm" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" class="brand-svg">
            <path
              d="M7.3 6.3V17.7"
              stroke="currentColor"
              stroke-width="2.15"
              stroke-linecap="round"
            />
            <path
              d="M15.8 6.9L10.6 12L16.2 17.7"
              stroke="currentColor"
              stroke-opacity="0.92"
              stroke-width="2.05"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <circle cx="16.4" cy="6.3" r="1.75" fill="#38BDF8" />
          </svg>
        </div>
        <div class="unlock-title">KlaraData</div>
        <div class="unlock-subtitle">Local database is encrypted</div>
        <label class="unlock-label" for="database-password">SQLite password</label>
        <input
          id="database-password"
          ref="passwordInput"
          v-model="password"
          class="unlock-input"
          type="password"
          autocomplete="current-password"
          autofocus
          :disabled="unlockSubmitting || isDebugPreview"
        />
        <div v-if="unlockMessage" class="unlock-message">{{ unlockMessage }}</div>
        <div class="unlock-actions">
          <button
            class="unlock-button unlock-button--primary"
            type="submit"
            :disabled="!password || unlockSubmitting || isDebugPreview"
          >
            {{ unlockSubmitting ? 'Opening...' : 'Unlock' }}
          </button>
          <button
            class="unlock-button"
            type="button"
            :disabled="isDebugPreview"
            @click="cancelUnlock"
          >
            Quit
          </button>
        </div>
        <p class="unlock-hint">
          {{ isDebugPreview ? t('settings.debug.splash.previewHint') : unlockHint }}
        </p>
      </form>
    </div>

    <div v-else-if="mode === 'recovery'" class="unlock-stage unlock-stage--manual">
      <div class="surface-glow" aria-hidden="true"></div>
      <form class="unlock-panel unlock-panel--manual" @submit.prevent="submitRecoveryPassword">
        <div class="brand-badge brand-badge--sm" aria-hidden="true">
          <svg viewBox="0 0 24 24" fill="none" class="brand-svg">
            <path
              d="M7.3 6.3V17.7"
              stroke="currentColor"
              stroke-width="2.15"
              stroke-linecap="round"
            />
            <path
              d="M15.8 6.9L10.6 12L16.2 17.7"
              stroke="currentColor"
              stroke-opacity="0.92"
              stroke-width="2.05"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <circle cx="16.4" cy="6.3" r="1.75" fill="#38BDF8" />
          </svg>
        </div>
        <div class="unlock-title">KlaraData</div>
        <div class="unlock-subtitle">{{ recoverySubtitle }}</div>
        <template v-if="recoveryNeedsPassword">
          <label class="unlock-label" for="database-recovery-password">SQLite password</label>
          <input
            id="database-recovery-password"
            ref="recoveryPasswordInput"
            v-model="password"
            class="unlock-input"
            type="password"
            autocomplete="current-password"
            autofocus
            :disabled="unlockSubmitting || isDebugPreview"
          />
        </template>
        <div v-if="recoveryMessage" class="unlock-message">{{ recoveryMessage }}</div>
        <div class="unlock-actions">
          <button
            v-if="recoveryNeedsPassword"
            class="unlock-button unlock-button--primary"
            type="submit"
            :disabled="!password || unlockSubmitting || isDebugPreview"
          >
            {{ unlockSubmitting ? 'Opening...' : 'Unlock' }}
          </button>
          <button
            class="unlock-button"
            :class="{ 'unlock-button--primary': !recoveryNeedsPassword }"
            type="button"
            :disabled="unlockSubmitting || isDebugPreview"
            @click="requestStartEmpty"
          >
            {{ confirmingStartEmpty ? 'Confirm start empty' : 'Start empty' }}
          </button>
          <button
            class="unlock-button"
            type="button"
            :disabled="unlockSubmitting || isDebugPreview"
            @click="cancelRecovery"
          >
            Quit
          </button>
        </div>
        <p class="unlock-hint">Original files will be kept at {{ recoveryPreservedPath }}.</p>
      </form>
    </div>

    <div v-else-if="mode === 'system-unlock'" class="unlock-stage">
      <div class="loader-card loader-card--unlock">
        <div class="card-ambient" aria-hidden="true"></div>
        <div class="brand-stage" aria-hidden="true">
          <span class="brand-halo"></span>
          <div class="brand-badge">
            <svg viewBox="0 0 24 24" fill="none" class="brand-svg">
              <path class="sp-stem" d="M7.3 6.3V17.7" />
              <path class="sp-track" d="M16.2 17.7L10.6 12L15.8 6.9" />
              <path class="sp-flow" d="M16.2 17.7L10.6 12L15.8 6.9" />
              <circle class="sp-node sp-node--focus" cx="16.4" cy="6.3" r="1.8" />
            </svg>
          </div>
        </div>
        <h1 class="brand-wordmark">KlaraData</h1>
        <p class="loader-status">Unlocking local database</p>
        <p class="unlock-hint unlock-hint--center">
          Reading the saved password from the system credential store.
        </p>
      </div>
    </div>

    <section v-else class="loader-stage" data-testid="replica-splash">
      <div class="loader-card">
        <div class="card-ambient" aria-hidden="true"></div>
        <div class="card-grid" aria-hidden="true"></div>

        <div class="brand-stage" aria-hidden="true">
          <span class="brand-halo"></span>
          <span class="brand-ring"></span>
          <div class="brand-badge">
            <svg viewBox="0 0 24 24" fill="none" class="brand-svg">
              <path class="sp-stem" d="M7.3 6.3V17.7" />
              <path class="sp-track" d="M16.2 17.7L10.6 12L15.8 6.9" />
              <path class="sp-flow" d="M16.2 17.7L10.6 12L15.8 6.9" />
              <circle class="sp-node sp-node--focus" cx="16.4" cy="6.3" r="1.8" />
            </svg>
          </div>
        </div>

        <div class="brand-copy">
          <h1 class="brand-wordmark">KlaraData</h1>
          <p class="loader-status" role="status">{{ t('common.loading') }}</p>
        </div>

        <div class="beam-track" aria-hidden="true">
          <span class="beam-pulse"></span>
        </div>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import {
  type DatabaseRecoveryRequestPayload,
  type DatabaseUnlockProgressPayload,
  type DatabaseUnlockRequestPayload
} from '@shared/contracts/databaseSecurity'
import type { SplashDebugMode } from '@shared/contracts/splash'

const { t } = useI18n()

const mode = ref<'loading' | 'system-unlock' | 'unlock' | 'recovery'>('loading')
const requestId = ref('')
const password = ref('')
const unlockReason = ref<DatabaseUnlockRequestPayload['reason']>('manual-required')
const recoveryKind = ref<DatabaseRecoveryRequestPayload['kind']>('true-corruption')
const recoveryPreservedPath = ref('')
const recoveryInvalidPassword = ref(false)
const recoveryQuarantineFailed = ref(false)
const confirmingStartEmpty = ref(false)
const safeStorageAvailable = ref(false)
const unlockSubmitting = ref(false)
const passwordInput = ref<HTMLInputElement | null>(null)
const recoveryPasswordInput = ref<HTMLInputElement | null>(null)
const isDebugPreview = ref(false)

const unlockMessage = computed(() => {
  if (unlockReason.value === 'invalid') {
    return 'Wrong password. Try again.'
  }
  return ''
})

const recoveryNeedsPassword = computed(() => recoveryKind.value === 'unreadable')

const recoverySubtitle = computed(() => {
  if (recoveryKind.value === 'unreadable') {
    return 'This database cannot be read. It may be encrypted or damaged.'
  }
  if (recoveryKind.value === 'orphaned-sidecar') {
    return 'A leftover database journal was found without its main file.'
  }
  return 'The local database is damaged.'
})

const recoveryMessage = computed(() => {
  if (recoveryQuarantineFailed.value) {
    return 'Could not move the original files. Try Start empty again or quit.'
  }
  if (recoveryInvalidPassword.value) {
    return 'Wrong password. Try again.'
  }
  return ''
})

const unlockHint = computed(() => {
  if (unlockReason.value === 'system-key-missing') {
    return 'The saved system credential is missing or cannot be decrypted. Enter the SQLite password once to unlock and save it again.'
  }
  if (!safeStorageAvailable.value) {
    return 'System unlock is unavailable on this device, so manual unlock is required.'
  }
  return 'Enter the SQLite password to unlock this database. Future startups can open automatically after it is saved to the system credential store.'
})

const focusPasswordInput = () => {
  void nextTick(() => {
    passwordInput.value?.focus()
  })
}

const handleDebugMode = (debugMode: SplashDebugMode) => {
  isDebugPreview.value = debugMode === 'unlock' || debugMode === 'recovery'
  requestId.value = ''
  password.value = ''
  unlockSubmitting.value = false
  confirmingStartEmpty.value = false
  if (debugMode === 'recovery') {
    recoveryKind.value = 'unreadable'
    recoveryPreservedPath.value = 'agent.db.corrupt.preview'
    recoveryInvalidPassword.value = false
    recoveryQuarantineFailed.value = false
  }
  mode.value = debugMode
}

const handleRecoveryRequest = (payload: DatabaseRecoveryRequestPayload) => {
  isDebugPreview.value = false
  requestId.value = payload.requestId
  recoveryKind.value = payload.kind
  recoveryPreservedPath.value = payload.preservedPath
  recoveryInvalidPassword.value = payload.invalidPassword === true
  recoveryQuarantineFailed.value = payload.quarantineFailed === true
  confirmingStartEmpty.value = false
  password.value = ''
  unlockSubmitting.value = false
  mode.value = 'recovery'
  if (payload.kind === 'unreadable') {
    void nextTick(() => {
      recoveryPasswordInput.value?.focus()
    })
  }
}

const handleUnlockRequest = (payload: DatabaseUnlockRequestPayload) => {
  isDebugPreview.value = false
  requestId.value = payload.requestId
  unlockReason.value = payload.reason
  safeStorageAvailable.value = payload.safeStorageAvailable
  password.value = ''
  unlockSubmitting.value = false
  mode.value = 'unlock'
  focusPasswordInput()
}

const handleUnlockProgress = (payload: DatabaseUnlockProgressPayload) => {
  isDebugPreview.value = false
  unlockSubmitting.value = false
  if (payload.active) {
    safeStorageAvailable.value = payload.safeStorageAvailable
    mode.value = 'system-unlock'
    return
  }
  if (mode.value === 'system-unlock') {
    mode.value = 'loading'
  }
}

const submitUnlock = () => {
  if (isDebugPreview.value || !requestId.value || !password.value || unlockSubmitting.value) {
    return
  }
  unlockSubmitting.value = true
  window.deepchatSplash.submitUnlock({
    requestId: requestId.value,
    password: password.value
  })
  password.value = ''
}

const submitRecoveryPassword = () => {
  if (
    !requestId.value ||
    !password.value ||
    unlockSubmitting.value ||
    !recoveryNeedsPassword.value
  ) {
    return
  }
  unlockSubmitting.value = true
  window.deepchatSplash.submitRecovery({
    requestId: requestId.value,
    action: 'password',
    password: password.value
  })
  password.value = ''
}

const requestStartEmpty = () => {
  if (!requestId.value || unlockSubmitting.value) {
    return
  }
  if (!confirmingStartEmpty.value) {
    confirmingStartEmpty.value = true
    return
  }
  unlockSubmitting.value = true
  window.deepchatSplash.submitRecovery({
    requestId: requestId.value,
    action: 'start-empty'
  })
}

const cancelRecovery = () => {
  if (!requestId.value) {
    return
  }
  const canceledRequestId = requestId.value
  unlockSubmitting.value = false
  window.deepchatSplash.cancelRecovery({
    requestId: canceledRequestId
  })
  requestId.value = ''
  password.value = ''
  confirmingStartEmpty.value = false
  mode.value = 'loading'
}

const cancelUnlock = () => {
  if (isDebugPreview.value || !requestId.value) {
    return
  }
  const canceledRequestId = requestId.value
  unlockSubmitting.value = false
  window.deepchatSplash.cancelUnlock({
    requestId: canceledRequestId
  })
  requestId.value = ''
  password.value = ''
  unlockReason.value = 'manual-required'
  safeStorageAvailable.value = false
  mode.value = 'loading'
}

const cleanupListeners: Array<() => void> = []

onMounted(() => {
  cleanupListeners.push(
    window.deepchatSplash.onUnlockRequest(handleUnlockRequest),
    window.deepchatSplash.onUnlockProgress(handleUnlockProgress),
    window.deepchatSplash.onRecoveryRequest(handleRecoveryRequest),
    window.deepchatSplash.onDebugMode(handleDebugMode)
  )
})

onBeforeUnmount(() => {
  for (const cleanup of cleanupListeners.splice(0)) {
    cleanup()
  }
})
</script>

<style scoped>
.splash-shell {
  --sp-card-bg-top: #141416;
  --sp-card-bg-mid: #0b0b0d;
  --sp-card-bg-bot: #070708;
  --sp-card-border: rgb(255 255 255 / 11%);
  --sp-card-highlight: rgb(255 255 255 / 12%);
  --sp-badge-bg-top: #202024;
  --sp-badge-bg-bot: #121215;
  --sp-badge-border: rgb(255 255 255 / 14%);
  --sp-fg: #f5f5f7;
  --sp-muted: rgb(255 255 255 / 50%);
  --sp-track: rgb(255 255 255 / 16%);
  --sp-grid: rgb(255 255 255 / 3.5%);
  --sp-ambient: rgb(255 255 255 / 8%);
  --sp-beam-track: rgb(255 255 255 / 9%);
  --sp-beam-core: #ffffff;
  --sp-shadow: 0 20px 54px rgb(0 0 0 / 62%);

  position: relative;
  width: 100%;
  height: 100vh;
  overflow: hidden;
  background: transparent;
  user-select: none;
  font-family:
    'Geist',
    'Segoe UI',
    'Noto Sans SC',
    -apple-system,
    BlinkMacSystemFont,
    sans-serif;
}

.loader-stage,
.unlock-stage {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
}

.loader-stage {
  pointer-events: none;
}

.loader-card {
  position: relative;
  display: flex;
  width: 100%;
  height: 100%;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 16px;
  overflow: hidden;
  border: 1px solid var(--sp-card-border);
  border-radius: 20px;
  background: linear-gradient(
    165deg,
    var(--sp-card-bg-top) 0%,
    var(--sp-card-bg-mid) 56%,
    var(--sp-card-bg-bot) 100%
  );
  box-shadow:
    var(--sp-shadow),
    inset 0 1px 0 var(--sp-card-highlight);
  animation: sp-card-enter 320ms cubic-bezier(0.16, 1, 0.3, 1) both;
}

.card-ambient {
  position: absolute;
  top: -42%;
  left: 50%;
  width: 280px;
  height: 220px;
  border-radius: 50%;
  background: radial-gradient(ellipse at center, var(--sp-ambient) 0%, transparent 72%);
  transform: translateX(-50%);
  pointer-events: none;
  animation: sp-ambient-breathe 3.6s ease-in-out infinite;
}

.card-grid {
  position: absolute;
  inset: 0;
  background-image:
    linear-gradient(to right, var(--sp-grid) 1px, transparent 1px),
    linear-gradient(to bottom, var(--sp-grid) 1px, transparent 1px);
  background-size: 28px 28px;
  mask-image: radial-gradient(ellipse 76% 68% at 50% 42%, #000 10%, transparent 82%);
  pointer-events: none;
}

.brand-stage {
  position: relative;
  display: grid;
  width: 74px;
  height: 74px;
  place-items: center;
}

.brand-halo {
  position: absolute;
  inset: -6px;
  border-radius: 22px;
  background: radial-gradient(
    circle at 65% 32%,
    rgb(56 189 248 / 24%) 0%,
    rgb(255 255 255 / 12%) 42%,
    transparent 70%
  );
  filter: blur(8px);
  animation: sp-halo-pulse 2.4s ease-in-out infinite;
}

.brand-ring {
  position: absolute;
  inset: 1px;
  border-radius: 17px;
  border: 1px solid rgb(255 255 255 / 10%);
  animation: sp-ring-expand 2.4s cubic-bezier(0.22, 1, 0.36, 1) infinite;
}

.brand-badge {
  position: relative;
  z-index: 1;
  display: grid;
  width: 58px;
  height: 58px;
  place-items: center;
  border: 1px solid var(--sp-badge-border);
  border-radius: 15px;
  background: linear-gradient(155deg, var(--sp-badge-bg-top), var(--sp-badge-bg-bot));
  box-shadow:
    0 10px 24px rgb(0 0 0 / 45%),
    inset 0 1px 0 rgb(255 255 255 / 15%);
  color: var(--sp-fg);
}

.brand-badge--sm {
  width: 42px;
  height: 42px;
  border-radius: 11px;
  margin-bottom: 4px;
}

.brand-svg {
  width: 32px;
  height: 32px;
  overflow: visible;
}

.brand-badge--sm .brand-svg {
  width: 24px;
  height: 24px;
}

.sp-stem {
  stroke: var(--sp-fg);
  stroke-width: 2.2;
  stroke-linecap: round;
}

.sp-track {
  stroke: var(--sp-track);
  stroke-width: 2.1;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.sp-flow {
  stroke: var(--sp-fg);
  stroke-width: 2.15;
  stroke-linecap: round;
  stroke-linejoin: round;
  stroke-dasharray: 10 20;
  stroke-dashoffset: 30;
  filter: drop-shadow(0 0 4px rgb(56 189 248 / 45%));
  animation: sp-path-flow 1.65s cubic-bezier(0.45, 0.05, 0.55, 0.95) infinite;
}

.sp-node {
  fill: #38bdf8;
  transform-box: fill-box;
  transform-origin: center;
}

.sp-node--focus {
  filter: drop-shadow(0 0 6px rgb(56 189 248 / 72%));
  animation: sp-node-pulse 1.65s ease-in-out infinite;
}

.brand-copy {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 5px;
}

.brand-wordmark {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.025em;
  line-height: 1.2;
  color: var(--sp-fg);
  background: linear-gradient(
    105deg,
    rgb(255 255 255 / 86%) 0%,
    #ffffff 45%,
    rgb(255 255 255 / 66%) 100%
  );
  background-size: 200% 100%;
  -webkit-background-clip: text;
  background-clip: text;
  -webkit-text-fill-color: transparent;
  animation: sp-shimmer 2.8s ease-in-out infinite;
}

.loader-status {
  margin: 0;
  font-size: 12px;
  font-weight: 400;
  letter-spacing: 0.01em;
  color: var(--sp-muted);
}

.beam-track {
  position: relative;
  z-index: 1;
  width: 128px;
  height: 2px;
  margin-top: 2px;
  overflow: hidden;
  border-radius: 999px;
  background: var(--sp-beam-track);
}

.beam-pulse {
  display: block;
  width: 46%;
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, transparent 0%, rgb(255 255 255 / 88%) 50%, transparent 100%);
  animation: sp-beam-slide 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
}

/* Unlock & Recovery dialogs aligned to SemaPath dark monochrome aesthetic */
.surface-glow {
  position: absolute;
  inset: 16px;
  border: 1px solid var(--sp-card-border);
  border-radius: 20px;
  background: linear-gradient(
    165deg,
    var(--sp-card-bg-top) 0%,
    var(--sp-card-bg-mid) 56%,
    var(--sp-card-bg-bot) 100%
  );
  box-shadow:
    var(--sp-shadow),
    inset 0 1px 0 var(--sp-card-highlight);
}

.unlock-panel {
  position: relative;
  z-index: 1;
  display: flex;
  width: min(352px, 100%);
  flex-direction: column;
  gap: 10px;
  padding: 22px 24px 24px;
}

.unlock-title {
  color: var(--sp-fg);
  font-size: 19px;
  font-weight: 600;
  letter-spacing: -0.02em;
}

.unlock-subtitle {
  color: rgb(255 255 255 / 68%);
  font-size: 13px;
}

.unlock-label {
  margin-top: 6px;
  color: rgb(255 255 255 / 72%);
  font-size: 12px;
}

.unlock-input {
  height: 36px;
  border: 1px solid rgb(255 255 255 / 14%);
  border-radius: 9px;
  outline: none;
  background: rgb(255 255 255 / 5%);
  color: var(--sp-fg);
  padding: 0 11px;
  font-size: 13px;
}

.unlock-input:focus {
  border-color: rgb(255 255 255 / 36%);
  box-shadow: 0 0 0 3px rgb(255 255 255 / 10%);
}

.unlock-message {
  color: #f87171;
  font-size: 12px;
}

.unlock-actions {
  display: flex;
  gap: 8px;
  margin-top: 4px;
}

.unlock-button {
  height: 34px;
  border: 1px solid rgb(255 255 255 / 14%);
  border-radius: 8px;
  background: rgb(255 255 255 / 5%);
  color: var(--sp-fg);
  padding: 0 14px;
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 140ms ease;
}

.unlock-button:hover:not(:disabled) {
  background: rgb(255 255 255 / 10%);
}

.unlock-button:disabled {
  cursor: default;
  opacity: 0.45;
}

.unlock-button--primary {
  border-color: #f5f5f7;
  background: #f5f5f7;
  color: #0a0a0c;
}

.unlock-button--primary:hover:not(:disabled) {
  background: #e4e4e7;
}

.unlock-hint {
  margin: 4px 0 0;
  color: rgb(255 255 255 / 50%);
  font-size: 12px;
  line-height: 1.5;
}

.unlock-hint--center {
  text-align: center;
  max-width: 260px;
}

@media (prefers-color-scheme: light) {
  .splash-shell {
    --sp-card-bg-top: #ffffff;
    --sp-card-bg-mid: #fafafa;
    --sp-card-bg-bot: #f4f4f6;
    --sp-card-border: rgb(0 0 0 / 10%);
    --sp-card-highlight: rgb(255 255 255 / 90%);
    --sp-badge-bg-top: #1a1a1d;
    --sp-badge-bg-bot: #0c0c0e;
    --sp-badge-border: rgb(0 0 0 / 14%);
    --sp-fg: #111113;
    --sp-muted: rgb(17 17 19 / 54%);
    --sp-track: rgb(255 255 255 / 22%);
    --sp-grid: rgb(0 0 0 / 3.5%);
    --sp-ambient: rgb(0 0 0 / 4.5%);
    --sp-beam-track: rgb(0 0 0 / 9%);
    --sp-shadow: 0 18px 44px rgb(0 0 0 / 16%);
  }

  .brand-badge {
    color: #ffffff;
  }

  .sp-stem,
  .sp-flow {
    stroke: #ffffff;
    fill: none;
  }

  .sp-track {
    stroke: rgb(255 255 255 / 26%);
  }

  .sp-node {
    stroke: none;
    fill: #38bdf8;
  }

  .brand-wordmark {
    background: linear-gradient(
      105deg,
      rgb(17 17 19 / 90%) 0%,
      #111113 45%,
      rgb(17 17 19 / 64%) 100%
    );
    -webkit-background-clip: text;
    background-clip: text;
  }

  .beam-pulse {
    background: linear-gradient(90deg, transparent 0%, rgb(17 17 19 / 78%) 50%, transparent 100%);
  }

  .unlock-subtitle,
  .unlock-label {
    color: rgb(17 17 19 / 70%);
  }

  .unlock-input {
    border-color: rgb(0 0 0 / 14%);
    background: #ffffff;
    color: #111113;
  }

  .unlock-button {
    border-color: rgb(0 0 0 / 14%);
    background: #ffffff;
    color: #111113;
  }

  .unlock-button--primary {
    border-color: #111113;
    background: #111113;
    color: #ffffff;
  }

  .unlock-hint {
    color: rgb(17 17 19 / 54%);
  }
}

@keyframes sp-card-enter {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.975);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes sp-ambient-breathe {
  0%,
  100% {
    opacity: 0.65;
    transform: translateX(-50%) scale(0.96);
  }
  50% {
    opacity: 1;
    transform: translateX(-50%) scale(1.06);
  }
}

@keyframes sp-halo-pulse {
  0%,
  100% {
    opacity: 0.45;
    transform: scale(0.94);
  }
  50% {
    opacity: 0.95;
    transform: scale(1.06);
  }
}

@keyframes sp-ring-expand {
  0% {
    opacity: 0.45;
    transform: scale(0.95);
  }
  70% {
    opacity: 0;
    transform: scale(1.22);
  }
  100% {
    opacity: 0;
    transform: scale(1.22);
  }
}

@keyframes sp-path-flow {
  0% {
    stroke-dashoffset: 30;
  }
  100% {
    stroke-dashoffset: 0;
  }
}

@keyframes sp-node-pulse {
  0%,
  100% {
    opacity: 0.62;
    transform: scale(0.92);
  }
  45% {
    opacity: 1;
    transform: scale(1.16);
  }
}

@keyframes sp-shimmer {
  0%,
  100% {
    background-position: 0% 50%;
  }
  50% {
    background-position: 100% 50%;
  }
}

@keyframes sp-beam-slide {
  from {
    transform: translateX(-120%);
  }
  to {
    transform: translateX(260%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .loader-card,
  .card-ambient,
  .brand-halo,
  .brand-ring,
  .sp-flow,
  .sp-node,
  .brand-wordmark,
  .beam-pulse {
    animation: none;
  }

  .sp-flow {
    stroke-dasharray: none;
    stroke-dashoffset: 0;
  }
}
</style>
