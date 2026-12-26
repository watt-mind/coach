<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  interface KeyNumber {
    label: string
    value: string | number
    unit?: string
  }

  const props = defineProps<{
    /** Most important first; the first six are always visible. */
    numbers: KeyNumber[]
    personalBests: { type: string; label: string; text: string }[]
  }>()

  const { t } = useTranslate('workout')

  const ALWAYS_VISIBLE = 6
  const showAll = ref(false)
  const visible = computed(() =>
    showAll.value ? props.numbers : props.numbers.slice(0, ALWAYS_VISIBLE)
  )
</script>

<template>
  <section
    v-if="numbers.length || personalBests.length"
    class="rounded-xl border border-default bg-default p-4 sm:p-5"
  >
    <dl v-if="numbers.length" class="grid grid-cols-3 gap-x-3 gap-y-4 lg:grid-cols-6">
      <div v-for="number in visible" :key="number.label" class="min-w-0">
        <dt class="wrap-break-word hyphens-auto text-sm text-muted">{{ number.label }}</dt>
        <dd
          class="whitespace-nowrap text-xl font-semibold tabular-nums text-highlighted sm:text-2xl"
        >
          {{ number.value
          }}<span v-if="number.unit" class="ml-1 text-sm font-normal text-muted">{{
            number.unit
          }}</span>
        </dd>
      </div>
    </dl>
    <UButton
      v-if="numbers.length > ALWAYS_VISIBLE"
      color="neutral"
      variant="ghost"
      size="sm"
      class="mt-2 -ml-2"
      :trailing-icon="showAll ? 'i-ph-caret-up-bold' : 'i-ph-caret-down-bold'"
      :aria-expanded="showAll"
      @click="showAll = !showAll"
    >
      {{ showAll ? t('detail_fewer_metrics') : t('detail_more_metrics') }}
    </UButton>
    <p
      v-if="personalBests.length"
      class="flex items-start gap-2 text-sm text-muted"
      :class="{ 'mt-3 border-t border-default pt-3': numbers.length }"
    >
      <UIcon name="i-ph-trophy-bold" class="mt-0.5 size-4 shrink-0 text-warning" />
      <span>
        {{ t('detail_personal_bests') }}
        <template v-for="(best, index) in personalBests" :key="best.type">
          <span v-if="index" aria-hidden="true"> · </span
          ><span class="whitespace-nowrap"
            >{{ best.label }}
            <span class="font-medium tabular-nums text-highlighted">{{ best.text }}</span></span
          >
        </template>
      </span>
    </p>
  </section>
</template>
