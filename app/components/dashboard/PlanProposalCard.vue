<template>
  <div aria-live="polite">
    <UCard v-if="proposal" :ui="{ root: 'rounded-xl', body: 'p-4 sm:px-5 sm:py-4' }">
      <div class="space-y-4">
        <div>
          <h3 class="text-base font-semibold text-highlighted">
            {{ isAccepted ? t('proposal_accepted_title') : t(`proposal_title_${kind}`) }}
          </h3>
          <p v-if="!isAccepted" class="mt-1 text-sm text-muted">
            {{ t(`proposal_reason_${kind}`) }}
          </p>
        </div>

        <ul class="divide-y divide-default">
          <li
            v-for="change in proposal.changes"
            :key="change.workoutId"
            class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2 text-sm first:pt-0 last:pb-0"
          >
            <NuxtLink
              :to="`/workouts/planned/${change.workoutId}`"
              class="font-medium text-highlighted hover:underline"
            >
              {{ change.title }}
            </NuxtLink>
            <span class="text-muted">{{ describe(change) }}</span>
          </li>
        </ul>

        <div class="flex flex-wrap gap-2">
          <UButton
            v-if="isAccepted"
            color="neutral"
            variant="outline"
            :loading="sending === 'undo'"
            @click="
              () => {
                void answer('undo')
              }
            "
          >
            {{ t('proposal_undo') }}
          </UButton>
          <template v-else>
            <UButton
              :loading="sending === 'accept'"
              :disabled="Boolean(sending)"
              @click="
                () => {
                  void answer('accept')
                }
              "
            >
              {{ t('proposal_accept') }}
            </UButton>
            <UButton
              color="neutral"
              variant="ghost"
              :loading="sending === 'dismiss'"
              :disabled="Boolean(sending)"
              @click="
                () => {
                  void answer('dismiss')
                }
              "
            >
              {{ t('proposal_dismiss') }}
            </UButton>
          </template>
        </div>
      </div>
    </UCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { PlanChange } from '~~/server/utils/plan-proposal-rules'

  type Answer = 'accept' | 'dismiss' | 'undo'
  type Proposal = {
    id: string
    kind: 'MISSED' | 'UNWELL' | 'LOW_WEEK'
    status: 'OPEN' | 'ACCEPTED'
    changes: PlanChange[]
  }

  const emit = defineEmits<{ changed: [] }>()

  const { t } = useTranslate('dashboard')
  const { formatDateUTC, formatDuration } = useFormat()
  const { errorText } = useServerMessage()
  const toast = useToast()

  const proposal = ref<Proposal | null>(null)
  const sending = ref<Answer | null>(null)
  const kind = computed(() => proposal.value?.kind.toLowerCase())
  const isAccepted = computed(() => proposal.value?.status === 'ACCEPTED')

  const dayLabel = (day: string) => formatDateUTC(day, 'EEE, MMM d')

  function describe(change: PlanChange) {
    const date = dayLabel(change.date)
    if (change.action === 'MOVE') {
      return t.value('proposal_change_move', { from: date, to: dayLabel(change.to) })
    }
    if (change.action === 'SKIP') return t.value('proposal_change_skip', { date })
    return t.value('proposal_change_shorten', {
      date,
      from: formatDuration(change.fromSec),
      to: formatDuration(change.toSec)
    })
  }

  async function load() {
    try {
      const response = await $fetch<{ proposal: Proposal | null }>('/api/plan-proposals/current')
      proposal.value = response.proposal
    } catch (error) {
      // An extra on the page: without it Today still answers what to do.
      console.error('Failed to load the plan suggestion:', error)
    }
  }

  async function answer(choice: Answer) {
    if (!proposal.value || sending.value) return
    sending.value = choice
    try {
      const response = await $fetch<{ proposal: Proposal | null }>(
        `/api/plan-proposals/${proposal.value.id}`,
        { method: 'POST', body: { answer: choice } }
      )
      proposal.value = response.proposal
      if (choice !== 'dismiss') emit('changed')
    } catch (error) {
      toast.add({
        title: t.value('proposal_failed'),
        description: errorText(error),
        color: 'error'
      })
      await load()
    } finally {
      sending.value = null
    }
  }

  onMounted(load)
</script>
