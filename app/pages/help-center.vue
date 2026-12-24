<script setup lang="ts">
  import { useClipboard } from '@vueuse/core'
  import { useTranslate } from '@tolgee/vue'
  import IssueFormModal from '~/components/issues/IssueFormModal.vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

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
      icon: 'i-heroicons-check-circle'
    })
  }

  const aiTicketDraftMessage = computed(() =>
    trCommon(
      'help_chat_ai_ticket_prompt',
      'Help me create a support ticket. I will describe the bug and you can draft it first.'
    )
  )
  const ticketCommandsMessage = computed(() =>
    trCommon(
      'help_chat_ticket_commands_prompt',
      'Show me ticket commands. Explain how to create or update support tickets in plain, non-technical language for regular users.'
    )
  )

  function openChatWithMessage(message: string) {
    navigateTo(`/chat?initialMessage=${encodeURIComponent(message)}`)
  }

  const helpLinks = computed(() => [
    {
      title: t.value('help_resource_docs_title'),
      description: t.value('help_resource_docs_desc'),
      icon: 'i-heroicons-book-open',
      to: '/documentation',
      disabled: false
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
      to: 'https://github.com/newpush/coach/issues',
      external: true
    }
  ])
</script>

<template>
  <UDashboardPanel id="help-center">
    <template #header>
      <UDashboardNavbar :title="t('help_header')">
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
      <div class="p-0 sm:p-6 space-y-8 max-w-5xl mx-auto pb-24">
        <!-- Branding Header -->
        <div class="px-4 sm:px-0">
          <h1 class="text-2xl font-bold tracking-tight text-highlighted">
            {{ t('help_header') }}
          </h1>
          <p class="mt-1 text-sm text-muted">
            {{ t('help_description') }}
          </p>
        </div>

        <!-- Primary Actions -->
        <div class="grid grid-cols-1 md:grid-cols-3 gap-0 md:gap-6">
          <UCard
            :ui="{ ...mobileListCardUi, body: 'p-0' }"
            class="hover:ring-2 hover:ring-primary-500/50 transition-all group"
          >
            <button
              type="button"
              class="w-full text-left p-4 sm:p-6 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              @click="
                () => {
                  showReportModal = true
                }
              "
            >
              <div class="flex items-center gap-4">
                <div
                  class="p-3 bg-primary-50 dark:bg-primary-950/20 rounded-xl group-hover:bg-primary-100 dark:group-hover:bg-primary-900/40 transition-colors"
                >
                  <UIcon name="i-heroicons-bug-ant" class="size-8 text-primary-500" />
                </div>
                <div>
                  <h3 class="text-base font-semibold text-highlighted">
                    {{ t('help_action_report_bug') }}
                  </h3>
                  <p class="text-sm text-muted">{{ t('help_action_report_bug_desc') }}</p>
                </div>
              </div>
            </button>
          </UCard>

          <UCard
            :ui="{ ...mobileListCardUi, body: 'p-0' }"
            class="hover:ring-2 hover:ring-primary-500/50 transition-all group"
          >
            <button
              type="button"
              class="w-full text-left p-4 sm:p-6 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              @click="
                () => {
                  void navigateTo('/issues')
                }
              "
            >
              <div class="flex items-center gap-4">
                <div
                  class="p-3 bg-primary-50 dark:bg-primary-950/20 rounded-xl group-hover:bg-primary-100 dark:group-hover:bg-primary-900/40 transition-colors"
                >
                  <UIcon name="i-heroicons-ticket" class="size-8 text-primary-500" />
                </div>
                <div>
                  <h3 class="text-base font-semibold text-highlighted">
                    {{ t('help_action_my_issues') }}
                  </h3>
                  <p class="text-sm text-muted">{{ t('help_action_my_issues_desc') }}</p>
                </div>
              </div>
            </button>
          </UCard>

          <UCard
            :ui="{ ...mobileListCardUi, body: 'p-0' }"
            class="hover:ring-2 hover:ring-primary-500/50 transition-all group"
          >
            <button
              type="button"
              class="w-full text-left p-4 sm:p-6 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              @click="
                () => {
                  void openChatWithMessage(aiTicketDraftMessage)
                }
              "
            >
              <div class="flex items-center gap-4">
                <div
                  class="p-3 bg-primary-50 dark:bg-primary-950/20 rounded-xl group-hover:bg-primary-100 dark:group-hover:bg-primary-900/40 transition-colors"
                >
                  <UIcon name="i-heroicons-sparkles" class="size-8 text-primary-500" />
                </div>
                <div>
                  <h3 class="text-base font-semibold text-highlighted">
                    {{ t('help_action_ai_ticket') }}
                  </h3>
                  <p class="text-sm text-muted">
                    {{ t('help_action_ai_ticket_desc') }}
                  </p>
                </div>
              </div>
            </button>
          </UCard>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-3 gap-0 md:gap-6">
          <UCard
            :ui="mobileListCardUi"
            class="md:col-span-2 border-primary-200 dark:border-primary-800/60 bg-primary-50/60 dark:bg-primary-950/20"
          >
            <div class="space-y-3">
              <div class="flex items-center gap-2">
                <UIcon name="i-heroicons-light-bulb" class="size-5 text-primary-500" />
                <h2 class="text-lg font-semibold text-primary-700 dark:text-primary-300">
                  {{ t('help_ai_assistant_title') }}
                </h2>
              </div>
              <p class="text-sm text-default leading-relaxed">
                {{ t('help_ai_assistant_desc') }}
              </p>
              <div class="text-xs text-toned space-y-1">
                <p>
                  <strong>{{ trCommon('help_try_prefix', 'Try:') }}</strong>
                  {{ t('help_ai_assistant_try_1') }}
                </p>
                <p>
                  <strong>{{ trCommon('help_try_prefix', 'Try:') }}</strong>
                  {{ t('help_ai_assistant_try_2') }}
                </p>
                <p>
                  <strong>{{ trCommon('help_tip_prefix', 'Tip:') }}</strong>
                  {{ t('help_ai_assistant_tip') }}
                </p>
              </div>
              <div class="flex flex-wrap gap-2 pt-1">
                <UButton
                  color="primary"
                  icon="i-heroicons-chat-bubble-left-right"
                  @click="
                    () => {
                      void navigateTo('/chat')
                    }
                  "
                >
                  {{ t('help_ai_assistant_button_chat') }}
                </UButton>
                <UButton
                  to="/issues"
                  color="neutral"
                  variant="outline"
                  icon="i-heroicons-ticket"
                  :aria-label="t('help_ai_assistant_button_tickets')"
                >
                  {{ t('help_ai_assistant_button_tickets') }}
                </UButton>
              </div>
            </div>
          </UCard>

          <UCard
            :ui="{ ...mobileListCardUi, body: 'p-0' }"
            class="md:col-span-1 hover:ring-2 hover:ring-primary-500/50 transition-all group"
          >
            <button
              type="button"
              class="w-full h-full text-left p-4 sm:p-6 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
              @click="
                () => {
                  void openChatWithMessage(ticketCommandsMessage)
                }
              "
            >
              <div class="space-y-3 h-full flex flex-col justify-between">
                <div class="space-y-2">
                  <UIcon
                    name="i-heroicons-command-line"
                    class="size-6 text-primary-500 group-hover:scale-105 transition-transform"
                  />
                  <h3 class="text-base font-semibold text-highlighted">
                    {{ t('help_ticket_commands_title') }}
                  </h3>
                  <p class="text-sm text-toned leading-relaxed">
                    {{ t('help_ticket_commands_desc') }}
                  </p>
                </div>
                <span
                  class="inline-flex items-center gap-2 text-sm font-medium text-primary-600 dark:text-primary-400 self-start"
                >
                  {{ t('help_ticket_commands_button') }}
                  <UIcon name="i-heroicons-arrow-right" class="size-4" />
                </span>
              </div>
            </button>
          </UCard>
        </div>

        <!-- Secondary Resources -->
        <div class="space-y-4">
          <h2 class="text-lg font-semibold text-highlighted px-4 sm:px-0">
            {{ t('help_resources_header') }}
          </h2>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-0 sm:gap-4">
            <template v-for="link in helpLinks" :key="link.title">
              <UCard
                v-if="!link.disabled"
                :ui="{ ...mobileListCardUi, body: 'p-0' }"
                class="hover:bg-muted/50 transition-colors group"
              >
                <button
                  type="button"
                  class="w-full text-left p-4 sm:p-6 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                  @click="
                    () => {
                      void navigateTo(link.to, { external: link.external })
                    }
                  "
                >
                  <div class="space-y-2">
                    <UIcon :name="link.icon" class="size-5 text-primary-500" />
                    <h4
                      class="text-sm font-semibold text-highlighted group-hover:text-primary-500 transition-colors"
                    >
                      {{ link.title }}
                    </h4>
                    <p class="text-xs text-muted leading-relaxed">{{ link.description }}</p>
                  </div>
                </button>
              </UCard>
              <UCard v-else :ui="mobileListCardUi" class="opacity-60 cursor-not-allowed">
                <div class="space-y-2">
                  <UIcon :name="link.icon" class="size-5 text-dimmed" />
                  <h4 class="text-sm font-semibold text-highlighted">{{ link.title }}</h4>
                  <p class="text-xs text-muted leading-relaxed">{{ link.description }}</p>
                </div>
              </UCard>
            </template>
          </div>
        </div>

        <!-- Account Diagnostics -->
        <div class="space-y-4 pt-4 border-t border-default">
          <h2 class="text-lg font-semibold text-highlighted px-4 sm:px-0">
            {{ t('help_diagnostics_header') }}
          </h2>
          <div class="grid grid-cols-1 sm:grid-cols-3 gap-0 sm:gap-4">
            <UCard
              :ui="{ ...mobileListCardUi, body: 'p-0' }"
              class="hover:bg-muted/50 transition-colors group"
            >
              <button
                type="button"
                class="w-full text-left p-4 sm:p-6 rounded-[inherit] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                @click="
                  () => {
                    void copyUserId()
                  }
                "
              >
                <div class="space-y-2">
                  <UIcon
                    name="i-heroicons-identification"
                    class="size-5 text-primary-500 group-hover:scale-110 transition-transform"
                  />
                  <h4
                    class="text-sm font-semibold text-highlighted group-hover:text-primary-500 transition-colors"
                  >
                    {{ t('help_diagnostics_id_title') }}
                  </h4>
                  <div
                    class="text-2xs font-mono text-toned break-all bg-elevated/50 p-2 rounded border border-default"
                  >
                    {{ userStore.user?.id || trCommon('help_loading', 'Loading...') }}
                  </div>
                  <p class="text-2xs text-muted">
                    {{ t('help_diagnostics_id_hint') }}
                  </p>
                </div>
              </button>
            </UCard>
          </div>
        </div>
      </div>

      <IssueFormModal v-model:open="showReportModal" />
    </template>
  </UDashboardPanel>
</template>
