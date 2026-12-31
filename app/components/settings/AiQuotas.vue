<template>
  <div class="space-y-6">
    <UCard>
      <template #header>
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <UIcon name="i-ph-shield-check-bold" class="w-5 h-5 text-primary" />
            <h2 class="text-lg font-semibold text-highlighted">{{ t('quotas_header') }}</h2>
          </div>
          <div class="flex items-center gap-2">
            <UBadge
              v-if="isTrialActive"
              color="primary"
              variant="solid"
              class="font-semibold text-xs animate-pulse"
            >
              {{ t('quotas_trial_active_badge') }}
            </UBadge>
            <UBadge :color="tierColor" variant="soft" class="font-semibold">
              {{ tierLabel }}
            </UBadge>
          </div>
        </div>
      </template>

      <div class="space-y-6">
        <div v-if="pending" class="flex items-center justify-center py-8">
          <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
        </div>

        <div v-else-if="data?.quotas" class="space-y-5">
          <div v-for="quota in usedQuotas" :key="quota.operation" class="space-y-2">
            <div class="flex items-center justify-between text-sm">
              <span class="font-medium text-highlighted">
                {{ quota.operation ? operationName(quota.operation) : t('quotas_unknown') }}
              </span>
              <span class="text-xs text-muted">
                {{ quota.used }} / {{ quota.limit }} ({{ periodLabel(quota) }})
              </span>
            </div>

            <div class="relative w-full bg-elevated rounded-full h-2.5 overflow-hidden">
              <div
                class="h-full rounded-full transition-all duration-500"
                :class="getProgressBarColor(quota.used, quota.limit)"
                :style="{ width: `${Math.min(100, (quota.used / quota.limit) * 100)}%` }"
              ></div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted">
              <span>{{ t('quotas_remaining', { count: quota.remaining }) }}</span>
              <span v-if="quota.resetsAt">
                {{ getQuotaResetLabel(quota) }}
              </span>
            </div>
          </div>

          <p v-if="!usedQuotas.length" class="text-sm text-muted">
            {{ data.quotas.length ? t('quotas_none_used') : t('quotas_empty') }}
          </p>
        </div>

        <div v-else class="text-center py-4 text-sm text-error">
          {{ t('quotas_load_failed') }}
        </div>
      </div>

      <template #footer>
        <div class="space-y-4">
          <div v-if="isTrialActive" class="p-3 rounded-lg bg-muted">
            <div class="flex items-center gap-3">
              <UIcon name="i-ph-gift-bold" class="w-5 h-5 text-muted" />
              <div class="flex-1">
                <p class="text-xs font-semibold text-primary">
                  {{ t('quotas_trial_active_title') }}
                </p>
                <p class="text-2xs text-primary leading-tight mt-0.5">
                  {{ t('quotas_trial_active_desc', { date: trialEndsAtLabel }) }}
                </p>
              </div>
            </div>
          </div>

          <div v-if="data?.effectiveTier === 'FREE'" class="p-3 rounded-lg bg-muted">
            <div class="flex items-center justify-between gap-3">
              <div class="flex-1">
                <p class="text-xs font-semibold text-primary mb-0.5">
                  {{ t('quotas_upgrade_title') }}
                </p>
                <p class="text-2xs text-primary leading-tight">
                  {{ t('quotas_upgrade_desc') }}
                </p>
              </div>
              <UButton
                to="/settings/billing"
                size="xs"
                color="primary"
                variant="solid"
                :label="t('quotas_upgrade_button')"
                icon="i-ph-trend-up-bold"
              />
            </div>
          </div>

          <p class="text-2xs text-muted leading-relaxed">
            {{ t('quotas_footer_note') }}
          </p>
        </div>
      </template>
    </UCard>

    <UiFold
      v-if="unusedQuotas.length"
      :title="t('quotas_other_limits')"
      :summary="String(unusedQuotas.length)"
    >
      <ul class="divide-y divide-default">
        <li
          v-for="quota in unusedQuotas"
          :key="quota.operation"
          class="flex flex-wrap items-baseline justify-between gap-x-4 py-2 text-sm"
        >
          <span class="text-highlighted">{{ operationName(quota.operation) }}</span>
          <span class="tabular-nums text-muted">
            {{
              t('quotas_row_limit', {
                used: quota.used,
                limit: quota.limit,
                period: periodLabel(quota)
              })
            }}
          </span>
        </li>
      </ul>
    </UiFold>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import type { QuotaStatus } from '~/types/quotas'

  const { t } = useTranslate('settings')
  const { operationName } = useOperationName()

  const { formatUserDate, timezone } = useFormat()
  const { formatRelative } = useCoachingRelativeTime()
  const { formatQuotaWindow } = useQuotaWindow()

  const fetchPage = usePageFetch()
  const { data, pending } = await usePageData<any>('ai-quotas', () =>
    fetchPage('/api/profile/quotas')
  )

  const isTrialActive = computed(() => Boolean(data.value?.isTrialActive))

  const trialEndsAtLabel = computed(() => {
    if (!data.value?.trialEndsAt) return ''
    return formatUserDate(data.value.trialEndsAt, timezone.value)
  })

  const sortedQuotas = computed(() => {
    const quotas = data.value?.quotas
    if (!quotas) return []
    // Sort by usage percentage descending
    return [...quotas].sort((a, b) => {
      const bPct = b.used / b.limit
      const aPct = a.used / a.limit
      return bPct - aPct
    })
  })

  /** The one that the limits follow, also from a trial or a grant. */
  const currentTier = computed<string>(
    () => data.value?.effectiveTier || data.value?.tier || 'FREE'
  )

  const tierColor = computed(() => {
    const tier = currentTier.value
    if (tier === 'PRO') return 'primary'
    if (tier === 'SUPPORTER') return 'info'
    return 'neutral'
  })

  const tierLabel = computed(() => {
    const tier = currentTier.value.toUpperCase()
    if (tier === 'PRO') return t.value('billing_tier_pro')
    if (tier === 'SUPPORTER') return t.value('billing_tier_supporter')
    return t.value('billing_tier_free')
  })

  const usedQuotas = computed(() => sortedQuotas.value.filter((quota) => quota.used > 0))
  const unusedQuotas = computed(() => sortedQuotas.value.filter((quota) => !(quota.used > 0)))

  function periodLabel(quota: QuotaStatus) {
    return quota.window === 'calendar day'
      ? t.value('quotas_per_day')
      : t.value('quotas_per_window', { window: formatQuotaWindow(quota.window) })
  }

  function getProgressBarColor(used: number, limit: number) {
    const ratio = used / limit
    if (ratio >= 1) return 'bg-error'
    if (ratio >= 0.8) return 'bg-warning'
    if (ratio >= 0.5) return 'bg-info'
    return 'bg-success'
  }

  function getQuotaResetLabel(quota: QuotaStatus) {
    if (!quota.resetsAt) return ''
    if (quota.window === 'calendar day') return t.value('quotas_resets_midnight')
    return t.value('quotas_resets_oldest', { time: formatRelative(quota.resetsAt) })
  }
</script>
