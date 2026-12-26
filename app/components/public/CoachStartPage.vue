<template>
  <div v-if="pending" class="public-wrap space-y-6 py-10">
    <USkeleton class="h-72 rounded-xl" />
    <USkeleton class="h-96 rounded-xl" />
  </div>

  <PublicPageMissing
    v-else-if="!startExperience"
    :title="t('start_not_found_title')"
    :text="t('start_not_found_desc')"
  />

  <!-- While editing, the page stays readable beside the editor. -->
  <div v-else :class="ownerMode ? 'xl:pe-160' : ''">
    <PublicOwnerBar v-if="viewer?.isOwner" :editing="ownerMode" :path="route.path" />

    <div class="@container">
      <PublicPageHero
        show-name
        :title="pageTitle"
        :name="startExperience.coach.name"
        :avatar="startExperience.coach.image"
        :details="startExperience.coach.brand || startExperience.coach.headline"
        :lead="startExperience.startPage.settings.intro || t('start_default_intro')"
        :cover-url="heroImageUrl"
        :cover-alt="startExperience.startPage.settings.heroImageAlt || startExperience.coach.name"
      >
        <div class="mt-8 flex flex-wrap gap-3">
          <UButton v-if="isConnected" to="/coaching/team" size="xl" class="public-action">
            {{ t('start_connected_action') }}
          </UButton>
          <UButton
            v-else
            size="xl"
            class="public-action"
            @click="
              () => {
                void scrollToForm()
              }
            "
          >
            {{ pendingRequest ? t('start_pending_view') : goToFormLabel }}
          </UButton>
          <UButton
            v-if="!session"
            :to="loginUrl"
            color="neutral"
            variant="outline"
            size="xl"
            class="public-action"
          >
            {{ t('log_in_instead') }}
          </UButton>
          <UButton
            v-else-if="startExperience.coach.profileUrl"
            :to="startExperience.coach.profileUrl"
            color="neutral"
            variant="outline"
            size="xl"
            class="public-action"
          >
            {{ t('view_coach_page') }}
          </UButton>
        </div>

        <p
          v-if="viewer?.hasActiveCoach && !isConnected && !ownerMode"
          class="mt-6 max-w-[56ch] border-l-2 border-warning pl-4 text-toned"
        >
          {{ t('start_already_connected', { names: viewer.activeCoachNames.join(', ') }) }}
        </p>

        <div
          v-if="submissionComplete && !ownerMode"
          role="status"
          class="mt-6 max-w-[56ch] rounded-xl border border-primary p-5"
        >
          <p class="text-lg font-semibold text-highlighted">
            {{ startExperience.startPage.settings.successTitle || t('toast_request_sent') }}
          </p>
          <p class="mt-1 text-toned">
            {{ startExperience.startPage.settings.successMessage || t('success_message') }}
          </p>
        </div>
        <div
          v-else-if="pendingRequest"
          role="status"
          class="mt-6 max-w-[56ch] rounded-xl border border-primary p-5"
        >
          <p class="text-lg font-semibold text-highlighted">{{ t('start_pending_title') }}</p>
          <p class="mt-1 text-toned">{{ pendingText }}</p>
        </div>
      </PublicPageHero>

      <div
        v-for="(section, index) in visibleSections"
        :id="section.type === 'intakeForm' ? 'coach-start-form' : undefined"
        :key="section.id"
        class="scroll-mt-16"
        :class="index % 2 ? 'bg-default' : 'bg-canvas'"
      >
        <p
          v-if="ownerMode"
          class="public-wrap border-t-2 border-dashed border-primary pt-2 text-sm font-medium text-primary"
        >
          {{ formatSectionLabel(section.type) }}
        </p>

        <PublicPageSection
          v-if="section.type === 'intro'"
          :title="sectionTitle(section, 'welcome')"
          :intro="section.intro"
        >
          <PublicRichText
            v-if="startExperience.startPage.introBody || ownerMode"
            :text="startExperience.startPage.introBody || t('start_default_intro_body')"
          />
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'expectations'"
          wide
          :eyebrow="section.content?.eyebrow"
          :title="sectionTitle(section, 'what_happens_next')"
          :intro="section.intro"
        >
          <PublicStepList :steps="steps" />
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'proof'"
          :eyebrow="section.content?.eyebrow"
          :title="sectionTitle(section, 'why_submit')"
          :intro="section.intro"
        >
          <div class="space-y-10">
            <PublicRichText
              :text="
                section.content?.body ||
                startExperience.startPage.trustNote ||
                t('start_default_trust_note')
              "
            />
            <PublicCoachProof :proof="startExperience.proof" />
          </div>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'pricing'"
          wide
          :title="sectionTitle(section, 'pricing_title')"
          :intro="section.intro || section.content?.note"
        >
          <ul v-if="section.content?.offers?.length" class="grid gap-6 @4xl:grid-cols-3">
            <li
              v-for="offer in section.content.offers"
              :key="offer.id"
              class="flex flex-col items-start rounded-xl border bg-default p-4 break-words sm:p-6"
              :class="offer.highlighted ? 'border-primary' : 'border-default'"
            >
              <div class="flex w-full flex-wrap items-center justify-between gap-2">
                <h3 class="min-w-0 text-xl font-semibold text-highlighted">{{ offer.name }}</h3>
                <UBadge v-if="offer.highlighted" variant="soft">{{ t('featured') }}</UBadge>
              </div>
              <p class="mt-4 flex flex-wrap items-baseline gap-x-2">
                <span class="text-4xl font-semibold tracking-tight text-highlighted">{{
                  offer.priceLabel
                }}</span>
                <span v-if="offer.billingLabel" class="text-muted">{{ offer.billingLabel }}</span>
              </p>
              <p v-if="offer.summary" class="mt-4 text-muted">{{ offer.summary }}</p>
              <PublicLineList
                v-if="offer.features?.length"
                :items="offer.features"
                class="mt-4 w-full"
              />
              <div class="mt-auto pt-6">
                <UButton
                  v-if="safeOfferCtaUrl(offer.ctaUrl)"
                  :href="safeOfferCtaUrl(offer.ctaUrl)!"
                  target="_blank"
                  rel="noopener noreferrer"
                  color="neutral"
                  variant="outline"
                  size="xl"
                  class="public-action"
                >
                  {{ offer.ctaLabel || t('learn_more') }}
                </UButton>
                <UButton
                  v-else
                  color="neutral"
                  variant="outline"
                  size="xl"
                  class="public-action"
                  @click="
                    () => {
                      void scrollToForm()
                    }
                  "
                >
                  {{ offer.ctaLabel || t('request_this') }}
                </UButton>
              </div>
            </li>
          </ul>
          <p v-else class="text-muted">
            {{ t('offer_placeholder_name') }}
          </p>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'noCommitment'"
          :title="sectionTitle(section, 'no_commitment_title')"
          :intro="section.intro || ownerHint('no_commitment_intro')"
        >
          <PublicRichText
            v-if="noCommitmentBody(section) || ownerMode"
            :text="noCommitmentBody(section) || t('empty_section')"
          />
          <PublicLineList
            v-if="noCommitmentBullets(section).length"
            :items="noCommitmentBullets(section)"
            class="mt-6"
          />
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'faq'"
          :title="sectionTitle(section, 'faq')"
          :intro="section.intro"
        >
          <PublicFaqList
            :items="
              startExperience.startPage.faq?.length
                ? startExperience.startPage.faq
                : [{ question: t('faq_placeholder_question'), answer: t('faq_placeholder_answer') }]
            "
          />
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'intakeForm' && isConnected && !ownerMode"
          :title="t('start_connected_title')"
          :intro="t('start_connected_desc')"
        >
          <UButton to="/coaching/team" size="xl" class="public-action">
            {{ t('start_connected_action') }}
          </UButton>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'intakeForm' && pendingRequest && !changingRequest"
          :title="t('start_pending_title')"
          :intro="pendingText"
        >
          <UButton
            size="xl"
            color="neutral"
            variant="outline"
            class="public-action"
            @click="changeRequest"
          >
            {{ t('start_pending_change') }}
          </UButton>
        </PublicPageSection>

        <PublicPageSection
          v-else-if="section.type === 'intakeForm'"
          :title="
            section.headline ||
            section.title ||
            defaultText('coach-start-form', 'title', startExperience.startPage.form?.title) ||
            t('request_coaching')
          "
          :intro="
            section.intro ||
            defaultText('coach-start-form', 'intro', startExperience.startPage.form?.intro) ||
            t('start_default_form_intro')
          "
        >
          <div class="space-y-6 rounded-xl border border-default bg-default p-5 @2xl:p-8">
            <p v-if="pendingRequest" class="border-l-2 border-warning pl-4 text-toned">
              {{ t('start_pending_replace', { date: pendingDate }) }}
            </p>
            <UFormField
              v-for="field in formFields"
              :key="field.id"
              :label="fieldText(field, 'label')"
              :required="field.required"
              :error="attemptedSubmit ? formValidationErrors[field.id] : undefined"
              :help="field.helpText || undefined"
              :ui="{ label: 'text-base' }"
            >
              <UTextarea
                v-if="field.type === 'longText'"
                v-model="formAnswers[field.id]"
                :rows="4"
                size="xl"
                :placeholder="fieldText(field, 'placeholder') || ''"
                class="w-full"
              />
              <USelect
                v-else-if="field.type === 'singleSelect' || field.type === 'yesNo'"
                v-model="formAnswers[field.id]"
                :items="fieldItems(field)"
                size="xl"
                :placeholder="fieldText(field, 'placeholder') || t('choose_option')"
                class="min-h-11 w-full"
              />
              <UInput
                v-else
                v-model="formAnswers[field.id]"
                size="xl"
                :placeholder="fieldText(field, 'placeholder') || ''"
                class="w-full"
                :ui="{ base: 'min-h-11' }"
              />
            </UFormField>

            <p v-if="!formFields.length && ownerMode" class="text-muted">{{ t('intake_empty') }}</p>

            <p v-if="viewer?.isOwner && !ownerMode" class="text-muted">{{ t('start_own_page') }}</p>

            <div v-else-if="!ownerMode" class="flex flex-wrap gap-3">
              <UButton
                v-if="pendingRequest"
                color="neutral"
                variant="outline"
                size="xl"
                class="public-action"
                :disabled="submitting"
                @click="keepRequest"
              >
                {{ tCommon('common_cancel') }}
              </UButton>
              <UButton
                size="xl"
                class="public-action"
                :loading="submitting"
                @click="
                  () => {
                    void submitRequest()
                  }
                "
              >
                {{ pendingRequest ? t('start_pending_replace_action') : submitButtonLabel }}
              </UButton>
              <UButton
                v-if="!session"
                :to="loginUrl"
                color="neutral"
                variant="outline"
                size="xl"
                class="public-action"
              >
                {{ t('log_in_instead') }}
              </UButton>
            </div>
          </div>
        </PublicPageSection>

        <PublicClosingBand
          v-else-if="section.type === 'footerCta'"
          :title="sectionTitle(section, 'footer_title')"
          :intro="section.intro || ownerHint('footer_intro')"
        >
          <UButton v-if="isConnected" to="/coaching/team" size="xl" class="public-action">
            {{ t('start_connected_action') }}
          </UButton>
          <UButton
            v-else
            size="xl"
            class="public-action"
            @click="
              () => {
                void scrollToForm()
              }
            "
          >
            {{
              pendingRequest
                ? t('start_pending_view')
                : section.content?.buttonLabel || goToFormLabel
            }}
          </UButton>
        </PublicClosingBand>
      </div>
    </div>

    <CoachStartPageEditorRail
      v-if="viewer?.isOwner && editableStartPage"
      v-model:start-page="editableStartPage"
      :open="ownerMode"
      :saving="saving"
      :uploading="uploadingHero"
      :validation-errors="validationErrors"
      @close="closeEditMode"
      @save="saveStartPage"
      @upload-hero="handleStartHeroUpload"
    />
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    coachDefaultBullet,
    coachDefaultText,
    isDefaultAccountStep
  } from '~/utils/coachDefaultText'
  import {
    collectDraftProfileUrls,
    formatPublicPresenceApiError,
    getFirstValidationMessage,
    validateCoachStartPageDraft
  } from '~/utils/publicPresenceValidation'
  import { toSafeLinkUrl } from '../../../shared/safe-url'
  import PublicClosingBand from './PublicClosingBand.vue'
  import PublicCoachProof from './PublicCoachProof.vue'
  import PublicFaqList from './PublicFaqList.vue'
  import PublicLineList from './PublicLineList.vue'
  import PublicOwnerBar from './PublicOwnerBar.vue'
  import PublicPageHero from './PublicPageHero.vue'
  import PublicPageMissing from './PublicPageMissing.vue'
  import PublicPageSection from './PublicPageSection.vue'
  import PublicRichText from './PublicRichText.vue'
  import PublicStepList from './PublicStepList.vue'
  const CoachStartPageEditorRail = defineAsyncComponent(
    () => import('./CoachStartPageEditorRail.vue')
  )

  const { serverError, serverText } = useServerMessage()

  const { t } = useTranslate('public-coach')
  const { t: tCommon } = useTranslate('common')
  const validationText = (key: string) => tCommon.value(key)
  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const { data: session } = useAuth()
  const slug = computed(() => route.params.slug as string)
  const publicEndpoint = computed(() => `/api/public/coaches/${slug.value}/start`)
  const privateEndpoint = '/api/profile/public/coach/start'
  const callbackUrl = computed(() => `/coach/${slug.value}/start?resume=1`)
  const signupUrl = computed(() => `/join?callbackUrl=${encodeURIComponent(callbackUrl.value)}`)
  const loginUrl = computed(() => `/login?callbackUrl=${encodeURIComponent(callbackUrl.value)}`)
  const pendingRequestCookie = useCookie<any | null>('coach_start_request', {
    sameSite: 'lax',
    maxAge: 60 * 30
  })

  const {
    data,
    pending,
    error: publicError,
    refresh
  } = await useFetch(publicEndpoint, {
    key: () => `coach-start-${slug.value}`
  })

  if (import.meta.server && !(data.value as any)?.start) {
    const event = useRequestEvent()
    if (event) setResponseStatus(event, publicError.value?.statusCode ?? 404)
  }

  const startExperience = computed(() => {
    const value = (data.value as any)?.start || null
    if (!value) return null
    if (ownerMode.value && editableStartPage.value) {
      return {
        ...value,
        startPage: editableStartPage.value
      }
    }
    return value
  })
  const defaultHeadline = computed(() => {
    const coach = startExperience.value?.coach?.headlineName
    return coach ? t.value('start_default_headline', { coach }) : t.value('start_eyebrow')
  })
  const pageTitle = computed(
    () => startExperience.value?.startPage?.settings?.headline || defaultHeadline.value
  )
  const viewer = computed(
    () => (data.value as any)?.viewer || { isOwner: false, isAuthenticated: false }
  )
  const ownerMode = computed(() => viewer.value?.isOwner && route.query.edit === '1')
  const isConnected = computed(() => Boolean(viewer.value?.isConnected))
  const { formatDate } = useFormat()
  /** The athlete's request that the coach has not answered yet. */
  const pendingRequest = computed<{ sentAt: string; answers: any[] } | null>(() =>
    ownerMode.value ? null : viewer.value?.pendingRequest || null
  )
  const pendingDate = computed(() =>
    pendingRequest.value ? formatDate(pendingRequest.value.sentAt) : ''
  )
  const pendingText = computed(() => t.value('start_pending_desc', { date: pendingDate.value }))
  const changingRequest = ref(false)
  const editableStartPage = ref<any>(null)
  const attemptedSave = ref(false)
  const saving = ref(false)
  const submitting = ref(false)
  const attemptedSubmit = ref(false)
  const uploadingHero = ref(false)
  const resumeHandled = ref(false)
  const submissionComplete = ref(route.query.submitted === '1')
  const formAnswers = ref<Record<string, any>>({})
  let draftRequest = 0

  watch(
    () => ownerMode.value,
    async (isOwnerMode) => {
      const request = ++draftRequest
      if (!isOwnerMode) {
        editableStartPage.value = startExperience.value
          ? structuredClone(startExperience.value.startPage)
          : null
        return
      }

      // The public copy leaves out hidden sections, so saving it would erase their content.
      editableStartPage.value = null
      // The session cookie is not forwarded from the server render.
      if (import.meta.server) return
      try {
        const response = await $fetch<any, string & {}>(privateEndpoint)
        if (request !== draftRequest) return
        editableStartPage.value = structuredClone((response as any).startPage)
        storedStartPageUrls.value = collectDraftProfileUrls((response as any).startPage)
      } catch (error: any) {
        if (request !== draftRequest) return
        toast.add({
          title: t.value('toast_load_title'),
          description: serverText(formatPublicPresenceApiError(error, t.value('toast_load_desc'))),
          color: 'error'
        })
      }
    },
    { immediate: true }
  )

  watch(
    () => (data.value as any)?.start,
    (value) => {
      if (ownerMode.value) return
      editableStartPage.value = value ? structuredClone(value.startPage) : null
    },
    { immediate: true }
  )

  const visibleSections = computed(() =>
    [...(startExperience.value?.startPage?.sections || [])]
      .filter((section: any) => section.enabled && section.type !== 'hero')
      .filter((section: any) => ownerMode.value || hasContent(section))
      .sort((a: any, b: any) => a.order - b.order)
  )

  useSeoMeta({
    title: () => (startExperience.value ? pageTitle.value : t.value('start_not_found_title')),
    description: () =>
      startExperience.value?.startPage?.settings?.intro || t.value('start_default_intro')
  })

  const heroImageUrl = computed(
    () =>
      startExperience.value?.startPage?.settings?.heroImageUrl ||
      startExperience.value?.coach?.coverImageUrl ||
      ''
  )
  const safeOfferCtaUrl = (url: unknown) => toSafeLinkUrl(url)
  const storedStartPageUrls = ref<Set<string>>(new Set())

  const validationErrors = computed(() =>
    attemptedSave.value && editableStartPage.value
      ? validateCoachStartPageDraft(
          editableStartPage.value,
          validationText,
          storedStartPageUrls.value
        )
      : {}
  )

  const submitButtonLabel = computed(() =>
    session.value
      ? startExperience.value?.startPage?.settings?.submitLabel || t.value('submit_request')
      : startExperience.value?.startPage?.settings?.loginLabel || t.value('continue_to_account')
  )

  // Buttons that only lead to the form on this page.
  const goToFormLabel = computed(() => {
    const { submitLabel, loginLabel } = startExperience.value?.startPage?.settings || {}
    return (session.value ? submitLabel : loginLabel) || t.value('request_coaching')
  })

  const formValidationErrors = computed(() => {
    const errors: Record<string, string> = {}
    const fields = startExperience.value?.startPage?.form?.fields || []
    for (const field of fields) {
      if (!field.required) continue
      const answer = formAnswers.value[field.id]
      const hasValue =
        typeof answer === 'boolean' ? true : typeof answer === 'string' && Boolean(answer.trim())
      if (!hasValue) {
        errors[field.id] = tCommon.value('validation_required')
      }
    }
    return errors
  })

  // Display only: what is saved and submitted stays as the coach has it.
  function defaultText(id: string, field: string, text?: string | null) {
    return coachDefaultText(t.value, id, field, text)
  }

  function fieldText(field: any, key: 'label' | 'placeholder') {
    return defaultText(field.id, key, field[key]) || undefined
  }

  async function saveStartPage() {
    if (!editableStartPage.value) return
    attemptedSave.value = true
    if (Object.keys(validationErrors.value).length) {
      toast.add({
        title: t.value('toast_check_form'),
        description: getFirstValidationMessage(validationErrors.value, validationText),
        color: 'warning'
      })
      return
    }
    saving.value = true
    try {
      await $fetch<any, string & {}>(privateEndpoint, {
        method: 'PATCH',
        body: editableStartPage.value
      })
      attemptedSave.value = false
      await refresh()
      toast.add({
        title: t.value('toast_saved_title'),
        description: t.value('toast_saved_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('toast_save_failed'),
        description: serverText(
          formatPublicPresenceApiError(error, t.value('toast_save_failed_desc'))
        ),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  async function handleStartHeroUpload(file: File) {
    uploadingHero.value = true
    try {
      const formData = new FormData()
      formData.append('file', file)
      const result = await $fetch<any, string & {}>('/api/storage/upload', {
        method: 'POST',
        body: formData
      })
      if (!editableStartPage.value?.settings) {
        editableStartPage.value.settings = {}
      }
      editableStartPage.value.settings.heroImageUrl = (result as any).url
      editableStartPage.value.settings.heroImageAlt =
        editableStartPage.value.settings.heroImageAlt || startExperience.value?.coach?.name || ''
      toast.add({
        title: t.value('toast_hero_title'),
        description: t.value('toast_hero_desc'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('toast_upload_failed'),
        description: serverError(error) || t.value('toast_upload_failed_desc'),
        color: 'error'
      })
    } finally {
      uploadingHero.value = false
    }
  }

  function closeEditMode() {
    router.push(route.path)
  }

  function scrollToForm() {
    if (!import.meta.client) return
    document
      .getElementById('coach-start-form')
      ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  function answersById(answers: any[] | null | undefined) {
    return Object.fromEntries((answers || []).map((answer) => [answer.fieldId, answer.answer]))
  }

  function changeRequest() {
    formAnswers.value = answersById(pendingRequest.value?.answers)
    attemptedSubmit.value = false
    changingRequest.value = true
  }

  function keepRequest() {
    changingRequest.value = false
    attemptedSubmit.value = false
  }

  /** Answers written without knowing of the waiting request: shown, not sent. */
  async function offerReplacement() {
    pendingRequestCookie.value = null
    changingRequest.value = true
    toast.add({
      title: t.value('start_pending_title'),
      description: t.value('start_pending_replace', { date: pendingDate.value }),
      color: 'warning'
    })
    await nextTick()
    scrollToForm()
  }

  function serialiseAnswers() {
    const fields = startExperience.value?.startPage?.form?.fields || []
    return fields.map((field: any) => ({
      fieldId: field.id,
      label: field.label,
      type: field.type,
      answer: formAnswers.value[field.id] ?? null
    }))
  }

  async function submitRequest() {
    if (ownerMode.value || !startExperience.value || isConnected.value) return

    attemptedSubmit.value = true
    if (Object.keys(formValidationErrors.value).length) {
      await nextTick()
      document.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      return
    }

    const answers = serialiseAnswers()

    if (!session.value) {
      pendingRequestCookie.value = {
        slug: slug.value,
        answers
      }
      await navigateTo(signupUrl.value)
      return
    }

    submitting.value = true
    try {
      await $fetch<any, string & {}>(`/api/public/coaches/${slug.value}/start/request`, {
        method: 'POST',
        body: {
          answers,
          replacePending: Boolean(pendingRequest.value && changingRequest.value)
        }
      })
      pendingRequestCookie.value = null
      submissionComplete.value = true
      changingRequest.value = false
      await refresh()
      toast.add({
        title: t.value('toast_request_sent'),
        description:
          startExperience.value.startPage.settings.successMessage || t.value('success_message'),
        color: 'success'
      })
      await router.replace({ query: { submitted: '1' } })
    } catch (error: any) {
      // Connected or requested since the page was loaded: show that instead of the form.
      if (error?.statusCode === 409) {
        pendingRequestCookie.value = null
        await refresh()
        if (pendingRequest.value) {
          await offerReplacement()
          return
        }
      }
      toast.add({
        title: t.value('toast_request_failed'),
        description: serverText(
          formatPublicPresenceApiError(error, t.value('toast_request_failed_desc'))
        ),
        color: 'error'
      })
    } finally {
      submitting.value = false
    }
  }

  watchEffect(() => {
    if (!import.meta.client) return
    const savedRequest = pendingRequestCookie.value
    if (
      session.value &&
      route.query.resume === '1' &&
      savedRequest?.slug === slug.value &&
      !submitting.value &&
      !resumeHandled.value &&
      !submissionComplete.value
    ) {
      resumeHandled.value = true
      formAnswers.value = answersById(savedRequest.answers)
      if (pendingRequest.value) void offerReplacement()
      else void submitRequest()
    }
  })

  function formatSectionLabel(type: string) {
    return (
      (
        {
          intro: t.value('label_intro'),
          expectations: t.value('label_expectations'),
          proof: t.value('label_proof'),
          pricing: t.value('label_pricing'),
          noCommitment: t.value('label_no_commitment'),
          faq: t.value('faq'),
          intakeForm: t.value('label_intake'),
          footerCta: t.value('label_footer')
        } as Record<string, string>
      )[type] || type
    )
  }

  const steps = computed(() =>
    (startExperience.value?.startPage?.steps || [])
      // A signed-in visitor has an account already
      .filter((step: any) => !session.value || !isDefaultAccountStep(step))
      .map((step: any) => ({
        id: step.id,
        title: defaultText(step.id, 'title', step.title),
        description: defaultText(step.id, 'description', step.description)
      }))
  )
  const formFields = computed(() => startExperience.value?.startPage?.form?.fields || [])

  function sectionTitle(section: any, fallbackKey: string) {
    return section.headline || section.title || t.value(fallbackKey)
  }

  /** Advice for the owner in place of a text they have not written. Visitors never see it. */
  function ownerHint(key: string) {
    return ownerMode.value ? t.value(key) : null
  }

  function noCommitmentBody(section: any) {
    return defaultText(
      'no-commitment',
      'body',
      section.content?.body || startExperience.value?.startPage?.noCommitmentBody
    )
  }

  function noCommitmentBullets(section: any): string[] {
    const bullets = section.content?.bullets?.length
      ? section.content.bullets
      : startExperience.value?.startPage?.noCommitmentBullets || []
    return bullets.map((bullet: string) => coachDefaultBullet(t.value, bullet))
  }

  /** The owner sees every switched-on section, visitors only those with something in them. */
  function hasContent(section: any): boolean {
    switch (section.type) {
      case 'intro':
        return Boolean(
          startExperience.value?.startPage?.introBody || section.headline || section.intro
        )
      case 'expectations':
        return steps.value.length > 0
      case 'pricing':
        return Boolean(section.content?.offers?.length)
      case 'noCommitment':
        return Boolean(noCommitmentBody(section) || noCommitmentBullets(section).length)
      case 'faq':
        return Boolean(startExperience.value?.startPage?.faq?.length)
      default:
        return true
    }
  }

  function fieldItems(field: any) {
    return field.type === 'yesNo'
      ? [
          { label: t.value('yes'), value: 'yes' },
          { label: t.value('no'), value: 'no' }
        ]
      : (field.options || []).map((option: any) => ({
          label: defaultText(`${field.id}-${option.id}`, 'label', option.label),
          value: option.value
        }))
  }
</script>
