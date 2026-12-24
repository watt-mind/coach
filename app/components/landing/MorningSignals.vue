<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { isOutOfRange, MORNING_VALUES, type Morning } from '~/utils/landing-example'

  /** Sleep, HRV and legs of an example morning in one line. */
  const props = defineProps<{ morning: Morning }>()
  const { t } = useTranslate('landing')
  const sleepTime = useSleepTime()

  const signals = computed(() => {
    const [sleep, hrv] = MORNING_VALUES[props.morning]
    return [
      {
        label: t.value('signal_sleep'),
        value: sleepTime(sleep),
        bad: isOutOfRange(props.morning, 0)
      },
      { label: t.value('signal_hrv'), value: `${hrv} ms`, bad: isOutOfRange(props.morning, 1) },
      {
        label: t.value('signal_legs'),
        value: t.value(`legs_${props.morning}`),
        bad: props.morning === 'heavy'
      }
    ]
  })
</script>

<template>
  <dl class="flex flex-wrap gap-x-7 gap-y-1.5 text-[15.5px]">
    <div v-for="signal in signals" :key="signal.label" class="flex gap-2">
      <dt class="text-muted">{{ signal.label }}</dt>
      <dd
        class="font-semibold whitespace-nowrap tabular-nums"
        :class="signal.bad ? 'text-(--signal-bad)' : 'text-highlighted'"
      >
        {{ signal.value }}
      </dd>
    </div>
  </dl>
</template>
