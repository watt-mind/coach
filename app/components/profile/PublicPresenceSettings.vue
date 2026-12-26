<template>
  <div class="space-y-8">
    <section class="space-y-6">
      <UCard :ui="profileSettingsCardUi">
        <template #header>
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('public_coach_profile_title') }}
              </h2>
              <p class="mt-1 text-sm text-muted">
                {{ t('public_coach_profile_desc') }}
              </p>
            </div>
            <USwitch
              v-model="coachProfile.settings.enabled"
              :aria-label="t('public_coach_enable')"
            />
          </div>
        </template>

        <div class="space-y-4">
          <UAlert
            v-if="coachProfile.settings.enabled && !isProfilePublic"
            color="warning"
            variant="soft"
            icon="i-ph-eye-slash-bold"
            :title="t('public_presence_offline_title', 'This page is offline')"
            :description="
              t(
                'public_presence_offline_description',
                'Visitors cannot open it until your profile visibility is Public. Private and Followers Only keep it visible to you alone. This setting applies to both your coach and athlete pages.'
              )
            "
            :actions="[
              {
                label: t('public_presence_offline_action', 'Set visibility to Public'),
                color: 'warning',
                loading: savingVisibility,
                onClick: () => void makeProfilePublic()
              }
            ]"
          />

          <div
            v-if="coachProfile.settings.enabled || setUp.coach"
            class="grid gap-4 sm:grid-cols-2"
          >
            <UFormField :label="t('public_coach_slug')">
              <UInput
                :model-value="coachProfile.settings.slug ?? undefined"
                placeholder="coach-jane"
                class="w-full"
                @update:model-value="coachProfile.settings.slug = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_display_name')">
              <UInput
                :model-value="coachProfile.settings.displayName ?? undefined"
                placeholder="Coach Jane Doe"
                class="w-full"
                @update:model-value="coachProfile.settings.displayName = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_headline')">
              <UInput
                :model-value="coachProfile.settings.headline ?? undefined"
                :placeholder="t('public_headline_placeholder')"
                class="w-full"
                @update:model-value="coachProfile.settings.headline = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_brand')">
              <UInput
                :model-value="coachProfile.settings.coachingBrand ?? undefined"
                placeholder="Summit Endurance"
                class="w-full"
                @update:model-value="coachProfile.settings.coachingBrand = $event ?? null"
              />
            </UFormField>

            <UFormField
              :label="t('public_cta_url')"
              :help="t('public_cta_url_help')"
              :error="coachErrors['settings.ctaUrl']"
            >
              <UInput
                :model-value="coachProfile.settings.ctaUrl ?? undefined"
                placeholder="https://cal.com/coach-jane"
                class="w-full"
                @update:model-value="coachProfile.settings.ctaUrl = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_seo_title')">
              <UInput
                :model-value="coachProfile.settings.seoTitle ?? undefined"
                placeholder="Coach Jane | Endurance Coaching"
                class="w-full"
                @update:model-value="coachProfile.settings.seoTitle = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_seo_description')" class="sm:col-span-2">
              <UTextarea
                :model-value="coachProfile.settings.seoDescription ?? undefined"
                :rows="3"
                class="w-full"
                @update:model-value="coachProfile.settings.seoDescription = $event ?? null"
              />
            </UFormField>
          </div>
          <UButton v-else color="neutral" variant="outline" @click="setUp.coach = true">
            {{ t('public_set_up') }}
          </UButton>

          <div class="flex flex-col gap-3">
            <div class="text-xs text-muted">
              {{ coachPreviewUrl || t('public_url_hint') }}
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <UButton
                :to="coachPreviewUrl"
                variant="outline"
                color="neutral"
                :disabled="!coachPreviewUrl"
                target="_blank"
              >
                {{ t('public_preview') }}
              </UButton>
              <UButton
                :to="coachEditUrl"
                variant="outline"
                color="neutral"
                :disabled="!coachPreviewUrl"
              >
                {{ t('public_edit_page') }}
              </UButton>
              <UButton
                color="primary"
                class="ml-auto"
                :loading="savingCoach"
                @click="
                  () => {
                    void saveCoach()
                  }
                "
              >
                {{ t('public_save_coach') }}
              </UButton>
            </div>
          </div>
        </div>
      </UCard>

      <UCard :ui="profileSettingsCardUi">
        <template #header>
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('public_start_title') }}
              </h2>
              <p class="mt-1 text-sm text-muted">
                {{ t('public_start_desc') }}
              </p>
            </div>
            <USwitch v-model="coachStartPage.enabled" :aria-label="t('public_start_enable')" />
          </div>
        </template>

        <div class="space-y-4">
          <div class="text-xs text-muted">
            {{ coachStartPreviewUrl || t('public_start_url_hint') }}
          </div>

          <div class="flex flex-wrap items-center gap-2">
            <UButton
              :to="coachStartPreviewUrl"
              variant="outline"
              color="neutral"
              :disabled="!coachStartPreviewUrl"
              target="_blank"
            >
              {{ t('public_start_preview') }}
            </UButton>
            <UButton
              :to="coachStartEditUrl"
              variant="outline"
              color="neutral"
              :disabled="!coachStartPreviewUrl"
            >
              {{ t('public_start_edit') }}
            </UButton>
            <UButton
              color="primary"
              class="ml-auto"
              :loading="savingCoachStart"
              @click="
                () => {
                  void saveCoachStartPage()
                }
              "
            >
              {{ t('public_start_save') }}
            </UButton>
          </div>
        </div>
      </UCard>

      <UCard :ui="profileSettingsCardUi">
        <template #header>
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="text-base font-semibold text-highlighted">{{ t('public_join_title') }}</h2>
              <p class="mt-1 text-sm text-muted">
                {{ t('public_join_desc') }}
              </p>
            </div>
            <USwitch v-model="coachJoinPage.enabled" :aria-label="t('public_join_enable')" />
          </div>
        </template>

        <div class="space-y-4">
          <div v-if="coachJoinPage.enabled || setUp.join" class="space-y-4">
            <UFormField :label="t('public_join_headline')">
              <UInput
                :model-value="coachJoinPage.headline ?? undefined"
                :placeholder="t('public_join_headline_placeholder')"
                class="w-full"
                @update:model-value="coachJoinPage.headline = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_join_intro')">
              <UTextarea
                :model-value="coachJoinPage.intro ?? undefined"
                :rows="3"
                class="w-full"
                :placeholder="t('public_join_intro_placeholder')"
                @update:model-value="coachJoinPage.intro = $event ?? null"
              />
            </UFormField>

            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('public_join_cta_label')">
                <UInput
                  :model-value="coachJoinPage.ctaLabel ?? undefined"
                  :placeholder="t('public_join_cta_placeholder')"
                  class="w-full"
                  @update:model-value="coachJoinPage.ctaLabel = $event ?? null"
                />
              </UFormField>

              <UFormField :label="t('public_join_welcome_title')">
                <UInput
                  :model-value="coachJoinPage.welcomeTitle ?? undefined"
                  :placeholder="t('public_join_welcome_title_placeholder')"
                  class="w-full"
                  @update:model-value="coachJoinPage.welcomeTitle = $event ?? null"
                />
              </UFormField>
            </div>

            <UFormField :label="t('public_join_welcome_copy')">
              <PublicRichTextEditor
                v-model="coachJoinPage.welcomeBody"
                :label="t('public_join_welcome_copy')"
                :placeholder="t('public_join_welcome_copy_placeholder')"
              />
            </UFormField>

            <div class="grid gap-4 sm:grid-cols-2">
              <UFormField :label="t('public_join_trust_title')">
                <UInput
                  :model-value="coachJoinPage.trustTitle ?? undefined"
                  :placeholder="t('public_join_trust_title_placeholder')"
                  class="w-full"
                  @update:model-value="coachJoinPage.trustTitle = $event ?? null"
                />
              </UFormField>
              <UFormField :label="t('public_join_trust_note')">
                <UTextarea
                  :model-value="coachJoinPage.trustNote ?? undefined"
                  :rows="3"
                  class="w-full"
                  :placeholder="t('public_join_trust_note_placeholder')"
                  @update:model-value="coachJoinPage.trustNote = $event ?? null"
                />
              </UFormField>
            </div>

            <UFormField :label="t('public_join_fallback_note')">
              <UTextarea
                :model-value="coachJoinPage.unavailableMessage ?? undefined"
                :rows="3"
                class="w-full"
                :placeholder="t('public_join_fallback_note_placeholder')"
                @update:model-value="coachJoinPage.unavailableMessage = $event ?? null"
              />
            </UFormField>

            <div class="divide-y divide-default">
              <div class="text-sm font-semibold text-highlighted">{{ t('public_join_steps') }}</div>
              <div class="text-xs text-muted">{{ t('public_join_steps_default_hint') }}</div>
              <div
                v-for="(step, index) in coachJoinPage.steps"
                :key="step.id"
                class="py-3 first:pt-0 last:pb-0"
              >
                <div class="text-xs font-semibold text-primary">
                  {{ t('public_join_step_number', { number: index + 1 }) }}
                </div>
                <div class="mt-3 grid gap-3">
                  <UInput
                    v-model="step.title"
                    :aria-label="`${t('public_join_step_number', { number: index + 1 })}: ${t('public_join_step_title')}`"
                    :placeholder="t('public_join_step_title')"
                    class="w-full"
                  />
                  <UTextarea
                    v-model="step.description"
                    :aria-label="`${t('public_join_step_number', { number: index + 1 })}: ${t('public_join_step_desc')}`"
                    :rows="2"
                    :placeholder="t('public_join_step_desc')"
                    class="w-full"
                  />
                </div>
              </div>
            </div>

            <div class="divide-y divide-default">
              <div class="flex items-center justify-between gap-3">
                <div>
                  <div class="text-sm font-semibold text-highlighted">
                    {{ t('public_join_faq') }}
                  </div>
                  <div class="text-xs text-muted">
                    {{ t('public_join_faq_desc') }}
                  </div>
                </div>
                <UButton
                  color="neutral"
                  variant="outline"
                  size="sm"
                  @click="
                    () => {
                      void addJoinFaqItem()
                    }
                  "
                >
                  {{ t('public_join_add_question') }}
                </UButton>
              </div>
              <div
                v-for="item in coachJoinPage.faq"
                :key="item.id"
                class="space-y-3 py-3 first:pt-0 last:pb-0"
              >
                <UInput
                  v-model="item.question"
                  :aria-label="t('public_join_question')"
                  :placeholder="t('public_join_question')"
                  class="w-full"
                />
                <PublicRichTextEditor
                  v-model="item.answer"
                  :placeholder="t('public_join_answer_placeholder')"
                />
                <div class="flex justify-end">
                  <UButton
                    color="error"
                    variant="ghost"
                    size="sm"
                    @click="
                      () => {
                        void removeJoinFaqItem(item.id)
                      }
                    "
                  >
                    {{ t('public_remove') }}
                  </UButton>
                </div>
              </div>
            </div>
          </div>
          <UButton v-else color="neutral" variant="outline" @click="setUp.join = true">
            {{ t('public_set_up') }}
          </UButton>

          <div class="flex flex-col gap-3">
            <div class="text-xs text-muted">
              {{ coachJoinPreviewUrl || t('public_join_url_hint') }}
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <UButton
                :to="coachJoinPreviewUrl"
                variant="outline"
                color="neutral"
                :disabled="!coachJoinPreviewUrl"
                target="_blank"
              >
                {{ t('public_join_preview') }}
              </UButton>
              <UButton
                color="primary"
                class="ml-auto"
                :loading="savingCoachJoin"
                @click="
                  () => {
                    void saveCoachJoinPage()
                  }
                "
              >
                {{ t('public_join_save') }}
              </UButton>
            </div>
          </div>
        </div>
      </UCard>

      <UCard :ui="profileSettingsCardUi">
        <template #header>
          <div class="flex items-start justify-between gap-4">
            <div>
              <h2 class="text-base font-semibold text-highlighted">
                {{ t('public_athlete_title') }}
              </h2>
              <p class="mt-1 text-sm text-muted">
                {{ t('public_athlete_desc') }}
              </p>
            </div>
            <USwitch
              v-model="athleteProfile.settings.enabled"
              :aria-label="t('public_athlete_enable')"
            />
          </div>
        </template>

        <div class="space-y-4">
          <UAlert
            v-if="athleteProfile.settings.enabled && !isProfilePublic"
            color="warning"
            variant="soft"
            icon="i-ph-eye-slash-bold"
            :title="t('public_presence_offline_title', 'This page is offline')"
            :description="
              t(
                'public_presence_offline_description',
                'Visitors cannot open it until your profile visibility is Public. Private and Followers Only keep it visible to you alone. This setting applies to both your coach and athlete pages.'
              )
            "
            :actions="[
              {
                label: t('public_presence_offline_action', 'Set visibility to Public'),
                color: 'warning',
                loading: savingVisibility,
                onClick: () => void makeProfilePublic()
              }
            ]"
          />

          <div
            v-if="athleteProfile.settings.enabled || setUp.athlete"
            class="grid gap-4 sm:grid-cols-2"
          >
            <UFormField :label="t('public_athlete_slug')">
              <UInput
                :model-value="athleteProfile.settings.slug ?? undefined"
                placeholder="athlete-jane"
                class="w-full"
                @update:model-value="athleteProfile.settings.slug = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_display_name')">
              <UInput
                :model-value="athleteProfile.settings.displayName ?? undefined"
                placeholder="Jane Doe"
                class="w-full"
                @update:model-value="athleteProfile.settings.displayName = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_headline')">
              <UInput
                :model-value="athleteProfile.settings.headline ?? undefined"
                :placeholder="t('public_athlete_headline_placeholder')"
                class="w-full"
                @update:model-value="athleteProfile.settings.headline = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_seo_title')">
              <UInput
                :model-value="athleteProfile.settings.seoTitle ?? undefined"
                placeholder="Jane Doe | Athlete"
                class="w-full"
                @update:model-value="athleteProfile.settings.seoTitle = $event ?? null"
              />
            </UFormField>

            <UFormField :label="t('public_seo_description')" class="sm:col-span-2">
              <UTextarea
                :model-value="athleteProfile.settings.seoDescription ?? undefined"
                :rows="3"
                class="w-full"
                @update:model-value="athleteProfile.settings.seoDescription = $event ?? null"
              />
            </UFormField>
          </div>
          <UButton v-else color="neutral" variant="outline" @click="setUp.athlete = true">
            {{ t('public_set_up') }}
          </UButton>

          <div class="flex flex-col gap-3">
            <div class="text-xs text-muted">
              {{ athletePreviewUrl || t('public_url_hint') }}
            </div>
            <div class="flex flex-wrap items-center gap-2">
              <UButton
                :to="athletePreviewUrl"
                variant="outline"
                color="neutral"
                :disabled="!athletePreviewUrl"
                target="_blank"
              >
                {{ t('public_preview') }}
              </UButton>
              <UButton
                :to="athleteEditUrl"
                variant="outline"
                color="neutral"
                :disabled="!athletePreviewUrl"
              >
                {{ t('public_edit_page') }}
              </UButton>
              <UButton
                color="primary"
                class="ml-auto"
                :loading="savingAthlete"
                @click="
                  () => {
                    void saveAthlete()
                  }
                "
              >
                {{ t('public_save_athlete') }}
              </UButton>
            </div>
          </div>
        </div>
      </UCard>
    </section>

    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div>
          <h2 class="text-base font-semibold text-highlighted">{{ t('public_how_title') }}</h2>
          <p class="mt-1 text-sm text-muted">
            {{ t('public_how_desc') }}
          </p>
        </div>
      </template>

      <div class="grid gap-4 md:grid-cols-3">
        <div class="">
          <div class="text-xs font-semibold text-primary">
            {{ t('public_how_step1') }}
          </div>
          <p class="mt-2 text-sm text-muted">
            {{ t('public_how_step1_desc') }}
          </p>
        </div>
        <div class="">
          <div class="text-xs font-semibold text-primary">
            {{ t('public_how_step2') }}
          </div>
          <p class="mt-2 text-sm text-muted">
            {{ t('public_how_step2_desc') }}
          </p>
        </div>
        <div class="">
          <div class="text-xs font-semibold text-primary">
            {{ t('public_how_step3') }}
          </div>
          <p class="mt-2 text-sm text-muted">
            {{ t('public_how_step3_desc') }}
          </p>
        </div>
      </div>
    </UCard>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    buildDefaultAthletePublicProfile,
    buildDefaultCoachPublicProfile,
    buildPublicAthletePath,
    buildPublicCoachHomePath,
    buildPublicCoachJoinPath,
    buildPublicCoachStartPath,
    buildPublicCoachPath
  } from '#shared/public-presence'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'
  import {
    collectDraftProfileUrls,
    formatPublicPresenceApiError,
    getFirstValidationMessage,
    validatePublicPresenceSettings
  } from '~/utils/publicPresenceValidation'
  import PublicRichTextEditor from '~/components/public/PublicRichTextEditor.vue'

  const { serverText } = useServerMessage()

  const toast = useToast()
  const { t } = useTranslate('profile')
  const { t: tCommon } = useTranslate('common')
  const validationText = (key: string) => tCommon.value(key)
  const emit = defineEmits<{ 'visibility-changed': [visibility: 'Public'] }>()

  const coachProfile = ref(buildDefaultCoachPublicProfile())
  const athleteProfile = ref(buildDefaultAthletePublicProfile())
  const savingCoach = ref(false)
  const savingCoachStart = ref(false)
  const savingCoachJoin = ref(false)
  const savingAthlete = ref(false)
  /** Pages that are off show their fields only when asked. */
  const setUp = reactive({ coach: false, join: false, athlete: false })
  const attemptedCoachSave = ref(false)
  const attemptedAthleteSave = ref(false)
  const coachJoinPage = ref(structuredClone(buildDefaultCoachPublicProfile().joinPage))
  const coachStartPage = ref(structuredClone(buildDefaultCoachPublicProfile().startPage))

  const { data: coachData, refresh: refreshCoach } = await useFetch('/api/profile/public/coach', {
    key: 'public-presence-coach'
  })
  const { data: coachJoinData, refresh: refreshCoachJoin } = await useFetch(
    '/api/profile/public/coach/join',
    {
      key: 'public-presence-coach-join'
    }
  )
  const { data: coachStartData, refresh: refreshCoachStart } = await useFetch(
    '/api/profile/public/coach/start',
    {
      key: 'public-presence-coach-start'
    }
  )
  const { data: athleteData, refresh: refreshAthlete } = await useFetch(
    '/api/profile/public/athlete',
    {
      key: 'public-presence-athlete'
    }
  )

  const coachHydrated = ref(false)
  const coachJoinHydrated = ref(false)
  const coachStartHydrated = ref(false)
  const athleteHydrated = ref(false)

  function applyCoachProfileFromServer() {
    if ((coachData.value as any)?.profile) {
      coachProfile.value = structuredClone((coachData.value as any).profile)
      attemptedCoachSave.value = false
    }
  }

  function applyCoachJoinFromServer() {
    if ((coachJoinData.value as any)?.joinPage) {
      coachJoinPage.value = structuredClone((coachJoinData.value as any).joinPage)
    }
  }

  function applyCoachStartFromServer() {
    if ((coachStartData.value as any)?.startPage) {
      coachStartPage.value = structuredClone((coachStartData.value as any).startPage)
    }
  }

  function applyAthleteProfileFromServer() {
    if ((athleteData.value as any)?.profile) {
      athleteProfile.value = structuredClone((athleteData.value as any).profile)
      attemptedAthleteSave.value = false
    }
  }

  watch(
    coachData,
    () => {
      if (!coachHydrated.value && (coachData.value as any)?.profile) {
        applyCoachProfileFromServer()
        coachHydrated.value = true
      }
    },
    { immediate: true }
  )

  watch(
    coachJoinData,
    () => {
      if (!coachJoinHydrated.value && (coachJoinData.value as any)?.joinPage) {
        applyCoachJoinFromServer()
        coachJoinHydrated.value = true
      }
    },
    { immediate: true }
  )

  watch(
    coachStartData,
    () => {
      if (!coachStartHydrated.value && (coachStartData.value as any)?.startPage) {
        applyCoachStartFromServer()
        coachStartHydrated.value = true
      }
    },
    { immediate: true }
  )

  watch(
    athleteData,
    () => {
      if (!athleteHydrated.value && (athleteData.value as any)?.profile) {
        applyAthleteProfileFromServer()
        athleteHydrated.value = true
      }
    },
    { immediate: true }
  )

  const storedCoachUrls = computed(() => collectDraftProfileUrls((coachData.value as any)?.profile))
  const storedAthleteUrls = computed(() =>
    collectDraftProfileUrls((athleteData.value as any)?.profile)
  )

  const coachErrors = computed(() =>
    attemptedCoachSave.value
      ? validatePublicPresenceSettings(
          coachProfile.value,
          'coach',
          validationText,
          storedCoachUrls.value
        )
      : {}
  )
  const athleteErrors = computed(() =>
    attemptedAthleteSave.value
      ? validatePublicPresenceSettings(
          athleteProfile.value,
          'athlete',
          validationText,
          storedAthleteUrls.value
        )
      : {}
  )

  const coachPreviewUrl = computed(() => buildPublicCoachPath(coachProfile.value.settings.slug))
  const athletePreviewUrl = computed(() =>
    buildPublicAthletePath(athleteProfile.value.settings.slug)
  )
  const coachEditUrl = computed(() =>
    coachPreviewUrl.value ? `${coachPreviewUrl.value}?edit=1` : undefined
  )
  const coachJoinPreviewUrl = computed(() =>
    buildPublicCoachJoinPath(coachProfile.value.settings.slug)
  )
  const coachStartPreviewUrl = computed(() =>
    buildPublicCoachStartPath(coachProfile.value.settings.slug)
  )
  const coachStartEditUrl = computed(() =>
    coachStartPreviewUrl.value ? `${coachStartPreviewUrl.value}?edit=1` : undefined
  )
  const athleteEditUrl = computed(() =>
    athletePreviewUrl.value ? `${athletePreviewUrl.value}?edit=1` : undefined
  )

  // Account-wide, so both drafts carry the same value.
  const isProfilePublic = computed(() => coachProfile.value.settings.visibility === 'Public')
  const savingVisibility = ref(false)

  async function makeProfilePublic() {
    savingVisibility.value = true
    try {
      await $fetch<any, string & {}>('/api/profile', {
        method: 'PATCH',
        body: { visibility: 'Public' }
      })
      // Set in place: reloading the drafts would drop unsaved edits.
      coachProfile.value.settings.visibility = 'Public'
      athleteProfile.value.settings.visibility = 'Public'
      emit('visibility-changed', 'Public')
    } catch (error: any) {
      toast.add({
        title: t.value('public_presence_visibility_error', 'Could not change visibility'),
        description: serverText(formatPublicPresenceApiError(error, '')),
        color: 'error'
      })
    } finally {
      savingVisibility.value = false
    }
  }

  function makeId(prefix: string) {
    return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
  }

  function addJoinFaqItem() {
    coachJoinPage.value.faq.push({
      id: makeId('coach-join-faq'),
      question: '',
      answer: ''
    })
  }

  function removeJoinFaqItem(id: string) {
    coachJoinPage.value.faq = coachJoinPage.value.faq.filter((item: any) => item.id !== id)
  }

  async function saveCoach() {
    attemptedCoachSave.value = true
    if (Object.keys(coachErrors.value).length) {
      toast.add({
        title: t.value('public_toast_check_form'),
        description: getFirstValidationMessage(coachErrors.value, validationText),
        color: 'warning'
      })
      return
    }

    savingCoach.value = true
    try {
      await $fetch<any, string & {}>('/api/profile/public/coach', {
        method: 'PATCH',
        body: coachProfile.value
      })
      await refreshCoach()
      applyCoachProfileFromServer()
      attemptedCoachSave.value = false
      toast.add({
        title: t.value('public_toast_coach_saved'),
        description: t.value('public_toast_coach_saved_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('public_toast_save_failed'),
        description: serverText(
          formatPublicPresenceApiError(error, t.value('public_toast_coach_failed_desc'))
        ),
        color: 'error'
      })
    } finally {
      savingCoach.value = false
    }
  }

  async function saveAthlete() {
    attemptedAthleteSave.value = true
    if (Object.keys(athleteErrors.value).length) {
      toast.add({
        title: t.value('public_toast_check_form'),
        description: getFirstValidationMessage(athleteErrors.value, validationText),
        color: 'warning'
      })
      return
    }

    savingAthlete.value = true
    try {
      await $fetch<any, string & {}>('/api/profile/public/athlete', {
        method: 'PATCH',
        body: athleteProfile.value
      })
      await refreshAthlete()
      applyAthleteProfileFromServer()
      attemptedAthleteSave.value = false
      toast.add({
        title: t.value('public_toast_athlete_saved'),
        description: t.value('public_toast_athlete_saved_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('public_toast_save_failed'),
        description: serverText(
          formatPublicPresenceApiError(error, t.value('public_toast_athlete_failed_desc'))
        ),
        color: 'error'
      })
    } finally {
      savingAthlete.value = false
    }
  }

  async function saveCoachJoinPage() {
    savingCoachJoin.value = true
    try {
      await $fetch<any, string & {}>('/api/profile/public/coach/join', {
        method: 'PATCH',
        body: coachJoinPage.value
      })
      await Promise.all([refreshCoachJoin(), refreshCoach()])
      applyCoachJoinFromServer()
      applyCoachProfileFromServer()
      toast.add({
        title: t.value('public_toast_join_saved'),
        description: t.value('public_toast_join_saved_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('public_toast_save_failed'),
        description: serverText(
          formatPublicPresenceApiError(error, t.value('public_toast_join_failed_desc'))
        ),
        color: 'error'
      })
    } finally {
      savingCoachJoin.value = false
    }
  }

  async function saveCoachStartPage() {
    savingCoachStart.value = true
    try {
      await $fetch<any, string & {}>('/api/profile/public/coach/start', {
        method: 'PATCH',
        body: coachStartPage.value
      })
      await Promise.all([refreshCoachStart(), refreshCoach()])
      applyCoachStartFromServer()
      applyCoachProfileFromServer()
      toast.add({
        title: t.value('public_toast_start_saved'),
        description: t.value('public_toast_start_saved_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('public_toast_save_failed'),
        description: serverText(
          formatPublicPresenceApiError(error, t.value('public_toast_start_failed_desc'))
        ),
        color: 'error'
      })
    } finally {
      savingCoachStart.value = false
    }
  }
</script>
