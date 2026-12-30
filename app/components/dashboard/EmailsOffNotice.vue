<template>
  <UAlert
    v-if="isVisible"
    color="info"
    variant="subtle"
    icon="i-ph-envelope-simple-bold"
    :title="t('emails_off_notice_title')"
    :description="t('emails_off_notice_desc')"
    :ui="{ actions: 'flex-wrap' }"
    data-testid="emails-off-notice"
  >
    <template #actions>
      <UButton
        size="sm"
        :loading="saving === 'on'"
        :disabled="saving !== null"
        @click="answer('on')"
      >
        {{ t('emails_off_notice_switch_on') }}
      </UButton>
      <UButton
        size="sm"
        color="neutral"
        variant="outline"
        :loading="saving === 'off'"
        :disabled="saving !== null"
        @click="answer('off')"
      >
        {{ t('emails_off_notice_keep_off') }}
      </UButton>
    </template>
  </UAlert>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('dashboard')
  const toast = useToast()

  const isVisible = ref(false)
  /** Whether the daily email is known to be wanted. If not, it stays off. */
  const dailyChosen = ref(false)
  const saving = ref<'on' | 'off' | null>(null)

  async function answer(choice: 'on' | 'off') {
    if (saving.value) return
    saving.value = choice
    try {
      await ($fetch as any)('/api/profile/email-preferences', {
        method: 'PUT',
        body: {
          globalUnsubscribe: choice === 'off',
          ...(choice === 'on' && !dailyChosen.value ? { dailyCoach: false } : {})
        }
      })
      isVisible.value = false
      if (choice === 'on') {
        toast.add({
          title: t.value('emails_off_notice_on_title'),
          description: t.value('emails_off_notice_on_desc'),
          color: 'success',
          actions: [
            {
              label: t.value('emails_off_notice_settings'),
              to: '/profile/settings?tab=communication',
              color: 'neutral',
              variant: 'outline'
            }
          ]
        })
      }
    } catch {
      toast.add({ title: t.value('emails_off_notice_failed'), color: 'error' })
    } finally {
      saving.value = null
    }
  }

  onMounted(async () => {
    try {
      const notice = await ($fetch as any)('/api/profile/email-notice')
      dailyChosen.value = notice.dailyChosen === true
      isVisible.value = notice.show === true
    } catch (error) {
      // The notice can wait for the next visit.
      console.error('Failed to check the email notice', error)
    }
  })
</script>
