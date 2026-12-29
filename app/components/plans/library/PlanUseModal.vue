<template>
  <UModal
    v-model:open="open"
    :title="plan?.name || t('overview_use_plan')"
    :description="t('overview_use_plan_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField :label="t('overview_start_date')">
          <UInput v-model="startDate" type="date" />
        </UFormField>

        <UFormField
          v-if="!isCoachingMode && athleteTargetOptions.length > 1"
          :label="t('overview_apply_to')"
        >
          <USelectMenu
            v-model="selectedTargetUserId"
            value-key="value"
            :items="athleteTargetOptions"
            :placeholder="t('overview_choose_target')"
          />
        </UFormField>

        <p v-if="selectedTargetUserId === 'self'" class="text-sm text-muted">
          {{ t('overview_activate_replaces') }}
        </p>
        <UCheckbox
          v-else
          v-model="replaceFutureWorkouts"
          :label="t('overview_replace')"
          :description="t('overview_replace_desc')"
        />
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              open = false
            }
          "
          >{{ t('overview_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="isApplyingPlan"
          @click="
            () => {
              void confirmUsePlan()
            }
          "
          >{{ t('overview_use_plan') }}</UButton
        >
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { athleteLabels } from '~/utils/athlete-labels'
  import { useTranslate } from '@tolgee/vue'

  /** Starts a plan of the library on a day, for the athlete or for somebody they coach. */
  const props = defineProps<{ plan: { id: string; name?: string | null } | null }>()

  const open = defineModel<boolean>('open', { default: false })

  const { t } = useTranslate('library')
  const { serverError } = useServerMessage()
  const { getUserLocalDate } = useFormat()
  const toast = useToast()
  const coachingStore = useCoachingStore()

  const { data: coachedAthletes } = useAsyncData<any[]>(
    'coached-athletes',
    () => ($fetch as any)('/api/coaching/athletes').catch(() => []),
    {
      server: false,
      default: () => [],
      immediate: !coachingStore.isCoachingMode
    }
  ) as any

  const isCoachingMode = computed(() => coachingStore.isCoachingMode)
  const isApplyingPlan = ref(false)
  const startDate = ref(getUserLocalDate().toISOString().split('T')[0])
  const selectedTargetUserId = ref<string>('self')
  const replaceFutureWorkouts = ref(false)

  watch(selectedTargetUserId, () => {
    replaceFutureWorkouts.value = false
  })

  const athleteTargetOptions = computed(() => {
    const base = [{ label: t.value('overview_my_calendar'), value: 'self' }]
    const roster = coachedAthletes.value || []
    const labels = athleteLabels(
      roster.map((entry: any) => entry.athlete),
      t.value('overview_athlete')
    )
    const athletes = roster.map((entry: any) => ({
      label: labels.get(entry.athleteId),
      value: entry.athleteId
    }))
    return [...base, ...athletes]
  })

  watch(open, (isOpen) => {
    if (!isOpen) return
    selectedTargetUserId.value = 'self'
    startDate.value = getUserLocalDate().toISOString().split('T')[0]
    replaceFutureWorkouts.value = false
  })

  // Trying again after a lost answer sends the same id, so the plan is not started twice.
  const startOnce = createRepeatable()

  async function confirmUsePlan() {
    const planId = props.plan?.id
    if (!planId) return

    isApplyingPlan.value = true
    try {
      if (selectedTargetUserId.value === 'self') {
        await startOnce(`${planId} ${startDate.value}`, (activationId) =>
          $fetch<any, string & {}>(`/api/plans/${planId}/activate`, {
            method: 'POST',
            body: { startDate: startDate.value, activationId }
          })
        )

        toast.add({
          title: t.value('overview_plan_activated'),
          description: t.value('overview_plan_activated_desc'),
          color: 'success'
        })
        open.value = false
        await navigateTo('/plan')
        return
      }

      const body = {
        startDate: startDate.value,
        athleteId: selectedTargetUserId.value,
        replaceFutureWorkouts: replaceFutureWorkouts.value
      }
      const response: any = await startOnce(
        [planId, ...Object.values(body)].join(' '),
        (activationId) =>
          $fetch<any, string & {}>(`/api/library/plans/${planId}/apply`, {
            method: 'POST',
            body: { ...body, activationId }
          })
      )

      toast.add({
        title: t.value('overview_plan_applied'),
        description: response.deletedCount
          ? t.value('overview_applied_added_removed', {
              added: response.createdCount,
              removed: response.deletedCount
            })
          : response.createdCount
            ? t.value('overview_applied_added', { added: response.createdCount })
            : undefined, // The plan has only notes
        color: 'success'
      })

      open.value = false
      await navigateTo(`/coaching/calendar?athlete=${body.athleteId}&date=${body.startDate}`)
    } catch (error: any) {
      toast.add({
        title: t.value('overview_apply_failed'),
        description: serverError(error) || t.value('overview_try_again'),
        color: 'error'
      })
    } finally {
      isApplyingPlan.value = false
    }
  }
</script>
