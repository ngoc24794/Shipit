import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { nextTick } from 'vue'
import { mount, type VueWrapper } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import RunDialog from '../../src/components/RunDialog.vue'
import { HttpShipitApi } from '../../src/api/client'
import { MockShipitApi } from '../../src/api/mock'
import { setApi } from '../../src/api'
import { useJobsStore } from '../../src/stores/jobs'

const sampleTasks = [
  { position: 0, label: 'Chạy migration' },
  { position: 1, label: 'Seed dữ liệu' },
  { position: 2, label: 'Dọn cache' }
]

describe('Job Task Toggle (T2)', () => {
  describe('RunDialog & RunTasksSelector', () => {
    let activeWrapper: VueWrapper<any> | null = null

    afterEach(() => {
      activeWrapper?.unmount()
      activeWrapper = null
    })

    it('renders all tasks checked by default and omits skipTasks on confirm', async () => {
      activeWrapper = mount(RunDialog, {
        props: {
          modelValue: true,
          kind: 'job',
          targetName: 'db-migrator',
          tasks: sampleTasks
        },
        attachTo: document.body
      })
      await nextTick()

      const selector = document.body.querySelector('[data-testid="run-tasks-selector"]')
      expect(selector).toBeTruthy()
      expect(selector!.textContent).toContain('Các tác vụ thực hiện')

      for (const t of sampleTasks) {
        const row = document.body.querySelector(`[data-testid="run-task-row-${t.position}"]`)!
        expect(row).toBeTruthy()
        expect(row.textContent).toContain(t.label)
        expect(row.textContent).toContain('Chạy')
        const cb = row.querySelector('[role="checkbox"]') as HTMLElement
        expect(cb.getAttribute('aria-checked')).toBe('true')
      }

      const summary = document.body.querySelector('[data-testid="run-tasks-summary"]')!
      expect(summary.textContent).toContain('Chạy 3/3 tác vụ')

      const confirmBtn = document.body.querySelector('[data-testid="run-dialog-confirm"]') as HTMLButtonElement
      expect(confirmBtn.disabled).toBe(false)
      confirmBtn.click()
      await nextTick()

      expect(activeWrapper.emitted('confirm')).toEqual([[[]]])
    })

    it('emits sorted skipTasks positions when specific tasks are unchecked', async () => {
      activeWrapper = mount(RunDialog, {
        props: {
          modelValue: true,
          kind: 'job',
          targetName: 'db-migrator',
          tasks: sampleTasks
        },
        attachTo: document.body
      })
      await nextTick()

      const row2 = document.body.querySelector('[data-testid="run-task-row-2"]')!
      const row0 = document.body.querySelector('[data-testid="run-task-row-0"]')!
      ;(row2.querySelector('[role="checkbox"]') as HTMLElement).click()
      await nextTick()
      ;(row0.querySelector('[role="checkbox"]') as HTMLElement).click()
      await nextTick()

      expect(row0.textContent).toContain('Bỏ qua')
      expect(row2.textContent).toContain('Bỏ qua')
      expect(document.body.querySelector('[data-testid="run-tasks-summary"]')!.textContent).toContain('Chạy 1/3 tác vụ')

      const confirmBtn = document.body.querySelector('[data-testid="run-dialog-confirm"]') as HTMLButtonElement
      confirmBtn.click()
      await nextTick()

      expect(activeWrapper.emitted('confirm')).toEqual([[[], undefined, [0, 2]]])
    })

    it('disables confirm and blocks Enter when 0 tasks are selected and runjob is enabled', async () => {
      activeWrapper = mount(RunDialog, {
        props: {
          modelValue: true,
          kind: 'job',
          targetName: 'db-migrator',
          tasks: sampleTasks
        },
        attachTo: document.body
      })
      await nextTick()

      for (const t of sampleTasks) {
        const row = document.body.querySelector(`[data-testid="run-task-row-${t.position}"]`)!
        ;(row.querySelector('[role="checkbox"]') as HTMLElement).click()
        await nextTick()
      }

      const warning = document.body.querySelector('[data-testid="run-tasks-warning"]')
      expect(warning).toBeTruthy()
      expect(warning!.textContent).toContain('Cần chọn ít nhất 1 tác vụ để chạy')

      const confirmBtn = document.body.querySelector('[data-testid="run-dialog-confirm"]') as HTMLButtonElement
      expect(confirmBtn.disabled).toBe(true)

      const branchInput = document.body.querySelector('[data-testid="run-dialog-branch"]') as HTMLInputElement
      branchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      await nextTick()

      expect(activeWrapper.emitted('confirm')).toBeUndefined()
    })

    it('disables task toggles and allows confirm when runjob step is skipped', async () => {
      activeWrapper = mount(RunDialog, {
        props: {
          modelValue: true,
          kind: 'job',
          targetName: 'db-migrator',
          tasks: sampleTasks
        },
        attachTo: document.body
      })
      await nextTick()

      // First uncheck all tasks to trigger 0-task warning
      const deselectAllBtn = document.body.querySelector('[data-testid="run-tasks-deselect-all"]') as HTMLButtonElement
      deselectAllBtn.click()
      await nextTick()
      expect(document.body.querySelector('[data-testid="run-tasks-warning"]')).toBeTruthy()

      // Now skip runjob step
      const runjobRow = document.body.querySelector('[data-testid="run-step-row-runjob"]')!
      ;(runjobRow.querySelector('[role="checkbox"]') as HTMLElement).click()
      await nextTick()

      expect(document.body.querySelector('[data-testid="run-tasks-warning"]')).toBeFalsy()
      expect(document.body.querySelector('[data-testid="run-tasks-summary"]')!.textContent).toContain(
        'Bỏ qua tất cả tác vụ (bước Chạy Job bị bỏ qua)'
      )

      const row0Cb = document.body.querySelector('[data-testid="run-task-row-0"] [role="checkbox"]') as HTMLElement
      expect(row0Cb.getAttribute('aria-disabled')).toBe('true')
      expect(deselectAllBtn.disabled).toBe(true)

      const confirmBtn = document.body.querySelector('[data-testid="run-dialog-confirm"]') as HTMLButtonElement
      expect(confirmBtn.disabled).toBe(false)
      confirmBtn.click()
      await nextTick()

      expect(activeWrapper.emitted('confirm')).toEqual([[['runjob']]])
    })

    it('supports select-all / deselect-all and resets on reopen', async () => {
      activeWrapper = mount(RunDialog, {
        props: {
          modelValue: true,
          kind: 'job',
          targetName: 'db-migrator',
          tasks: sampleTasks
        },
        attachTo: document.body
      })
      await nextTick()

      const selectAllBtn = document.body.querySelector('[data-testid="run-tasks-select-all"]') as HTMLButtonElement
      const deselectAllBtn = document.body.querySelector('[data-testid="run-tasks-deselect-all"]') as HTMLButtonElement

      deselectAllBtn.click()
      await nextTick()
      expect(document.body.querySelector('[data-testid="run-tasks-summary"]')!.textContent).toContain('Chạy 0/3 tác vụ')
      expect((document.body.querySelector('[data-testid="run-dialog-confirm"]') as HTMLButtonElement).disabled).toBe(true)

      selectAllBtn.click()
      await nextTick()
      expect(document.body.querySelector('[data-testid="run-tasks-summary"]')!.textContent).toContain('Chạy 3/3 tác vụ')
      expect((document.body.querySelector('[data-testid="run-dialog-confirm"]') as HTMLButtonElement).disabled).toBe(false)

      // Uncheck task 1, then close and reopen dialog -> should reset to 3/3
      const row1Cb = document.body.querySelector('[data-testid="run-task-row-1"] [role="checkbox"]') as HTMLElement
      row1Cb.click()
      await nextTick()
      expect(document.body.querySelector('[data-testid="run-tasks-summary"]')!.textContent).toContain('Chạy 2/3 tác vụ')

      await activeWrapper.setProps({ modelValue: false })
      await activeWrapper.setProps({ modelValue: true })
      await nextTick()
      expect(document.body.querySelector('[data-testid="run-tasks-summary"]')!.textContent).toContain('Chạy 3/3 tác vụ')
    })
  })

  describe('API client & mock skipTasks', () => {
    let fetchMock: ReturnType<typeof vi.fn>

    beforeEach(() => {
      fetchMock = vi.fn().mockResolvedValue({
        ok: true,
        status: 201,
        headers: new Headers({ 'content-type': 'application/json' }),
        json: () => Promise.resolve({ id: 99, jobId: 1, kind: 'job', status: 'queued' }),
        text: () => Promise.resolve(JSON.stringify({ id: 99, jobId: 1, kind: 'job', status: 'queued' }))
      })
      vi.stubGlobal('fetch', fetchMock)
    })

    afterEach(() => {
      vi.unstubAllGlobals()
    })

    it('HttpShipitApi.triggerJobRun includes skipTasks in POST body when non-empty', async () => {
      const api = new HttpShipitApi('')
      await api.triggerJobRun(1, { skipTasks: [0, 2] })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [url, init] = fetchMock.mock.calls[0]
      expect(url).toBe('/api/jobs/1/runs')
      expect(JSON.parse(init.body)).toEqual({ skipTasks: [0, 2] })
    })

    it('HttpShipitApi.triggerJobRun omits skipTasks when empty', async () => {
      const api = new HttpShipitApi('')
      await api.triggerJobRun(1, { skipTasks: [] })

      expect(fetchMock).toHaveBeenCalledTimes(1)
      const [, init] = fetchMock.mock.calls[0]
      expect(init.body).toBeUndefined()
    })

    it('MockShipitApi.triggerJobRun marks skipped tasks as skipped and rejects skipping all tasks', async () => {
      const mock = new MockShipitApi()
      const jobs = await mock.getJobs()
      const job = jobs.find((j) => j.tasks && j.tasks.length >= 2) ?? jobs[0]
      expect(job).toBeTruthy()
      const skipPos = job.tasks[0].position ?? 0

      const run = await mock.triggerJobRun(job.id, { skipTasks: [skipPos] })
      const detail = await mock.getRun(run.id)
      const skippedTask = detail.tasks?.find((t) => t.position === skipPos)
      expect(skippedTask?.status).toBe('skipped')

      // Skipping all tasks when runjob is not skipped throws 400
      const allPositions = job.tasks.map((t, idx) => t.position ?? idx)
      await expect(mock.triggerJobRun(job.id + 999999, { skipTasks: allPositions })).rejects.toThrow()
    })

    it('useJobsStore.triggerJobRun forwards skipTasks and gitBranch even without skipSteps', async () => {
      setActivePinia(createPinia())
      const triggerJobRunSpy = vi.fn().mockResolvedValue({
        id: 103,
        jobId: 1,
        kind: 'job',
        status: 'queued'
      })
      const getJobsSpy = vi.fn().mockResolvedValue([])
      setApi({
        triggerJobRun: triggerJobRunSpy,
        getJobs: getJobsSpy
      } as any)

      try {
        const store = useJobsStore()
        await store.triggerJobRun(1, { skipTasks: [0, 1, 4, 5] })
        expect(triggerJobRunSpy).toHaveBeenCalledWith(1, { skipTasks: [0, 1, 4, 5] })

        triggerJobRunSpy.mockClear()
        await store.triggerJobRun(1, { gitBranch: 'release/v1' })
        expect(triggerJobRunSpy).toHaveBeenCalledWith(1, { gitBranch: 'release/v1' })
      } finally {
        setApi(null)
      }
    })
  })
})
