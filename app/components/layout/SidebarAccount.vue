<script setup lang="ts">
  import type { DropdownMenuItem } from '@nuxt/ui'
  import { useTranslate } from '@tolgee/vue'

  const props = defineProps<{
    user: { name?: string | null; email?: string | null; isAdmin?: boolean } | null | undefined
    collapsed?: boolean
    version: string
    showBilling?: boolean
    /** Coaching link for people who have no Coaching section in the menu. */
    coachingLink?: { label: string; to: string } | null
    impersonatedEmail?: string | null
    stoppingImpersonation?: boolean
    label: (key: string, fallback: string) => string
  }>()

  const emit = defineEmits<{
    navigate: [path: string, label: string]
    logout: []
    stopImpersonation: []
  }>()

  const { t } = useTranslate('common')
  const colorMode = useColorMode()

  const displayName = computed(
    () => props.user?.name || props.impersonatedEmail || props.user?.email || ''
  )

  const items = computed<DropdownMenuItem[][]>(() => {
    const link = (label: string, icon: string, to: string): DropdownMenuItem => ({
      label,
      icon,
      to,
      ...(to.startsWith('http') ? { target: '_blank' } : {}),
      onSelect: () => emit('navigate', to, label)
    })
    const isDark = colorMode.value === 'dark'

    return [
      [
        link(
          props.label('navigation_settings_profile', 'Profile'),
          'i-ph-user-bold',
          '/profile/settings'
        ),
        link(
          props.label('navigation_settings_apps', 'Apps'),
          'i-ph-squares-four-bold',
          '/settings/apps'
        ),
        ...(props.showBilling
          ? [
              link(
                props.label('navigation_settings_billing', 'Billing'),
                'i-ph-credit-card-bold',
                '/settings/billing'
              )
            ]
          : []),
        link(
          props.label('navigation_settings_title', 'Settings'),
          'i-ph-gear-six-bold',
          '/settings/ai'
        )
      ],
      ...(props.coachingLink
        ? [[link(props.coachingLink.label, 'i-ph-users-bold', props.coachingLink.to)]]
        : []),
      [
        link(
          props.label('navigation_help_center', 'Help Center'),
          'i-ph-lifebuoy-bold',
          '/help-center'
        ),
        link(
          props.label('sidebar_community_discord', 'Discord community'),
          'i-simple-icons-discord',
          'https://discord.gg/dPYkzg49T9'
        ),
        link(
          props.label('sidebar_community_github', 'GitHub repository'),
          'i-simple-icons-github',
          'https://github.com/watt-mind/coach'
        ),
        ...(props.user?.isAdmin
          ? [link(props.label('navigation_admin', 'Admin'), 'i-ph-shield-check-bold', '/admin')]
          : [])
      ],
      [
        {
          label: isDark
            ? props.label('theme_to_light', 'Switch to light theme')
            : props.label('theme_to_dark', 'Switch to dark theme'),
          icon: isDark ? 'i-ph-sun-bold' : 'i-ph-moon-bold',
          onSelect: () => {
            colorMode.preference = isDark ? 'light' : 'dark'
          }
        },
        ...(props.impersonatedEmail
          ? []
          : [
              {
                label: props.label('navigation_admin_nav_sign_out', 'Sign out'),
                icon: 'i-ph-sign-out-bold',
                onSelect: () => emit('logout')
              }
            ])
      ]
    ]
  })
</script>

<template>
  <div class="w-full space-y-2">
    <UButton
      v-if="impersonatedEmail"
      color="neutral"
      variant="outline"
      size="sm"
      block
      icon="i-ph-user-minus-bold"
      :aria-label="t('navigation_admin_nav_stop_impersonating')"
      :loading="stoppingImpersonation"
      @click="emit('stopImpersonation')"
    >
      <span v-if="!collapsed" class="truncate">
        {{ t('navigation_admin_nav_stop_impersonating') }}
      </span>
    </UButton>

    <UDropdownMenu
      :items="items"
      :content="{ side: collapsed ? 'right' : 'top', align: collapsed ? 'end' : 'start' }"
      :ui="{ content: 'w-60' }"
    >
      <button
        type="button"
        data-testid="account-menu"
        class="flex w-full min-w-0 items-center gap-3 rounded-lg p-2 text-left transition-colors hover:bg-elevated focus-visible:outline-2 focus-visible:outline-primary data-[state=open]:bg-elevated"
        :class="collapsed && 'justify-center'"
        :aria-label="t({ key: 'account_menu_for', ns: 'a11y', params: { name: displayName } })"
      >
        <UAvatar :alt="displayName" size="sm" class="shrink-0" aria-hidden="true" />
        <template v-if="!collapsed">
          <span class="min-w-0 flex-1 truncate text-sm font-medium text-highlighted">
            {{ displayName }}
          </span>
          <UIcon name="i-ph-caret-up-down-bold" class="size-4 shrink-0 text-dimmed" />
        </template>
      </button>

      <template #content-top>
        <p class="truncate border-b border-default px-3 py-2 text-xs text-muted">
          {{ impersonatedEmail || user?.email }}
        </p>
      </template>

      <template #content-bottom>
        <div class="space-y-2 border-t border-default px-3 py-2.5">
          <div class="flex items-center gap-4">
            <NuxtLink to="https://www.strava.com/clubs/2004142" target="_blank">
              <img
                src="/images/logos/strava_powered_by_black.png"
                :alt="label('sidebar_attribution_strava', 'Powered by Strava')"
                width="96"
                height="20"
                loading="lazy"
                decoding="async"
                class="h-5 w-auto dark:hidden"
              />
              <img
                src="/images/logos/strava_powered_by.png"
                :alt="label('sidebar_attribution_strava', 'Powered by Strava')"
                width="96"
                height="20"
                loading="lazy"
                decoding="async"
                class="hidden h-5 w-auto dark:block"
              />
            </NuxtLink>
            <NuxtLink to="https://www.garmin.com" target="_blank">
              <img
                src="/images/logos/WorksWithGarmin-Black.svg"
                :alt="label('sidebar_attribution_garmin', 'Works with Garmin')"
                width="96"
                height="20"
                loading="lazy"
                decoding="async"
                class="h-5 w-auto dark:hidden"
              />
              <img
                src="/images/logos/WorksWithGarmin-White.svg"
                :alt="label('sidebar_attribution_garmin', 'Works with Garmin')"
                width="96"
                height="20"
                loading="lazy"
                decoding="async"
                class="hidden h-5 w-auto dark:block"
              />
            </NuxtLink>
          </div>
          <NuxtLink
            to="/settings/changelog"
            class="block truncate text-2xs text-muted hover:text-highlighted"
            @click="emit('navigate', '/settings/changelog', version)"
          >
            {{ version }}
          </NuxtLink>
        </div>
      </template>
    </UDropdownMenu>
  </div>
</template>
