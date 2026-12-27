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
  import { useTranslate } from '@tolgee/vue'
  import { safeRandomUUID } from '~/utils/uuid'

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

  const athleteTargetOptions = computed(() => {
    const base = [{ label: t.value('overview_my_calendar'), value: 'self' }]
    const athletes = (coachedAthletes.value || []).map((entry: any) => ({
      label: entry.athlete?.name || entry.athlete?.email || t.value('overview_athlete'),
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
  let activation: { id: string; choice: string } | null = null
  function activationIdFor(choice: string) {
    if (activation?.choice !== choice) activation = { id: safeRandomUUID(), choice }
    return activation.id
  }

  async function confirmUsePlan() {
    if (!props.plan?.id) return

    isApplyingPlan.value = true
    try {
      if (selectedTargetUserId.value === 'self') {
        await $fetch<any, string & {}>(`/api/plans/${props.plan.id}/activate`, {
          method: 'POST',
          body: {
            startDate: startDate.value,
            activationId: activationIdFor(`${props.plan.id} ${startDate.value}`)
          }
        })
        activation = null

        toast.add({
          title: t.value('overview_plan_activated'),
          description: t.value('overview_plan_activated_desc'),
          color: 'success'
        })
        open.value = false
        await navigateTo('/plan')
        return
      }

      const response: any = await $fetch<any, string & {}>(
        `/api/library/plans/${props.plan.id}/apply`,
        {
          method: 'POST',
          body: {
            startDate: startDate.value,
            athleteId: selectedTargetUserId.value,
            replaceFutureWorkouts: replaceFutureWorkouts.value,
            activationId: activationIdFor(
              [
                props.plan.id,
                startDate.value,
                selectedTargetUserId.value,
                replaceFutureWorkouts.value
              ].join(' ')
            )
          }
        }
      )
      activation = null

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
      await navigateTo(`/coaching/calendar?athlete=${selectedTargetUserId.value}`)
    } catch (error: any) {
      // The plan with this id has ended or is not the athlete's, so the next try needs another one.
      if (error?.statusCode === 409) activation = null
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
