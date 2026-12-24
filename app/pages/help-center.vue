<script setup lang="ts">
  import { useClipboard } from '@vueuse/core'
  import { useTranslate } from '@tolgee/vue'
  import IssueFormModal from '~/components/issues/IssueFormModal.vue'

  const { t } = useTranslate('common')

  const trCommon = (key: string, fallback: string) => {
    if (typeof t.value !== 'function') return fallback
    const translated = t.value(key)
    return translated === key ? fallback : translated
  }

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => trCommon('help_meta_title', 'Help Center'),
    meta: [
      {
        name: 'description',
        content: () =>
          trCommon(
            'help_meta_description',
            'Get support, report bugs, and track your active issues.'
          )
      }
    ]
  })

  const userStore = useUserStore()
  const { copy } = useClipboard()
  const toast = useToast()

  const showReportModal = ref(false)

  const copyUserId = () => {
    if (!userStore.user?.id) return
    copy(userStore.user.id)
    toast.add({
      title: t.value('help_toast_id_copied_title'),
      description: t.value('help_toast_id_copied_desc'),
      color: 'success',
      icon: 'i-ph-check-circle-bold'
    })
  }

  const aiTicketDraftMessage = computed(() =>
    trCommon(
      'help_chat_ai_ticket_prompt',
      'Help me create a support ticket. I will describe the bug and you can draft it first.'
    )
  )

  function openChatWithMessage(message: string) {
    navigateTo(`/chat?initialMessage=${encodeURIComponent(message)}`)
  }

  const helpLinks = computed(() => [
    {
      title: t.value('help_resource_docs_title'),
      description: t.value('help_resource_docs_desc'),
      icon: 'i-ph-book-open-bold',
      to: '/documentation',
      external: false
    },
    {
      title: t.value('help_resource_discord_title'),
      description: t.value('help_resource_discord_desc'),
      icon: 'i-simple-icons-discord',
      to: 'https://discord.gg/dPYkzg49T9',
      external: true
    },
    {
      title: t.value('help_resource_github_title'),
      description: t.value('help_resource_github_desc'),
      icon: 'i-simple-icons-github',
      to: 'https://github.com/watt-mind/coach/issues',
      external: true
    }
  ])
</script>

<template>
  <UDashboardPanel id="help-center">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('help_header')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <ClientOnly>
            <DashboardTriggerMonitorButton />
            <NotificationDropdown />
          </ClientOnly>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto w-full max-w-3xl space-y-8">
        <h1 class="px-1 text-2xl font-semibold tracking-tight text-highlighted sm:px-0">
          {{ t('help_header') }}
        </h1>

        <UCard :ui="{ body: 'p-0 sm:p-0' }" class="overflow-hidden">
          <ul class="divide-y divide-default">
            <li>
              <UiListRow
                icon="i-ph-sparkle-bold"
                :title="t('help_action_ai_ticket')"
                :description="t('help_action_ai_ticket_desc')"
                @click="
                  () => {
                    openChatWithMessage(aiTicketDraftMessage)
                  }
                "
              />
            </li>
            <li>
              <UiListRow
                icon="i-ph-bug-bold"
                :title="t('help_action_report_bug')"
                :description="t('help_action_report_bug_desc')"
                @click="
                  () => {
                    showReportModal = true
                  }
                "
              />
            </li>
            <li>
              <UiListRow
                icon="i-ph-ticket-bold"
                :title="t('help_action_my_issues')"
                :description="t('help_action_my_issues_desc')"
                to="/issues"
              />
            </li>
          </ul>
        </UCard>

        <section class="space-y-3">
          <h2 class="px-1 text-lg font-semibold text-highlighted sm:px-0">
            {{ t('help_resources_header') }}
          </h2>
          <UCard :ui="{ body: 'p-0 sm:p-0' }" class="overflow-hidden">
            <ul class="divide-y divide-default">
              <li v-for="link in helpLinks" :key="link.to">
                <UiListRow v-bind="link" />
              </li>
            </ul>
          </UCard>
        </section>

        <section class="space-y-3">
          <h2 class="px-1 text-lg font-semibold text-highlighted sm:px-0">
            {{ t('help_diagnostics_header') }}
          </h2>
          <UCard :ui="{ body: 'p-0 sm:p-0' }" class="overflow-hidden">
            <UiListRow
              icon="i-ph-identification-card-bold"
              :title="t('help_diagnostics_id_title')"
              :description="t('help_diagnostics_id_hint')"
              trailing-icon="i-ph-copy-bold"
              @click="
                () => {
                  copyUserId()
                }
              "
            >
              <span class="mt-1 block break-all font-mono text-xs text-toned">
                {{ userStore.user?.id || trCommon('help_loading', 'Loading...') }}
              </span>
            </UiListRow>
          </UCard>
        </section>
      </div>

      <IssueFormModal v-model:open="showReportModal" />
    </template>
  </UDashboardPanel>
</template>
