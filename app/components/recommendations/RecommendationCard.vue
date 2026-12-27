<template>
  <!-- eslint-disable vue/no-v-html -->
  <UCard
    data-mouse-shortcut
    class="flex flex-col h-full transition-all duration-200 cursor-pointer hover:ring-2 hover:ring-primary/25"
    :class="[recommendation.isPinned ? 'ring-primary/60' : '']"
    :ui="{
      body: 'flex-1 pt-3 sm:pt-3',
      footer: 'border-t border-default py-2 sm:py-2'
    }"
    @click="
      () => {
        void navigateTo(`/recommendations/${recommendation.id}`)
      }
    "
  >
    <template #header>
      <div class="flex justify-between items-center">
        <div class="flex min-w-0 flex-wrap items-center gap-2">
          <UBadge
            :color="priorityColor"
            variant="subtle"
            size="sm"
            class="font-semibold px-2 py-0.5"
          >
            {{ upperFirst(priorityLabel) }}
          </UBadge>
          <UBadge color="neutral" variant="soft" size="sm" class="px-2 py-0.5">
            {{ topicLabel }}
          </UBadge>
        </div>
        <div class="flex shrink-0 items-center gap-1" @click.stop>
          <!-- Only active recommendations are in focus -->
          <UTooltip
            v-if="recommendation.status === 'ACTIVE' || recommendation.isPinned"
            :text="t(recommendation.isPinned ? 'card_unpin' : 'card_pin_to_focus')"
          >
            <UButton
              :aria-label="t(recommendation.isPinned ? 'card_unpin' : 'card_pin_to_focus')"
              :icon="recommendation.isPinned ? 'i-ph-push-pin-fill' : 'i-ph-push-pin-bold'"
              color="neutral"
              variant="ghost"
              size="sm"
              class="hover:text-primary p-1"
              @click="
                () => {
                  void $emit('toggle-pin', recommendation)
                }
              "
            />
          </UTooltip>
          <UDropdownMenu :items="menuItems">
            <UButton
              :aria-label="$t({ key: 'a11y_more', ns: 'common' })"
              icon="i-ph-dots-three-bold"
              color="neutral"
              variant="ghost"
              size="sm"
              class="p-1"
            />
          </UDropdownMenu>
        </div>
      </div>
    </template>

    <div class="h-full flex flex-col justify-between">
      <div>
        <h3 class="text-base font-semibold text-highlighted mb-2 line-clamp-2">
          <NuxtLink :to="`/recommendations/${recommendation.id}`" @click.stop>
            {{ recommendation.title }}
          </NuxtLink>
        </h3>
        <p
          data-mouse-shortcut
          class="text-toned text-sm whitespace-pre-wrap line-clamp-4"
          @click="onDescriptionClick"
          v-html="descriptionHtml"
        />
      </div>
    </div>

    <template #footer>
      <div class="flex justify-between items-center w-full text-xs text-muted">
        <div class="flex items-center gap-3">
          <UTooltip :text="t('card_generated', { date: longDate(recommendation.generatedAt) })">
            <span tabindex="0" class="cursor-default">{{
              shortDate(recommendation.generatedAt)
            }}</span>
          </UTooltip>
          <AiFeedback
            v-if="recommendation.llmUsageId"
            :llm-usage-id="recommendation.llmUsageId"
            :initial-feedback="recommendation.feedback"
            :initial-feedback-text="recommendation.feedbackText"
            size="xs"
            @rated="(rating) => $emit('rated', recommendation, rating)"
            @click.stop
          />
        </div>
        <div class="flex gap-1" @click.stop>
          <UTooltip v-if="recommendation.status !== 'COMPLETED'" :text="t('card_mark_done')">
            <UButton
              :aria-label="t('card_mark_done')"
              color="success"
              variant="ghost"
              size="xs"
              class="group/btn"
              @click="
                () => {
                  void $emit('update-status', recommendation, 'COMPLETED')
                }
              "
            >
              <template #leading>
                <UIcon name="i-ph-check-bold" class="w-5 h-5 group-hover/btn:hidden" />
                <UIcon
                  name="i-ph-check-bold"
                  class="w-5 h-5 hidden group-hover/btn:block text-success"
                />
              </template>
            </UButton>
          </UTooltip>

          <UTooltip v-if="recommendation.status === 'ACTIVE'" :text="t('detail_dismiss')">
            <UButton
              :aria-label="t('detail_dismiss')"
              color="neutral"
              variant="ghost"
              size="xs"
              class="group/btn"
              @click="
                () => {
                  void $emit('update-status', recommendation, 'DISMISSED')
                }
              "
            >
              <template #leading>
                <UIcon name="i-ph-eye-slash-bold" class="w-5 h-5 group-hover/btn:hidden" />
                <UIcon
                  name="i-ph-eye-slash-bold"
                  class="w-5 h-5 hidden group-hover/btn:block text-toned"
                />
              </template>
            </UButton>
          </UTooltip>
        </div>
      </div>
    </template>
  </UCard>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { renderSafeInlineMarkdown } from '~/utils/publicRichText'

  const { t } = useTranslate('recommendations')
  const { t: tGoals } = useTranslate('goals')

  const props = defineProps<{
    recommendation: any
  }>()

  const emit = defineEmits(['toggle-pin', 'update-status', 'rated'])

  const { timezone } = useFormat()
  const { formatLocalizedDate } = useLocalizedDate()
  const shortDate = (date: string | Date) =>
    formatLocalizedDate(date, { month: 'short', day: 'numeric', timeZone: timezone.value })
  const longDate = (date: string | Date) =>
    formatLocalizedDate(date, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: timezone.value
    })
  const priorityLabel = computed(() => {
    const { priority } = props.recommendation
    return ['high', 'medium', 'low'].includes(priority)
      ? tGoals.value(`card_priority_${priority}`)
      : priority
  })
  const descriptionHtml = computed(() => renderSafeInlineMarkdown(props.recommendation.description))

  function onDescriptionClick(event: MouseEvent) {
    if ((event.target as HTMLElement).closest('a')) {
      event.stopPropagation()
    }
  }

  const { recommendationTopic } = useRecommendationTopic()
  const topicLabel = computed(() => recommendationTopic(props.recommendation))

  const priorityColor = computed(() => {
    switch (props.recommendation.priority) {
      case 'high':
        return 'error'
      case 'medium':
        return 'warning'
      case 'low':
        return 'primary'
      default:
        return 'neutral'
    }
  })

  const menuItems = computed(() => {
    const isDismissed = props.recommendation.status === 'DISMISSED'
    const isCompleted = props.recommendation.status === 'COMPLETED'

    return [
      [
        {
          label: t.value(isDismissed || isCompleted ? 'card_restore' : 'detail_dismiss'),
          icon: isDismissed || isCompleted ? 'i-ph-arrow-u-up-left-bold' : 'i-ph-eye-slash-bold',
          onSelect: () =>
            emit(
              'update-status',
              props.recommendation,
              isDismissed || isCompleted ? 'ACTIVE' : 'DISMISSED'
            )
        },
        {
          label: t.value('card_view_details'),
          icon: 'i-ph-clock-bold',
          to: `/recommendations/${props.recommendation.id}`
        }
      ]
    ]
  })
</script>
