<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { GitBranch, Play } from 'lucide-vue-next'
import type { StepName } from '../api/types'
import type { RunTargetKind } from '../utils/runSteps'
import AppDialog from './AppDialog.vue'
import AppButton from './AppButton.vue'
import AppField from './AppField.vue'
import AppInput from './AppInput.vue'
import RunStepsSelector from './RunStepsSelector.vue'
import RunTasksSelector, { type RunTaskOption } from './RunTasksSelector.vue'

const props = withDefaults(
  defineProps<{
    modelValue: boolean
    kind: RunTargetKind
    targetName: string
    defaultBranch?: string
    tasks?: RunTaskOption[]
    loading?: boolean
    error?: string | null
  }>(),
  {
    defaultBranch: '',
    tasks: () => [],
    loading: false,
    error: null
  }
)

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'confirm', skipSteps: StepName[], gitBranch?: string, skipTasks?: number[]): void
}>()

const skipSteps = ref<StepName[]>([])
const skipTasks = ref<number[]>([])
const gitBranch = ref('')
const runButtonRef = ref<InstanceType<typeof AppButton> | null>(null)

const isRunJobSkipped = computed(
  () => props.kind === 'job' && skipSteps.value.includes('runjob')
)
const showTasksSelector = computed(
  () => props.kind === 'job' && props.tasks.length > 0
)
const hasNoEnabledTasks = computed(
  () =>
    showTasksSelector.value &&
    !isRunJobSkipped.value &&
    props.tasks.every((t) => skipTasks.value.includes(t.position))
)
const isConfirmDisabled = computed(() => props.loading || hasNoEnabledTasks.value)

const dialogTitle = computed(() =>
  props.kind === 'job' ? `Chạy Job: ${props.targetName}` : `Chạy Pipeline: ${props.targetName}`
)

const branchHelp = computed(() =>
  props.defaultBranch
    ? `Mặc định: ${props.defaultBranch}. Có thể nhập tên nhánh hoặc git tag.`
    : 'Có thể nhập tên nhánh hoặc git tag.'
)

watch(
  () => props.modelValue,
  async (open) => {
    if (open) {
      skipSteps.value = []
      skipTasks.value = []
      gitBranch.value = props.defaultBranch ?? ''
      await nextTick()
      const el = runButtonRef.value?.$el as HTMLElement | undefined
      el?.focus?.()
    }
  }
)

function close() {
  if (props.loading) return
  emit('update:modelValue', false)
}

function handleConfirm() {
  if (isConfirmDisabled.value) return
  const branch = gitBranch.value.trim()
  const sortedSkipTasks =
    showTasksSelector.value && !isRunJobSkipped.value
      ? [...skipTasks.value].sort((a, b) => a - b)
      : []
  if (sortedSkipTasks.length > 0) {
    emit('confirm', [...skipSteps.value], branch || undefined, sortedSkipTasks)
  } else if (branch) {
    emit('confirm', [...skipSteps.value], branch)
  } else {
    emit('confirm', [...skipSteps.value])
  }
}
</script>

<template>
  <AppDialog
    :model-value="modelValue"
    :title="dialogTitle"
    size="sm"
    :close-on-overlay="!loading"
    :close-on-esc="!loading"
    @update:model-value="emit('update:modelValue', $event)"
  >
    <div class="space-y-3" @keydown.enter.prevent="handleConfirm">
      <div
        v-if="error"
        class="p-2.5 rounded-[2px] border border-red/40 bg-red/10 text-xs text-red"
        role="alert"
      >
        {{ error }}
      </div>

      <AppField
        label="Nhánh / Tag Git"
        :help="branchHelp"
      >
        <template #default="{ id, ariaDescribedby }">
          <AppInput
            :id="id"
            v-model="gitBranch"
            :aria-describedby="ariaDescribedby"
            :disabled="loading"
            :placeholder="defaultBranch || 'main'"
            data-testid="run-dialog-branch"
          >
            <template #prefix>
              <GitBranch class="w-3.5 h-3.5 text-fg-dim" aria-hidden="true" />
            </template>
          </AppInput>
        </template>
      </AppField>

      <RunStepsSelector
        v-model="skipSteps"
        :kind="kind"
        :disabled="loading"
      />

      <RunTasksSelector
        v-if="showTasksSelector"
        v-model="skipTasks"
        :tasks="tasks"
        :run-job-skipped="isRunJobSkipped"
        :disabled="loading"
      />
    </div>

    <template #footer>
      <AppButton
        variant="ghost"
        size="sm"
        :disabled="loading"
        @click="close"
      >
        Huỷ
      </AppButton>
      <AppButton
        ref="runButtonRef"
        variant="primary"
        size="sm"
        :loading="loading"
        :disabled="isConfirmDisabled"
        :icon="Play"
        data-testid="run-dialog-confirm"
        @click="handleConfirm"
      >
        Chạy
      </AppButton>
    </template>
  </AppDialog>
</template>
