<script setup lang="ts">
import { computed } from 'vue'
import AppCheckbox from './AppCheckbox.vue'

export interface RunTaskOption {
  position: number
  label: string
}

const props = withDefaults(
  defineProps<{
    tasks: RunTaskOption[]
    modelValue: number[]
    runJobSkipped?: boolean
    disabled?: boolean
  }>(),
  {
    runJobSkipped: false,
    disabled: false
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: number[]): void
}>()

const sortedTasks = computed(() =>
  [...props.tasks].sort((a, b) => a.position - b.position)
)

const skippedSet = computed(() => new Set(props.modelValue))

const enabledCount = computed(() => {
  if (props.runJobSkipped) return 0
  return sortedTasks.value.filter((t) => !skippedSet.value.has(t.position)).length
})

const totalCount = computed(() => sortedTasks.value.length)

const controlsDisabled = computed(() => props.disabled || props.runJobSkipped)

const hasNoEnabledTasks = computed(() => !props.runJobSkipped && enabledCount.value === 0)

const summaryText = computed(() => {
  if (props.runJobSkipped) {
    return 'Bỏ qua tất cả tác vụ (bước Chạy Job bị bỏ qua)'
  }
  return `Chạy ${enabledCount.value}/${totalCount.value} tác vụ`
})

const summaryClass = computed(() => {
  if (hasNoEnabledTasks.value) {
    return 'border-red/40 bg-red/10 text-red'
  }
  if (props.runJobSkipped || enabledCount.value < totalCount.value) {
    return 'border-amber/40 bg-amber/10 text-amber'
  }
  return 'border-border bg-bg-surface text-fg-muted'
})

function isTaskChecked(position: number): boolean {
  if (props.runJobSkipped) return false
  return !skippedSet.value.has(position)
}

function onToggle(position: number, checked: boolean | Array<string | number>) {
  if (controlsDisabled.value) return
  const shouldRun = Boolean(checked)
  const next = new Set(props.modelValue)
  if (shouldRun) {
    next.delete(position)
  } else {
    next.add(position)
  }
  emit('update:modelValue', Array.from(next).sort((a, b) => a - b))
}

function selectAll() {
  if (controlsDisabled.value) return
  emit('update:modelValue', [])
}

function deselectAll() {
  if (controlsDisabled.value) return
  emit(
    'update:modelValue',
    sortedTasks.value.map((t) => t.position)
  )
}
</script>

<template>
  <div class="space-y-2" data-testid="run-tasks-selector">
    <div class="flex items-center justify-between gap-2">
      <span class="text-xs font-medium text-fg">Các tác vụ thực hiện</span>
      <div v-if="sortedTasks.length >= 2" class="flex items-center gap-2 text-[11px]">
        <button
          type="button"
          class="text-fg-muted hover:text-fg transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          :disabled="controlsDisabled || enabledCount === totalCount"
          data-testid="run-tasks-select-all"
          @click="selectAll"
        >
          Chọn tất cả
        </button>
        <span class="text-border" aria-hidden="true">/</span>
        <button
          type="button"
          class="text-fg-muted hover:text-fg transition-colors disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
          :disabled="controlsDisabled || enabledCount === 0"
          data-testid="run-tasks-deselect-all"
          @click="deselectAll"
        >
          Bỏ chọn tất cả
        </button>
      </div>
    </div>

    <div class="rounded-[2px] border border-border bg-bg-surface divide-y divide-border max-h-56 overflow-y-auto">
      <div
        v-for="(task, idx) in sortedTasks"
        :key="task.position"
        class="flex items-center justify-between gap-3 px-2.5 py-1.5"
        :data-testid="`run-task-row-${task.position}`"
      >
        <div class="flex items-center gap-2 min-w-0">
          <span class="text-[11px] font-mono text-fg-dim w-4 shrink-0">{{ idx + 1 }}.</span>
          <AppCheckbox
            :model-value="isTaskChecked(task.position)"
            :disabled="controlsDisabled"
            :label="task.label"
            :aria-label="`Chạy tác vụ ${task.label}`"
            @update:model-value="onToggle(task.position, $event)"
          />
        </div>
        <span
          v-if="!isTaskChecked(task.position)"
          class="text-[11px] font-mono text-amber shrink-0"
        >
          Bỏ qua
        </span>
        <span
          v-else
          class="text-[11px] font-mono text-fg-muted shrink-0"
        >
          Chạy
        </span>
      </div>
    </div>

    <p
      v-if="hasNoEnabledTasks"
      class="text-xs text-red"
      role="alert"
      data-testid="run-tasks-warning"
    >
      Cần chọn ít nhất 1 tác vụ để chạy
    </p>

    <div
      class="px-2.5 py-1.5 rounded-[2px] border text-xs font-mono"
      :class="summaryClass"
      data-testid="run-tasks-summary"
    >
      {{ summaryText }}
    </div>
  </div>
</template>
