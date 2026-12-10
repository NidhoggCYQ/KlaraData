import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import type { AnalysisTask } from '@shared/analysis'
import type { AnalysisMaterial } from '@shared/analysisMaterial'
import AnalysisMaterials from '@/components/analysis/AnalysisMaterials.vue'

const analysisClientMock = vi.hoisted(() => ({
  pickMaterials: vi.fn(),
  previewMaterial: vi.fn(),
  saveMaterial: vi.fn(),
  removeMaterial: vi.fn(),
  searchMaterials: vi.fn()
}))

vi.mock('@api/AnalysisClient', () => ({
  createAnalysisClient: () => analysisClientMock
}))

vi.mock('vue-i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) =>
      params ? `${key}:${JSON.stringify(params)}` : key
  })
}))

const buttonStub = defineComponent({
  name: 'Button',
  props: {
    disabled: { type: Boolean, default: false },
    type: { type: String, default: 'button' }
  },
  emits: ['click'],
  template:
    '<button :type="type" :disabled="disabled" v-bind="$attrs" @click="$emit(\'click\', $event)"><slot /></button>'
})

const inputStub = defineComponent({
  name: 'Input',
  props: {
    modelValue: { type: String, default: '' },
    disabled: { type: Boolean, default: false }
  },
  emits: ['update:modelValue'],
  template:
    '<input :value="modelValue" :disabled="disabled" v-bind="$attrs" @input="$emit(\'update:modelValue\', $event.target.value)" />'
})

const alertDialogStub = defineComponent({
  name: 'AlertDialog',
  props: { open: { type: Boolean, default: false } },
  template: '<div v-if="open"><slot /></div>'
})

const passthroughStub = (name: string) =>
  defineComponent({
    name,
    template: '<div><slot /></div>'
  })

function createMaterial(
  id: string,
  name: string,
  kind: 'md' | 'txt' | 'pdf' = 'md'
): AnalysisMaterial {
  return {
    id,
    name,
    kind,
    sha256: 'a'.repeat(64),
    bytes: 512,
    createdAt: '2026-12-03T00:00:00.000Z'
  }
}

function createTask(id: string, materials: AnalysisMaterial[]): AnalysisTask {
  return {
    version: 1,
    id,
    title: '测试任务',
    createdAt: '2026-12-03T00:00:00.000Z',
    updatedAt: '2026-12-03T00:00:00.000Z',
    sources: [],
    materials,
    runs: [],
    turns: []
  }
}

describe('AnalysisMaterials', () => {
  const matA = createMaterial('11111111-1111-4111-8111-111111111111', '华东口径.md', 'md')
  const matB = createMaterial('22222222-2222-4222-8222-222222222222', '上期汇总.pdf', 'pdf')

  beforeEach(() => {
    vi.clearAllMocks()
  })

  it('searches task materials, opens matched preview, and syncs search hits after removal', async () => {
    const task = createTask('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', [matA, matB])
    analysisClientMock.searchMaterials
      .mockResolvedValueOnce({
        query: '口径',
        searchedCount: 2,
        skippedPdfCount: 1,
        skippedUnreadableCount: 0,
        matches: [
          {
            material: matA,
            matchedIn: 'both',
            matchCount: 2,
            snippet: '门店实收按剔除退货口径统计'
          }
        ]
      })
      .mockResolvedValueOnce({
        query: '口径',
        searchedCount: 1,
        skippedPdfCount: 1,
        skippedUnreadableCount: 0,
        matches: []
      })
    analysisClientMock.previewMaterial.mockResolvedValueOnce({
      material: matA,
      text: '# 口径\n门店实收按剔除退货口径统计',
      truncated: false
    })
    analysisClientMock.removeMaterial.mockResolvedValueOnce(createTask(task.id, [matB]))

    const wrapper = mount(AnalysisMaterials, {
      props: { task },
      global: {
        stubs: {
          Icon: true,
          Button: buttonStub,
          Input: inputStub,
          AlertDialog: alertDialogStub,
          AlertDialogContent: passthroughStub('AlertDialogContent'),
          AlertDialogHeader: passthroughStub('AlertDialogHeader'),
          AlertDialogTitle: passthroughStub('AlertDialogTitle'),
          AlertDialogDescription: passthroughStub('AlertDialogDescription'),
          AlertDialogFooter: passthroughStub('AlertDialogFooter'),
          AlertDialogCancel: buttonStub,
          AlertDialogAsyncAction: buttonStub
        }
      }
    })

    await wrapper.get('[data-testid="material-search-input"]').setValue('口径')
    await wrapper.get('[data-testid="material-search-form"]').trigger('submit')
    await flushPromises()

    expect(analysisClientMock.searchMaterials).toHaveBeenCalledWith(task.id, '口径')
    expect(wrapper.find(`[data-testid="material-search-hit-${matA.id}"]`).exists()).toBe(true)
    expect(wrapper.get(`[data-testid="material-search-snippet-${matA.id}"]`).text()).toContain(
      '剔除退货口径'
    )
    expect(wrapper.find('[data-testid="material-search-pdf-note"]').exists()).toBe(true)

    await wrapper.get(`[data-testid="material-search-open-${matA.id}"]`).trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="material-text"]').text()).toContain('剔除退货口径')

    await wrapper.get(`[data-testid="material-remove-${matA.id}"]`).trigger('click')
    await wrapper.get('[data-testid="material-confirm-remove"]').trigger('click')
    await flushPromises()

    expect(analysisClientMock.removeMaterial).toHaveBeenCalledWith(task.id, matA.id)
    expect(analysisClientMock.searchMaterials).toHaveBeenCalledTimes(2)
    expect(wrapper.find(`[data-testid="material-search-hit-${matA.id}"]`).exists()).toBe(false)
    expect(wrapper.find('[data-testid="material-search-empty"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="material-preview"]').exists()).toBe(false)
  })
})
