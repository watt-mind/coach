<template>
  <UCard
    v-if="!embedded"
    :ui="{
      root: 'rounded-xl  h-full',
      body: 'p-4 sm:p-5'
    }"
    class="flex flex-col"
  >
    <template #header>
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-center gap-2">
          <UIcon name="i-ph-drop-bold" class="size-5 shrink-0 text-muted" />
          <div>
            <h3 class="text-base font-semibold text-highlighted">
              {{ title }}
            </h3>
            <p class="text-sm font-semibold text-highlighted">
              {{ statusLabel }}
            </p>
          </div>
        </div>

        <UButton
          v-if="showJournalButton"
          :to="`/nutrition/${date}`"
          variant="ghost"
          color="neutral"
          size="xs"
          icon="i-ph-arrow-right-bold"
          trailing
          :title="t('nutrition_fueling_open_journal')"
        />
      </div>
    </template>

    <div v-if="loading" class="space-y-4">
      <USkeleton class="h-8 w-28" />
      <USkeleton class="h-3 w-full rounded-full" />
      <div class="grid grid-cols-3 gap-2">
        <USkeleton v-for="chip in 3" :key="chip" class="h-9 w-full rounded-xl" />
      </div>
    </div>

    <div v-else class="flex h-full flex-col gap-4">
      <div class="">
        <div class="flex items-end justify-between gap-4">
          <div>
            <div class="text-2xl font-semibold tabular-nums text-highlighted">
              {{ actualLiters }}
            </div>
            <div class="text-xs font-medium text-muted">
              {{ t('hydration_card_of_target', { target: targetLiters }) }}
            </div>
          </div>
          <span class="text-sm font-medium tabular-nums text-muted">{{ progressPercent }}%</span>
        </div>

        <div class="mt-3 h-1.5 overflow-hidden rounded-full bg-default">
          <div
            class="h-full rounded-full bg-info transition-all duration-300"
            :style="{ width: `${Math.min(progressPercent, 100)}%` }"
          />
        </div>

        <p class="mt-3 text-xs font-medium leading-relaxed text-toned">
          {{ statusMessage }}
        </p>
      </div>

      <div class="space-y-2">
        <div class="text-xs font-medium text-muted">
          {{ t('hydration_card_quick_add') }}
        </div>
        <div class="grid grid-cols-3 gap-2">
          <UButton
            v-for="chip in quickAddOptions"
            :key="chip"
            :disabled="submitting"
            :loading="submitting && pendingVolume === chip"
            color="neutral"
            variant="outline"
            size="sm"
            class="justify-center"
            @click="
              () => {
                void quickAdd(chip)
              }
            "
          >
            +{{ chip }} ml
          </UButton>
        </div>
      </div>
    </div>
  </UCard>

  <div v-else class="space-y-3">
    <div v-if="showHeader" class="flex items-center justify-between gap-3">
      <div class="flex items-center gap-2">
        <UIcon name="i-ph-drop-bold" class="size-5 shrink-0 text-muted" />
        <div>
          <h3 class="text-base font-semibold text-highlighted">
            {{ title }}
          </h3>
          <p class="text-sm font-semibold text-highlighted">
            {{ statusLabel }}
          </p>
        </div>
      </div>

      <UButton
        v-if="showJournalButton"
        :to="`/nutrition/${date}`"
        variant="ghost"
        color="neutral"
        size="xs"
        icon="i-ph-arrow-right-bold"
        trailing
        :title="t('nutrition_fueling_open_journal')"
      />
    </div>

    <div v-if="loading" class="space-y-3">
      <USkeleton class="h-7 w-24" />
      <USkeleton class="h-3 w-full rounded-full" />
      <div class="grid grid-cols-3 gap-2">
        <USkeleton v-for="chip in 3" :key="chip" class="h-8 w-full rounded-xl" />
      </div>
    </div>

    <div v-else :class="embeddedPlain ? 'space-y-4' : 'space-y-4'">
      <template v-if="!addOnly">
        <div class="flex items-end justify-between gap-4">
          <div>
            <div class="text-xl font-semibold tabular-nums text-highlighted">
              {{ actualLiters }}
            </div>
            <div class="text-xs font-medium text-muted">
              {{ t('hydration_card_of_target', { target: targetLiters }) }}
            </div>
          </div>
          <span class="text-sm font-medium tabular-nums text-muted">{{ progressPercent }}%</span>
        </div>

        <div
          class="mt-3 h-1.5 overflow-hidden rounded-full"
          :class="embeddedPlain ? 'bg-elevated' : 'bg-default'"
        >
          <div
            class="h-full rounded-full bg-info transition-all duration-300"
            :style="{ width: `${Math.min(progressPercent, 100)}%` }"
          />
        </div>

        <p class="mt-3 text-xs font-medium leading-relaxed text-toned">
          {{ statusMessage }}
        </p>
      </template>

      <div class="space-y-2" :class="{ 'mt-4': !addOnly }">
        <div class="text-xs font-medium text-muted">
          {{ addOnly ? title : t('hydration_card_quick_add') }}
        </div>
        <div class="grid grid-cols-3 gap-2">
          <UButton
            v-for="chip in quickAddOptions"
            :key="chip"
            :disabled="submitting"
            :loading="submitting && pendingVolume === chip"
            color="neutral"
            variant="outline"
            size="sm"
            class="justify-center"
            @click="
              () => {
                void quickAdd(chip)
              }
            "
          >
            +{{ chip }} ml
          </UButton>
        </div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { errorText } = useServerMessage()

  const { t } = useTranslate('dashboard')
  const props = defineProps<{
    nutrition?: any | null
    settings?: any | null
    date: string
    loading?: boolean
    embedded?: boolean
    showHeader?: boolean
    showJournalButton?: boolean
    title?: string
    embeddedPlain?: boolean
    /** Only the buttons, where the amount is shown next to them already. */
    addOnly?: boolean
  }>()

  const emit = defineEmits<{
    refresh: []
  }>()

  let toast: ReturnType<typeof useToast> | null = null
  try {
    toast = useToast()
  } catch {
    toast = null
  }
  const fetchedSettings = ref<any | null>(null)
  const optimisticWaterMl = ref<number | null>(null)
  const submitting = ref(false)
  const pendingVolume = ref<number | null>(null)
  // Adding the same drink again after a lost answer must not count it twice
  const unconfirmed = new Map<string, { id: string; date: string; volumeMl: number }>()

  function normalizeQuickAddVolumes(values: unknown) {
    const fallback = [250, 500, 750]
    if (!Array.isArray(values)) return fallback

    const normalized = values
      .map((value) => Math.round(Number(value)))
      .filter((value) => Number.isFinite(value) && value >= 50 && value <= 2000)
      .slice(0, 3)
      .sort((a, b) => a - b)

    while (normalized.length < 3) {
      normalized.push(fallback[normalized.length] ?? fallback[fallback.length - 1] ?? 250)
    }

    return normalized
  }

  // A tab left open past midnight still holds the date of the day before
  const { currentDay } = useLocalDay()
  let dayOfDate = currentDay()
  watch(
    () => props.date,
    () => (dayOfDate = currentDay())
  )

  const effectiveSettings = computed(() => props.settings ?? fetchedSettings.value)
  const quickAddOptions = computed(() =>
    normalizeQuickAddVolumes(effectiveSettings.value?.quickAddVolumes)
  )

  onMounted(async () => {
    if (props.settings) return

    try {
      const response = await ($fetch as any)('/api/profile/nutrition')
      fetchedSettings.value = response?.settings || null
    } catch {
      fetchedSettings.value = null
    }
  })

  let submission = 0
  watch(
    () => props.date,
    () => {
      submission++
      submitting.value = false
      pendingVolume.value = null
      optimisticWaterMl.value = null
    }
  )
  watch(
    () => props.nutrition?.waterMl,
    () => (optimisticWaterMl.value = null)
  )
  // A drink that the loaded record holds was saved, so the next one is a new drink. A changed
  // total does not tell: it can come from the refresh after an earlier drink.
  watch(
    () =>
      ['breakfast', 'lunch', 'dinner', 'snacks']
        .flatMap((meal) => props.nutrition?.[meal] ?? [])
        .map((item: any) => item?.id)
        .join(),
    (ids) => {
      const saved = new Set(ids.split(','))
      for (const [key, drink] of unconfirmed) {
        if (saved.has(drink.id)) unconfirmed.delete(key)
      }
    }
  )

  const effectiveWaterMl = computed(() => optimisticWaterMl.value ?? props.nutrition?.waterMl ?? 0)
  const targetWaterMl = computed(() => props.nutrition?.fuelingPlan?.dailyTotals?.fluid || 2000)
  const progressPercent = computed(() => {
    if (targetWaterMl.value <= 0) return 0
    const percent = Math.round((effectiveWaterMl.value / targetWaterMl.value) * 100)
    // 100% only once the target is met, not when rounding reaches it
    return effectiveWaterMl.value < targetWaterMl.value ? Math.min(99, percent) : percent
  })
  const actualLiters = computed(() => `${formatNumber(effectiveWaterMl.value / 1000, 1)} L`)
  const targetLiters = computed(() => `${formatNumber(targetWaterMl.value / 1000, 1)} L`)
  const statusLabel = computed(() => {
    if (progressPercent.value >= 100) return t.value('hydration_card_target_reached')
    if (progressPercent.value >= 70) return t.value('hydration_card_nearly_there')
    if (progressPercent.value >= 35) return t.value('hydration_card_keep_sipping')
    return t.value('hydration_card_below_target')
  })
  const statusMessage = computed(() => {
    if (progressPercent.value >= 100) {
      return t.value('hydration_card_on_track')
    }

    const remainingMl = Math.max(0, targetWaterMl.value - effectiveWaterMl.value)
    return t.value('hydration_card_remaining', { ml: formatNumber(remainingMl) })
  })
  const progressBadgeColor = computed(() => {
    if (progressPercent.value >= 100) return 'success'
    if (progressPercent.value >= 70) return 'primary'
    if (progressPercent.value >= 35) return 'warning'
    return 'error'
  })
  const embedded = computed(() => props.embedded === true)
  const embeddedPlain = computed(() => props.embeddedPlain === true)
  const showHeader = computed(() => props.showHeader !== false)
  const showJournalButton = computed(() => props.showJournalButton !== false)
  const title = computed(() => props.title || t.value('nutrition_fueling_hydration'))

  async function quickAdd(volumeMl: number) {
    if (submitting.value) return

    const request = ++submission
    const previousWaterMl = effectiveWaterMl.value
    optimisticWaterMl.value = previousWaterMl + volumeMl
    submitting.value = true
    pendingVolume.value = volumeMl
    const date = currentDay() === dayOfDate ? props.date : currentDay()
    const key = `${date}:${volumeMl}`
    const drink = unconfirmed.get(key) ?? { id: safeRandomUUID(), date, volumeMl }
    unconfirmed.set(key, drink)

    try {
      const response = await ($fetch as any)('/api/nutrition/hydration-quick-add', {
        method: 'POST',
        body: drink
      })
      unconfirmed.delete(key)
      if (request !== submission) return
      if (typeof response?.totalWaterMl === 'number') {
        optimisticWaterMl.value = response.totalWaterMl
      }

      toast?.add({
        title: t.value('hydration_card_logged'),
        description: t.value('hydration_card_added', { ml: volumeMl }),
        color: 'success'
      })
      emit('refresh')
    } catch (error: any) {
      if (request === submission) optimisticWaterMl.value = previousWaterMl
      toast?.add({
        title: t.value('hydration_card_failed'),
        description: errorText(error) || t.value('recovery_context_try_again'),
        color: 'error'
      })
    } finally {
      if (request === submission) {
        submitting.value = false
        pendingVolume.value = null
      }
    }
  }
</script>
