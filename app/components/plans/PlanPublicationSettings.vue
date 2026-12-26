<template>
  <div class="space-y-8">
    <section class="space-y-4">
      <div class="text-xs font-medium text-muted">
        {{ t('public_publishing') }}
      </div>
      <div class="grid gap-4 sm:grid-cols-2">
        <UFormField :label="t('library_visibility')" :help="t('public_visibility_help')">
          <USelect v-model="plan.visibility" :items="visibilityOptions" class="w-full" />
        </UFormField>
        <UFormField v-if="plan.visibility === 'TEAM'" :label="t('library_select_team')">
          <USelectMenu
            v-model="plan.teamId"
            value-key="id"
            :items="teams"
            :loading="loadingTeams"
            :placeholder="t('library_choose_team')"
          />
        </UFormField>
        <UFormField v-else :label="t('public_access')" :help="t('public_access_help')">
          <USelect v-model="plan.accessState" :items="accessStateOptions" class="w-full" />
        </UFormField>
      </div>

      <div class="space-y-3">
        <UFormField :label="t('public_slug')" :help="t('public_slug_help')">
          <UInput v-model="plan.slug" placeholder="8-week-marathon-base" class="w-full" />
        </UFormField>
        <div class="flex flex-col gap-3 sm:flex-row sm:justify-end">
          <UButton
            color="neutral"
            variant="outline"
            class="w-full sm:w-auto"
            @click="
              () => {
                void generateSlug()
              }
            "
          >
            {{ t('public_generate_from_name') }}
          </UButton>
          <UButton
            :to="publicPageUrl"
            color="neutral"
            variant="outline"
            class="w-full sm:w-auto"
            icon="i-ph-arrow-square-out-bold"
            :disabled="!publicPageUrl"
            target="_blank"
          >
            {{ t('public_visit_page') }}
          </UButton>
        </div>
      </div>
    </section>

    <section class="space-y-4 pt-4 border-t border-default">
      <div class="text-xs font-medium text-muted">
        {{ t('public_discovery') }}
      </div>
      <div class="grid gap-4 sm:grid-cols-2">
        <UFormField :label="t('public_primary_sport')">
          <USelect v-model="plan.primarySport" :items="sportOptions" class="w-full" />
        </UFormField>
        <UFormField :label="t('public_sport_subtype')">
          <USelect v-model="plan.sportSubtype" :items="subtypeOptions" class="w-full" />
        </UFormField>
        <UFormField :label="t('public_skill_level')">
          <USelect v-model="plan.skillLevel" :items="skillLevelOptions" class="w-full" />
        </UFormField>
        <UFormField :label="t('public_plan_language')">
          <USelect v-model="plan.planLanguage" :items="languageOptions" class="w-full" />
        </UFormField>
        <UFormField :label="t('public_days_per_week')">
          <UInput v-model.number="plan.daysPerWeek" type="number" min="1" max="14" class="w-full" />
        </UFormField>
        <UFormField :label="t('public_volume_band')">
          <USelect v-model="plan.weeklyVolumeBand" :items="volumeBandOptions" class="w-full" />
        </UFormField>
        <UFormField :label="t('public_goal_label')">
          <UInput
            v-model="plan.goalLabel"
            :placeholder="t('public_goal_placeholder')"
            class="w-full"
          />
        </UFormField>
        <UFormField :label="t('public_equipment_tags')" :help="t('public_equipment_help')">
          <UInput
            v-model="plan.equipmentTags"
            :placeholder="t('public_equipment_placeholder')"
            class="w-full"
          />
        </UFormField>
      </div>
    </section>

    <section class="space-y-4 pt-4 border-t border-default">
      <div class="text-xs font-medium text-muted">
        {{ t('public_story') }}
      </div>
      <UFormField :label="t('public_headline')" :help="t('public_headline_help')">
        <UInput
          v-model="plan.publicHeadline"
          :placeholder="t('public_headline_placeholder')"
          class="w-full"
        />
      </UFormField>
      <UFormField :label="t('public_description')" :help="t('public_description_help')">
        <UTextarea v-model="plan.publicDescription" :rows="5" class="w-full" />
      </UFormField>
      <UFormField :label="t('public_methodology')">
        <UTextarea v-model="plan.methodology" :rows="4" class="w-full" />
      </UFormField>
      <UFormField :label="t('public_who_its_for')">
        <UTextarea v-model="plan.whoItsFor" :rows="3" class="w-full" />
      </UFormField>
      <UFormField :label="t('public_faq')">
        <UTextarea v-model="plan.faq" :rows="4" class="w-full" />
      </UFormField>
      <UFormField :label="t('public_extra_content')">
        <UTextarea v-model="plan.extraContent" :rows="4" class="w-full" />
      </UFormField>
    </section>

    <section class="space-y-4 pt-4 border-t border-default">
      <div class="flex items-center justify-between gap-3">
        <div>
          <div class="text-xs font-medium text-muted">
            {{ t('public_restricted_preview_title') }}
          </div>
          <p class="text-xs text-muted mt-1">
            {{ t('public_restricted_preview_help') }}
          </p>
        </div>
        <UBadge color="neutral" variant="soft">{{
          t('public_selected_count', { count: selectedCount })
        }}</UBadge>
      </div>

      <div class="grid gap-3 sm:grid-cols-2">
        <label
          v-for="week in weekOptions"
          :key="week.id"
          class="flex items-start gap-3 rounded-xl border border-default bg-muted p-3"
        >
          <UCheckbox
            :model-value="selectedWeekIdSet.has(week.id)"
            @update:model-value="toggleWeek(week.id)"
          />
          <div class="min-w-0">
            <div class="text-sm font-semibold text-highlighted">
              {{ week.label }}
            </div>
            <div class="text-xs text-muted mt-1">
              {{ week.blockName }}
            </div>
          </div>
        </label>
      </div>
    </section>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { computed } from 'vue'
  import {
    PLAN_LANGUAGE_OPTIONS,
    PLAN_ACCESS_STATE_OPTIONS,
    PLAN_SKILL_LEVEL_OPTIONS,
    PLAN_VISIBILITY_OPTIONS,
    PLAN_VOLUME_BAND_OPTIONS,
    PUBLIC_PLAN_SPORTS,
    buildPublicPlanPath,
    getSportSubtypeOptions,
    slugifyPublicName
  } from '#shared/public-plans'
  import { publicPlanLabel } from './publicPlanLabels'

  const { t } = useTranslate('plans')

  const { weekOptions } = defineProps<{
    weekOptions: Array<{ id: string; label: string; blockName: string }>
  }>()
  const plan = defineModel<any>('plan', { required: true })

  const { teams, loadingTeams, fetchTeams } = usePlanTeams(() => plan.value?.id)
  watch(
    () => plan.value.visibility,
    (visibility) => {
      if (visibility === 'TEAM') void fetchTeams()
    },
    { immediate: true }
  )

  const label = (group: string, value: string) =>
    publicPlanLabel((key) => t.value(key), group, value)
  const toOptions = (group: string, values: readonly string[]) =>
    values.map((value) => ({ label: label(group, value), value }))

  const visibilityOptions = computed(() => toOptions('option', PLAN_VISIBILITY_OPTIONS))
  const accessStateOptions = computed(() =>
    toOptions(
      'option',
      PLAN_ACCESS_STATE_OPTIONS.filter(
        (option) => plan.value.visibility !== 'PUBLIC' || option !== 'PRIVATE'
      )
    )
  )
  const languageOptions = computed(() => toOptions('language', PLAN_LANGUAGE_OPTIONS))
  const skillLevelOptions = computed(() => toOptions('option', PLAN_SKILL_LEVEL_OPTIONS))
  const volumeBandOptions = computed(() => toOptions('option', PLAN_VOLUME_BAND_OPTIONS))
  const sportOptions = computed(() =>
    PUBLIC_PLAN_SPORTS.map((sport) => ({
      label: label('sport', sport.value),
      value: sport.value
    }))
  )
  const subtypeOptions = computed(() =>
    toOptions('subtype', getSportSubtypeOptions(plan.value.primarySport))
  )
  const selectedWeekIdSet = computed(() => new Set(plan.value.sampleWeekIds || []))
  const selectedCount = computed(() => selectedWeekIdSet.value.size)
  const publicPageUrl = computed(() => {
    const slug = plan.value.slug || slugifyPublicName(plan.value.name || '')
    if (!slug) return undefined
    return buildPublicPlanPath({
      slug,
      name: plan.value.name,
      primarySport: plan.value.primarySport,
      sportSubtype: plan.value.sportSubtype
    })
  })

  function generateSlug() {
    if (!plan.value.slug && plan.value.name) {
      plan.value.slug = slugifyPublicName(plan.value.name)
      return
    }

    plan.value.slug = slugifyPublicName(plan.value.slug || plan.value.name || '')
  }

  function toggleWeek(weekId: string) {
    const current = new Set(plan.value.sampleWeekIds || [])
    if (current.has(weekId)) {
      current.delete(weekId)
    } else {
      current.add(weekId)
    }
    plan.value.sampleWeekIds = [...current]
  }
</script>
