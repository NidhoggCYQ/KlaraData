import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import LoggingSettingsSection from '@/../settings/components/common/LoggingSettingsSection.vue'

const configClientMock = vi.hoisted(() => ({
  getLoggingDiagnostics: vi.fn(),
  openLoggingFolder: vi.fn()
}))

const uiSettingsStoreMock = vi.hoisted(() => ({
  loggingEnabled: true,
  setLoggingEnabled: vi.fn()
}))

const languageStoreMock = vi.hoisted(() => ({
  dir: 'ltr'
}))

vi.mock('@api/ConfigClient', () => ({
  createConfigClient: () => configClientMock
}))

vi.mock('@/stores/uiSettingsStore', () => ({
  useUiSettingsStore: () => uiSettingsStoreMock
}))

vi.mock('@/stores/language', () => ({
  useLanguageStore: () => languageStoreMock
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key
  })
}))

const buttonStub = defineComponent({
  name: 'DcButton',
  props: { disabled: { type: Boolean, default: false } },
  emits: ['click'],
  template:
    '<button type="button" :disabled="disabled" v-bind="$attrs" @click="$emit(\'click\')"><slot /></button>'
})

const badgeStub = defineComponent({
  name: 'DcBadge',
  template: '<span v-bind="$attrs"><slot /></span>'
})

const switchStub = defineComponent({
  name: 'Switch',
  props: { modelValue: { type: Boolean, default: false } },
  emits: ['update:modelValue'],
  template: '<input type="checkbox" :checked="modelValue" />'
})

const passthroughStub = (name: string) =>
  defineComponent({
    name,
    template: '<div><slot /></div>'
  })

describe('LoggingSettingsSection', () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('loads and refreshes isolated profile directory and privacy log audit status', async () => {
    configClientMock.getLoggingDiagnostics
      .mockResolvedValueOnce({
        loggingEnabled: true,
        privacyModeEnabled: true,
        userDataDir: 'C:\\SemaPath\\profile-a',
        logsDir: 'C:\\SemaPath\\profile-a\\logs',
        logsDirExists: true,
        isolatedProfile: true,
        redactionPolicy: 'strict-allowlist-v1',
        auditStatus: 'clean',
        files: [
          {
            name: 'main.jsonl',
            exists: true,
            bytes: 2048,
            lineCount: 6,
            validRecordCount: 6,
            invalidLineCount: 0,
            sensitivePatternHits: 0,
            truncated: false
          },
          {
            name: 'main.old.jsonl',
            exists: false,
            bytes: 0,
            lineCount: 0,
            validRecordCount: 0,
            invalidLineCount: 0,
            sensitivePatternHits: 0,
            truncated: false
          }
        ],
        checkedAt: 1764740000000
      })
      .mockResolvedValueOnce({
        loggingEnabled: true,
        privacyModeEnabled: false,
        userDataDir: 'C:\\SemaPath\\profile-a',
        logsDir: 'C:\\SemaPath\\profile-a\\logs',
        logsDirExists: true,
        isolatedProfile: true,
        redactionPolicy: 'strict-allowlist-v1',
        auditStatus: 'attention',
        files: [
          {
            name: 'main.jsonl',
            exists: true,
            bytes: 4096,
            lineCount: 7,
            validRecordCount: 6,
            invalidLineCount: 1,
            sensitivePatternHits: 1,
            truncated: false
          },
          {
            name: 'main.old.jsonl',
            exists: false,
            bytes: 0,
            lineCount: 0,
            validRecordCount: 0,
            invalidLineCount: 0,
            sensitivePatternHits: 0,
            truncated: false
          }
        ],
        checkedAt: 1764740005000
      })

    const wrapper = mount(LoggingSettingsSection, {
      global: {
        stubs: {
          Icon: true,
          DcBadge: badgeStub,
          DcButton: buttonStub,
          Switch: switchStub,
          Dialog: passthroughStub('Dialog'),
          DialogContent: passthroughStub('DialogContent'),
          DialogHeader: passthroughStub('DialogHeader'),
          DialogTitle: passthroughStub('DialogTitle'),
          DialogDescription: passthroughStub('DialogDescription'),
          DialogFooter: passthroughStub('DialogFooter')
        }
      }
    })

    await flushPromises()

    expect(wrapper.get('[data-testid="logging-audit-status"]').attributes('data-status')).toBe(
      'clean'
    )
    expect(wrapper.get('[data-testid="logging-userdata-dir"]').text()).toBe(
      'C:\\SemaPath\\profile-a'
    )
    expect(wrapper.get('[data-testid="logging-logs-dir"]').text()).toBe(
      'C:\\SemaPath\\profile-a\\logs'
    )
    expect(wrapper.get('[data-testid="logging-file-main.jsonl"]').text()).toContain('"valid":6')

    await wrapper.get('[data-testid="logging-refresh-diagnostics"]').trigger('click')
    await flushPromises()

    expect(configClientMock.getLoggingDiagnostics).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[data-testid="logging-audit-status"]').attributes('data-status')).toBe(
      'attention'
    )
    expect(wrapper.get('[data-testid="logging-file-main.jsonl"]').text()).toContain('"sensitive":1')
  })
})
