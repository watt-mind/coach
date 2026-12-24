<script setup lang="ts">
  import { useAppLogout } from '#imports'

  const { data } = useAuth()
  const { logout } = useAppLogout()
  const user = computed(() => data.value?.user)
  const route = useRoute()
  const config = useRuntimeConfig()

  const buildVersionDisplay = computed(
    () =>
      (config.public.buildVersion as string) ||
      `v${config.public.version}+${config.public.buildDate}.${config.public.commitHash}.${config.public.buildCodename}`
  )

  const sidebarVersionDisplay = computed(() => {
    return `v${config.public.version}+${config.public.buildCodename}`
  })

  const isOpen = ref(false)

  const links = computed(() => [
    {
      label: 'Admin Home',
      icon: 'i-ph-squares-four-bold',
      to: '/admin',
      onSelect: () => {
        isOpen.value = false
      }
    },
    {
      label: 'Users Management',
      icon: 'i-ph-users-bold',
      to: '/admin/users',
      onSelect: () => {
        isOpen.value = false
      }
    },
    {
      label: 'Subscriptions',
      icon: 'i-ph-money-bold',
      to: '/admin/subscriptions',
      onSelect: () => {
        isOpen.value = false
      }
    },
    {
      label: 'Statistics',
      icon: 'i-ph-chart-bar-bold',
      to: '/admin/stats',
      defaultOpen: route.path.includes('stats') && !route.path.includes('llm'),
      onSelect: () => {
        isOpen.value = false
      },
      children: [
        {
          label: 'Users',
          icon: 'i-ph-users-bold',
          to: '/admin/stats/users',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Workouts',
          icon: 'i-ph-pulse-bold',
          to: '/admin/stats/workouts',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Messaging',
          icon: 'i-ph-chat-circle-dots-bold',
          to: '/admin/stats/messaging',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Webhooks',
          icon: 'i-ph-webhooks-logo-bold',
          to: '/admin/stats/webhooks',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Developers',
          icon: 'i-ph-code-bold',
          to: '/admin/stats/developers',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Emails',
          icon: 'i-ph-envelope-simple-bold',
          to: '/admin/stats/email',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Tickets',
          icon: 'i-ph-ticket-bold',
          to: '/admin/stats/tickets',
          onSelect: () => {
            isOpen.value = false
          }
        }
      ]
    },
    {
      label: 'LLM Intelligence',
      icon: 'i-ph-brain-bold',
      defaultOpen: route.path.includes('llm'),
      children: [
        {
          label: 'Overview',
          icon: 'i-ph-squares-four-bold',
          to: '/admin/stats/llm',
          exact: true,
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Operations',
          icon: 'i-ph-cpu-bold',
          to: '/admin/stats/llm/operations',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'User Economics',
          icon: 'i-ph-coins-bold',
          to: '/admin/stats/llm/users',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Caching',
          icon: 'i-ph-hard-drives-bold',
          to: '/admin/stats/llm/caching',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Quotas',
          icon: 'i-ph-gauge-bold',
          to: '/admin/stats/llm/quotas',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'LLM Tuning',
          icon: 'i-ph-sliders-bold',
          to: '/admin/llm/settings',
          onSelect: () => {
            isOpen.value = false
          }
        }
      ]
    },
    {
      label: 'Logs',
      icon: 'i-ph-scroll-bold',
      defaultOpen: route.path.includes('logs') || route.path.includes('webhooks'),
      children: [
        {
          label: 'Audit Logs',
          icon: 'i-ph-scroll-bold',
          to: '/admin/audit-logs',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'AI Logs',
          icon: 'i-ph-brain-bold',
          to: '/admin/ai/logs',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'AI Failed Requests',
          icon: 'i-ph-warning-octagon-bold',
          to: '/admin/ai/failed-requests',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Webhook Logs',
          icon: 'i-ph-webhooks-logo-bold',
          to: '/admin/webhooks',
          onSelect: () => {
            isOpen.value = false
          }
        }
      ]
    },
    {
      label: 'Debug',
      icon: 'i-ph-bug-bold',
      defaultOpen: route.path.includes('debug'),
      children: [
        {
          label: 'Environment',
          icon: 'i-ph-terminal-bold',
          to: '/admin/debug/env',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Trigger.dev',
          icon: 'i-ph-lightning-bold',
          to: '/admin/debug/trigger',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Network Ping',
          icon: 'i-ph-globe-bold',
          to: '/admin/debug/ping',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Database Health',
          icon: 'i-ph-database-bold',
          to: '/admin/debug/database',
          onSelect: () => {
            isOpen.value = false
          }
        },
        {
          label: 'Queues',
          icon: 'i-ph-queue-bold',
          to: '/admin/queues',
          onSelect: () => {
            isOpen.value = false
          }
        }
      ]
    },
    {
      label: 'Emails',
      icon: 'i-ph-envelope-simple-bold',
      to: '/admin/emails',
      onSelect: () => {
        isOpen.value = false
      }
    },
    {
      label: 'System Messages',
      icon: 'i-ph-megaphone-bold',
      to: '/admin/system-messages',
      onSelect: () => {
        isOpen.value = false
      }
    },
    {
      label: 'Tickets',
      icon: 'i-ph-ticket-bold',
      to: '/admin/issues',
      onSelect: () => {
        isOpen.value = false
      }
    },
    {
      label: 'Back to Site',
      icon: 'i-ph-arrow-left-bold',
      to: '/dashboard',
      onSelect: () => {
        isOpen.value = false
      }
    }
  ])
</script>

<template>
  <UDashboardGroup unit="rem">
    <LayoutSkipLink />
    <UDashboardSidebar
      id="admin"
      v-model:open="isOpen"
      collapsible
      resizable
      class="bg-white dark:bg-gray-900 border-r border-gray-200 dark:border-gray-800"
      :ui="{ footer: 'lg:border-t lg:border-default' }"
    >
      <template #header="{ collapsed }">
        <NuxtLink
          to="/admin"
          class="flex items-center w-full overflow-hidden shrink-0"
          :class="collapsed ? 'p-1 justify-center' : 'p-4 justify-start lg:justify-center'"
        >
          <BrandLettering v-if="!collapsed" on-dark size-class="h-4 lg:h-5" />
          <img
            v-else
            src="/media/logo.webp"
            alt="Coach Watts"
            width="537"
            height="537"
            loading="eager"
            decoding="async"
            class="size-12 object-contain"
          />
        </NuxtLink>
      </template>

      <template #default="{ collapsed }">
        <UNavigationMenu
          orientation="vertical"
          :items="links"
          :collapsed="collapsed"
          class="px-2"
        />
      </template>

      <template #footer="{ collapsed }">
        <div class="w-full">
          <div v-if="!collapsed" class="px-4 pb-2">
            <div class="flex items-center justify-center gap-4 mb-4">
              <NuxtLink
                to="https://www.strava.com/clubs/2004142"
                target="_blank"
                class="hover:opacity-100 transition-opacity"
              >
                <img
                  src="/images/logos/strava_powered_by_black.png"
                  alt="Powered by Strava"
                  width="176"
                  height="60"
                  loading="lazy"
                  decoding="async"
                  class="h-6 w-auto opacity-75 hover:opacity-100 dark:hidden"
                />
                <img
                  src="/images/logos/strava_powered_by.png"
                  alt="Powered by Strava"
                  width="176"
                  height="60"
                  loading="lazy"
                  decoding="async"
                  class="h-6 w-auto opacity-75 hover:opacity-100 hidden dark:block"
                />
              </NuxtLink>
              <NuxtLink
                to="https://www.garmin.com"
                target="_blank"
                class="hover:opacity-100 transition-opacity"
              >
                <img
                  src="/images/logos/WorksWithGarmin-Black.svg"
                  alt="Works with Garmin"
                  width="221"
                  height="127"
                  loading="lazy"
                  decoding="async"
                  class="h-6 w-auto opacity-75 hover:opacity-100 dark:hidden"
                />
                <img
                  src="/images/logos/WorksWithGarmin-White.svg"
                  alt="Works with Garmin"
                  width="221"
                  height="127"
                  loading="lazy"
                  decoding="async"
                  class="h-6 w-auto opacity-75 hover:opacity-100 hidden dark:block"
                />
              </NuxtLink>
            </div>
            <USeparator class="mb-4" />
            <div class="flex items-center justify-center gap-2">
              <UButton
                to="https://discord.gg/dPYkzg49T9"
                target="_blank"
                color="neutral"
                variant="ghost"
                icon="i-simple-icons-discord"
                size="xs"
                class="flex-1 justify-center"
              >
                Discord
              </UButton>
              <USeparator orientation="vertical" class="h-4" />
              <UButton
                to="https://github.com/watt-mind/coach"
                target="_blank"
                color="neutral"
                variant="ghost"
                icon="i-simple-icons-github"
                size="xs"
                class="flex-1 justify-center"
              >
                GitHub
              </UButton>
            </div>
            <USeparator class="my-2" />
          </div>

          <div
            v-if="!collapsed"
            class="p-4 flex items-center gap-3"
            :class="{ 'justify-center': collapsed }"
          >
            <UAvatar v-if="user" :alt="user.email || ''" size="md" />
            <div class="flex-1 min-w-0 flex flex-col items-start gap-0.5">
              <p class="text-sm font-medium truncate text-gray-900 dark:text-white">
                {{ user?.name || user?.email }}
              </p>
              <UButton
                variant="link"
                color="neutral"
                size="xs"
                :padded="false"
                class="p-0 h-auto font-normal text-gray-500 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
                @click="
                  () => {
                    void logout('/login')
                  }
                "
              >
                Sign out
              </UButton>
            </div>
            <ColorModeButton />
          </div>

          <div v-if="!collapsed" class="px-4 pb-0 flex justify-center">
            <UButton
              to="/settings/changelog"
              variant="link"
              color="neutral"
              size="xs"
              :padded="false"
              class="text-gray-400 dark:text-gray-400 font-normal hover:text-gray-600 dark:hover:text-gray-300 transition-colors text-[10px]"
            >
              {{ sidebarVersionDisplay }}
            </UButton>
          </div>

          <div v-if="collapsed" class="flex justify-center pb-0">
            <UTooltip :text="buildVersionDisplay" :popper="{ placement: 'right' }">
              <span class="text-[10px] text-gray-400 dark:text-gray-400 font-mono cursor-default">
                {{ config.public.version }}
              </span>
            </UTooltip>
          </div>
        </div>
      </template>
    </UDashboardSidebar>

    <main id="main-content" tabindex="-1" class="flex min-w-0 flex-1 outline-none">
      <slot />
    </main>

    <!-- ImpersonationBanner and CoachingBanner are mounted once in app/app.vue (CW-541) -->
  </UDashboardGroup>
</template>
