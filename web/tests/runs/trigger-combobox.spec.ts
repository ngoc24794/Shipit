import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { mount as baseMount, flushPromises, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createRouter, createMemoryHistory } from 'vue-router'
import RunsView from '../../src/views/runs/RunsView.vue'
import { MockShipitApi } from '../../src/api/mock'
import { setApi } from '../../src/api'
import { useRunsStore } from '../../src/stores/runs'

describe('RunsView trigger combobox overlay & auto-focus', () => {
  let mockApi: MockShipitApi
  let router: ReturnType<typeof createRouter>
  const mountedWrappers: VueWrapper[] = []

  const mount: typeof baseMount = ((component: any, options?: any) => {
    const w = baseMount(component, {
      attachTo: document.body,
      ...options
    })
    mountedWrappers.push(w)
    return w
  }) as typeof baseMount

  beforeEach(async () => {
    setActivePinia(createPinia())
    mockApi = new MockShipitApi()
    setApi(mockApi)

    router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'runs', component: RunsView },
        { path: '/runs/:id', name: 'run-detail', component: { template: '<div>Detail</div>' } },
        { path: '/pipelines', name: 'pipelines', component: { template: '<div>Pipelines</div>' } },
        { path: '/jobs/:id', name: 'job-detail', component: { template: '<div>Job</div>' } }
      ]
    })
    await router.push('/')
    await router.isReady()
  })

  afterEach(() => {
    while (mountedWrappers.length > 0) {
      mountedWrappers.pop()?.unmount()
    }
    vi.restoreAllMocks()
    document.body.innerHTML = ''
  })

  async function mountAndOpenTriggerModal() {
    const wrapper = mount(RunsView, {
      global: {
        plugins: [router],
        stubs: {
          AppLayout: { template: '<div><slot /></div>' }
        }
      }
    })

    await new Promise((r) => setTimeout(r, 80))
    await flushPromises()
    await wrapper.vm.$nextTick()

    const store = useRunsStore()
    for (let i = 0; i < 30 && (store.loading || store.loadingPipelines || store.loadingJobs); i++) {
      await new Promise((r) => setTimeout(r, 20))
      await flushPromises()
      await wrapper.vm.$nextTick()
    }

    const openBtn = wrapper.find('button:has(.fill-current)')
    await openBtn.trigger('click')
    await flushPromises()
    await wrapper.vm.$nextTick()

    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null
    expect(dialog).not.toBeNull()
    return { wrapper, dialog: dialog! }
  }

  it('teleports the dropdown to body as a fixed floating overlay with z-index >= 9999 and matching width', async () => {
    const { wrapper, dialog } = await mountAndOpenTriggerModal()

    const triggerBtn = dialog.querySelector('button[role="combobox"]') as HTMLButtonElement
    expect(triggerBtn).not.toBeNull()

    vi.spyOn(triggerBtn, 'getBoundingClientRect').mockReturnValue({
      x: 100,
      y: 200,
      width: 340,
      height: 40,
      top: 200,
      right: 440,
      bottom: 240,
      left: 100,
      toJSON: () => ({})
    } as DOMRect)

    triggerBtn.click()
    await flushPromises()
    await wrapper.vm.$nextTick()

    const dropdown = document.body.querySelector(
      '[data-testid="runs-trigger-combobox-dropdown"]'
    ) as HTMLElement | null
    expect(dropdown).not.toBeNull()

    // Rendered directly in document.body, outside the dialog flow container
    expect(dropdown!.parentElement).toBe(document.body)
    expect(dialog.contains(dropdown)).toBe(false)

    // Floating overlay positioning & width matching trigger
    expect(dropdown!.style.position).toBe('fixed')
    expect(Number(dropdown!.style.zIndex)).toBeGreaterThanOrEqual(9999)
    expect(dropdown!.style.width).toBe('340px')
  })

  it('auto-focuses the search input as soon as the combobox opens', async () => {
    const { wrapper, dialog } = await mountAndOpenTriggerModal()

    const triggerBtn = dialog.querySelector('button[role="combobox"]') as HTMLButtonElement
    triggerBtn.click()
    await flushPromises()
    await wrapper.vm.$nextTick()

    const searchInput = document.body.querySelector(
      '[data-testid="runs-trigger-combobox-dropdown"] input[aria-label="Lọc danh sách"]'
    ) as HTMLInputElement | null
    expect(searchInput).not.toBeNull()
    expect(document.activeElement).toBe(searchInput)
  })

  it('filters options as user types and selects an option on click, closing the dropdown', async () => {
    const { wrapper, dialog } = await mountAndOpenTriggerModal()

    // Switch to Job so we have multiple distinct options
    const jobToggle = Array.from(
      dialog.querySelectorAll('div[aria-label="Loại đối tượng chạy"] button')
    ).find((b) => b.textContent?.trim() === 'Job') as HTMLButtonElement
    jobToggle.click()
    await flushPromises()
    await wrapper.vm.$nextTick()

    const triggerBtn = dialog.querySelector('button[role="combobox"]') as HTMLButtonElement
    triggerBtn.click()
    await flushPromises()
    await wrapper.vm.$nextTick()

    const searchInput = document.body.querySelector(
      '[data-testid="runs-trigger-combobox-dropdown"] input[aria-label="Lọc danh sách"]'
    ) as HTMLInputElement
    searchInput.value = 'dbmigrator'
    searchInput.dispatchEvent(new Event('input', { bubbles: true }))
    await wrapper.vm.$nextTick()

    const options = Array.from(
      document.body.querySelectorAll('[data-testid="runs-trigger-combobox-dropdown"] li[role="option"]')
    ) as HTMLLIElement[]
    expect(options.length).toBe(1)
    expect(options[0].textContent).toContain('avina-dbmigrator')

    options[0].click()
    await flushPromises()
    await wrapper.vm.$nextTick()

    expect(
      document.body.querySelector('[data-testid="runs-trigger-combobox-dropdown"]')
    ).toBeNull()
    expect(triggerBtn.getAttribute('aria-expanded')).toBe('false')
    expect(triggerBtn.textContent).toContain('avina-dbmigrator')
  })

  it('closes the dropdown on outside click or Escape without closing the trigger dialog', async () => {
    const { wrapper, dialog } = await mountAndOpenTriggerModal()

    const triggerBtn = dialog.querySelector('button[role="combobox"]') as HTMLButtonElement

    // 1. Outside click closes dropdown, keeps dialog open
    triggerBtn.click()
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(
      document.body.querySelector('[data-testid="runs-trigger-combobox-dropdown"]')
    ).not.toBeNull()

    dialog.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(
      document.body.querySelector('[data-testid="runs-trigger-combobox-dropdown"]')
    ).toBeNull()
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()

    // 2. Escape inside search input closes dropdown, keeps dialog open
    triggerBtn.click()
    await flushPromises()
    await wrapper.vm.$nextTick()
    const searchInput = document.body.querySelector(
      '[data-testid="runs-trigger-combobox-dropdown"] input[aria-label="Lọc danh sách"]'
    ) as HTMLInputElement
    expect(searchInput).not.toBeNull()

    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    await flushPromises()
    await wrapper.vm.$nextTick()
    expect(
      document.body.querySelector('[data-testid="runs-trigger-combobox-dropdown"]')
    ).toBeNull()
    expect(document.body.querySelector('[role="dialog"]')).not.toBeNull()
  })
})
