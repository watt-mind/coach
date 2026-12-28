<template>
  <USlideover
    :open="open"
    :title="t(role === 'coach' ? 'pp_edit_coach_page' : 'pp_edit_athlete_page')"
    side="right"
    :modal="false"
    :overlay="false"
    :dismissible="false"
    :ui="{ content: 'w-full sm:max-w-160' }"
    @update:open="emit('close')"
  >
    <template #content>
      <div class="flex h-full min-h-0 flex-col">
        <div class="border-b border-default px-5 py-4">
          <div class="flex items-center justify-between gap-3">
            <div>
              <h3 class="text-lg font-semibold text-highlighted">
                {{ t(role === 'coach' ? 'pp_edit_coach_page' : 'pp_edit_athlete_page') }}
              </h3>
              <p class="mt-1 text-sm text-muted">
                {{ t('pp_editor_subtitle') }}
              </p>
            </div>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              color="neutral"
              variant="ghost"
              icon="i-ph-x-bold"
              @click="
                () => {
                  void emit('close')
                }
              "
            />
          </div>
        </div>

        <div :inert="saving" class="flex-1 overflow-y-auto px-5 py-5">
          <div class="grid gap-8 sm:grid-cols-[210px_minmax(0,1fr)] sm:gap-6">
            <aside class="min-w-0">
              <div class="flex items-baseline justify-between gap-3">
                <h4 class="text-sm font-semibold text-highlighted">{{ t('pp_sections') }}</h4>
                <span class="text-xs text-muted">{{
                  t('pp_visible_count', { count: enabledSectionCount })
                }}</span>
              </div>
              <p class="mt-1 text-sm text-muted">
                {{ t('pp_sections_hint') }}
              </p>

              <button
                type="button"
                class="mt-4 flex min-h-11 w-full items-center gap-2 rounded-lg border px-3 py-2 text-left"
                :class="sectionButtonClass(heroSection?.id)"
                :aria-pressed="heroSection?.id === selectedSectionId"
                @click="
                  () => {
                    void selectSection(heroSection?.id)
                  }
                "
              >
                <span class="min-w-0 flex-1">
                  <span class="block text-sm font-medium text-highlighted">
                    {{ t('pp_sec_hero') }}
                  </span>
                  <span class="block text-xs text-muted">{{ t('pp_required_section') }}</span>
                </span>
                <UIcon name="i-ph-lock-simple-bold" class="size-4 shrink-0 text-muted" />
              </button>

              <draggable
                v-model="reorderableSections"
                item-key="id"
                handle=".drag-handle"
                class="mt-2 space-y-2"
                data-reorder-list
              >
                <template #item="{ element, index }">
                  <div
                    class="flex min-h-11 items-center gap-2 rounded-lg border ps-2 pe-3"
                    :class="sectionButtonClass(element.id)"
                  >
                    <UIcon
                      name="i-ph-dots-six-vertical-bold"
                      class="drag-handle size-5 shrink-0 cursor-move text-muted"
                    />
                    <button
                      type="button"
                      class="min-w-0 flex-1 self-stretch py-2 text-left text-sm font-medium text-highlighted"
                      :aria-pressed="element.id === selectedSectionId"
                      @click="
                        () => {
                          void selectSection(element.id)
                        }
                      "
                    >
                      {{ formatSectionLabel(element.type) }}
                    </button>
                    <UiReorderButtons
                      :index="index"
                      :length="reorderableSections.length"
                      :label="formatSectionLabel(element.type)"
                      @move="reorderableSections = moveItem(reorderableSections, index, $event)"
                    />
                    <USwitch
                      v-model="element.enabled"
                      :aria-label="`${formatSectionLabel(element.type)}: ${t('pp_visible_on_page')}`"
                    />
                  </div>
                </template>
              </draggable>
            </aside>

            <section class="@container min-w-0">
              <div>
                <div class="flex items-start justify-between gap-3">
                  <h4 class="min-w-0 text-lg font-semibold break-words text-highlighted">
                    {{ selectedSectionTitle }}
                  </h4>
                  <UBadge v-if="selectedSection?.enabled === false" color="warning" variant="soft">
                    {{ t('section_hidden') }}
                  </UBadge>
                </div>
                <p class="mt-1 text-sm text-muted">{{ selectedSectionHelp }}</p>

                <div
                  v-if="selectedSection && selectedSection.type !== 'hero'"
                  class="mt-5 grid gap-4 @md:grid-cols-2"
                >
                  <UFormField :label="t('pp_section_headline')">
                    <UInput
                      v-model="selectedSection.headline"
                      class="w-full"
                      :placeholder="t('pp_section_headline_placeholder')"
                    />
                  </UFormField>
                  <UFormField :label="t('pp_intro_copy')">
                    <UInput
                      v-model="selectedSection.intro"
                      class="w-full"
                      :placeholder="t('pp_intro_copy_placeholder')"
                    />
                  </UFormField>
                </div>

                <div class="mt-6 space-y-6">
                  <template v-if="selectedSection?.type === 'hero'">
                    <div class="grid gap-4 @md:grid-cols-2">
                      <UFormField :label="t('pp_display_name')">
                        <UInput v-model="profile.settings.displayName" class="w-full" />
                      </UFormField>
                      <UFormField :label="t('pp_headline')">
                        <UInput v-model="profile.settings.headline" class="w-full" />
                      </UFormField>
                      <UFormField :label="t('pp_location')">
                        <UInput v-model="profile.settings.location" class="w-full" />
                      </UFormField>
                      <UFormField
                        :label="t('pp_website')"
                        :error="fieldError('settings.websiteUrl')"
                      >
                        <UInput v-model="profile.settings.websiteUrl" class="w-full" />
                      </UFormField>
                      <UFormField v-if="role === 'coach'" :label="t('pp_brand')">
                        <UInput v-model="profile.settings.coachingBrand" class="w-full" />
                      </UFormField>
                      <UFormField
                        v-if="role === 'coach'"
                        :label="t('pp_primary_cta_url')"
                        :error="fieldError('settings.ctaUrl')"
                      >
                        <UInput
                          v-model="profile.settings.ctaUrl"
                          class="w-full"
                          :placeholder="t('pp_cta_url_placeholder')"
                        />
                      </UFormField>
                      <UFormField v-if="role === 'athlete'" :label="t('pp_focus_sports')">
                        <UTextarea
                          v-model="focusSportsText"
                          :rows="3"
                          class="w-full"
                          :placeholder="t('pp_focus_sports_placeholder')"
                        />
                      </UFormField>
                    </div>

                    <UFormField
                      :label="t('pp_cover_image')"
                      :error="coverUrlInputError || undefined"
                    >
                      <div class="space-y-4">
                        <div
                          v-if="coverImage"
                          class="overflow-hidden rounded-lg border border-default"
                        >
                          <img
                            :src="coverImage.url"
                            :alt="coverImage.alt || t('pp_cover_image')"
                            class="h-48 w-full object-cover"
                          />
                        </div>
                        <div
                          v-else
                          class="rounded-lg border border-dashed border-default bg-muted px-5 py-8 text-sm text-muted"
                        >
                          {{ t('pp_cover_empty') }}
                        </div>
                        <div class="grid gap-3 @md:grid-cols-[minmax(0,1fr)_auto]">
                          <UInput
                            v-model="coverUrlInput"
                            placeholder="https://example.com/cover.jpg"
                            class="w-full"
                          />
                          <div class="flex flex-wrap gap-2">
                            <UButton
                              color="neutral"
                              variant="soft"
                              @click="
                                () => {
                                  void setCoverFromUrl()
                                }
                              "
                              >{{ t('pp_use_url') }}</UButton
                            >
                            <label class="relative inline-flex">
                              <input
                                class="peer sr-only"
                                type="file"
                                accept="image/*"
                                @change="onCoverUpload"
                              />
                              <span
                                class="inline-flex rounded-md peer-focus-visible:ring-2 peer-focus-visible:ring-primary"
                              >
                                <UButton
                                  as="span"
                                  class="cursor-pointer"
                                  color="neutral"
                                  variant="outline"
                                  :loading="uploading"
                                  >{{ t('pp_upload_cover') }}</UButton
                                >
                              </span>
                            </label>
                            <UButton
                              v-if="coverImage"
                              color="error"
                              variant="ghost"
                              @click="
                                () => {
                                  void removeCover()
                                }
                              "
                            >
                              {{ t('pp_remove') }}
                            </UButton>
                          </div>
                        </div>
                        <UFormField v-if="coverImage" :label="t('pp_cover_alt_text')">
                          <UInput v-model="coverImage.alt" class="w-full" />
                        </UFormField>
                      </div>
                    </UFormField>
                  </template>

                  <template
                    v-else-if="
                      selectedSection?.type === 'about' || selectedSection?.type === 'story'
                    "
                  >
                    <UFormField
                      :label="role === 'coach' ? t('pp_about_philosophy') : t('pp_story')"
                    >
                      <PublicRichTextEditor
                        v-model="profile.settings.bio"
                        :label="role === 'coach' ? t('pp_about_philosophy') : t('pp_story')"
                        :placeholder="
                          role === 'coach'
                            ? t('pp_bio_coach_placeholder')
                            : t('pp_bio_athlete_placeholder')
                        "
                      />
                    </UFormField>
                  </template>

                  <template v-else-if="selectedSection?.type === 'credibility'">
                    <div class="grid gap-4 @md:grid-cols-2">
                      <UFormField :label="t('pp_section_label')">
                        <UInput
                          v-model="credibilityContent.eyebrow"
                          class="w-full"
                          :placeholder="t('pp_proof_points')"
                        />
                      </UFormField>
                      <UFormField :label="t('pp_spotlight_title_label')">
                        <UInput
                          v-model="credibilityContent.spotlightTitle"
                          class="w-full"
                          :placeholder="t('pp_spotlight_title_placeholder')"
                        />
                      </UFormField>
                    </div>
                    <UFormField :label="t('pp_spotlight_note')">
                      <PublicRichTextEditor
                        v-model="credibilityContent.spotlightBody"
                        :label="t('pp_spotlight_note')"
                        :placeholder="t('pp_spotlight_note_placeholder')"
                      />
                    </UFormField>
                    <div class="grid gap-4 @md:grid-cols-2">
                      <UFormField :label="t('specialties')">
                        <UTextarea
                          v-model="specialtiesText"
                          :rows="4"
                          class="w-full"
                          :placeholder="t('pp_specialties_search_placeholder')"
                        />
                      </UFormField>
                      <UFormField :label="t('credentials')">
                        <UTextarea
                          v-model="credentialsText"
                          :rows="4"
                          class="w-full"
                          :placeholder="t('pp_credentials_placeholder')"
                        />
                      </UFormField>
                    </div>
                    <UFormField :label="t('pp_trust_bullets')">
                      <UTextarea
                        v-model="credibilityTrustBulletsText"
                        :rows="4"
                        class="w-full"
                        :placeholder="t('pp_trust_bullets_placeholder')"
                      />
                    </UFormField>
                    <div class="grid gap-3 @md:grid-cols-2">
                      <label
                        class="flex items-center justify-between gap-3 rounded-lg border border-default px-4 py-3 text-sm"
                      >
                        <span class="font-medium text-highlighted">{{
                          t('pp_show_spotlight')
                        }}</span>
                        <USwitch v-model="credibilityContent.showSpotlight" />
                      </label>
                      <label
                        class="flex items-center justify-between gap-3 rounded-lg border border-default px-4 py-3 text-sm"
                      >
                        <span class="font-medium text-highlighted">{{
                          t('pp_show_specialties')
                        }}</span>
                        <USwitch v-model="credibilityContent.showSpecialties" />
                      </label>
                      <label
                        class="flex items-center justify-between gap-3 rounded-lg border border-default px-4 py-3 text-sm"
                      >
                        <span class="font-medium text-highlighted">{{
                          t('pp_show_credentials')
                        }}</span>
                        <USwitch v-model="credibilityContent.showCredentials" />
                      </label>
                      <label
                        class="flex items-center justify-between gap-3 rounded-lg border border-default px-4 py-3 text-sm"
                      >
                        <span class="font-medium text-highlighted">{{
                          t('pp_show_social_proof')
                        }}</span>
                        <USwitch v-model="credibilityContent.showSocialProof" />
                      </label>
                    </div>
                    <div
                      class="rounded-lg border border-default bg-muted px-4 py-3 text-sm text-muted"
                    >
                      {{ t('pp_credibility_tip') }}
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'specialties'">
                    <UFormField :label="t('specialties')">
                      <UTextarea
                        v-model="specialtiesText"
                        :rows="4"
                        class="w-full"
                        :placeholder="t('pp_specialties_placeholder')"
                      />
                    </UFormField>
                  </template>

                  <template v-else-if="selectedSection?.type === 'credentials'">
                    <UFormField :label="t('credentials')">
                      <UTextarea
                        v-model="credentialsText"
                        :rows="4"
                        class="w-full"
                        :placeholder="t('pp_credentials_example')"
                      />
                    </UFormField>
                  </template>

                  <template v-else-if="selectedSection?.type === 'faq'">
                    <div class="flex items-center justify-between gap-3">
                      <div class="text-sm text-muted">
                        {{ t('pp_faq_editor_hint') }}
                      </div>
                      <UButton
                        color="neutral"
                        variant="soft"
                        size="sm"
                        @click="
                          () => {
                            void addFaqItem()
                          }
                        "
                      >
                        {{ t('pp_add_question') }}
                      </UButton>
                    </div>
                    <div class="space-y-3">
                      <div
                        v-for="item in faqContent.items"
                        :key="item.id"
                        class="space-y-3 rounded-lg border border-default p-4"
                      >
                        <UInput
                          v-model="item.question"
                          :aria-label="t('pp_question')"
                          :placeholder="t('pp_question')"
                          class="w-full"
                        />
                        <PublicRichTextEditor
                          v-model="item.answer"
                          :placeholder="t('pp_answer_placeholder')"
                        />
                        <div class="flex justify-end">
                          <UButton
                            color="error"
                            variant="ghost"
                            size="sm"
                            @click="
                              () => {
                                void removeFaqItem(item.id)
                              }
                            "
                          >
                            {{ t('pp_remove') }}
                          </UButton>
                        </div>
                      </div>
                      <div
                        v-if="!faqContent.items.length"
                        class="rounded-lg border border-dashed border-default bg-muted px-4 py-8 text-center text-sm text-muted"
                      >
                        {{ t('pp_faq_editor_empty') }}
                      </div>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'testimonials'">
                    <div class="flex items-center justify-between gap-3">
                      <div class="text-sm text-muted">{{ t('pp_testimonials_tip') }}</div>
                      <UButton
                        color="neutral"
                        variant="soft"
                        size="sm"
                        @click="
                          () => {
                            void addTestimonial()
                          }
                        "
                      >
                        {{ t('pp_add_testimonial') }}
                      </UButton>
                    </div>
                    <div class="space-y-3">
                      <div
                        v-for="testimonial in profile.testimonials"
                        :key="testimonial.id"
                        class="space-y-3 rounded-lg border border-default p-4"
                      >
                        <div class="grid gap-3 @md:grid-cols-2">
                          <UInput
                            v-model="testimonial.authorName"
                            :aria-label="t('pp_author_name')"
                            :placeholder="t('pp_author_name')"
                            class="w-full"
                          />
                          <UInput
                            v-model="testimonial.authorRole"
                            :aria-label="t('pp_author_role')"
                            :placeholder="t('pp_author_role')"
                            class="w-full"
                          />
                        </div>
                        <UTextarea
                          v-model="testimonial.quote"
                          :aria-label="t('pp_quote_placeholder')"
                          :rows="3"
                          class="w-full"
                          :placeholder="t('pp_quote_placeholder')"
                        />
                        <div class="flex justify-end">
                          <UButton
                            color="error"
                            variant="ghost"
                            size="sm"
                            @click="
                              () => {
                                void removeTestimonial(testimonial.id)
                              }
                            "
                          >
                            {{ t('pp_remove') }}
                          </UButton>
                        </div>
                      </div>
                      <div
                        v-if="!profile.testimonials.length"
                        class="rounded-lg border border-dashed border-default bg-muted px-4 py-8 text-center text-sm text-muted"
                      >
                        {{ t('pp_testimonials_editor_empty') }}
                      </div>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'gallery'">
                    <div class="space-y-4">
                      <UFormField
                        :label="t('pp_gallery_url')"
                        :error="galleryUrlInputError || undefined"
                      >
                        <div class="grid gap-3 @md:grid-cols-[minmax(0,1fr)_auto]">
                          <UInput
                            v-model="galleryUrlInput"
                            placeholder="https://example.com/gallery.jpg"
                            class="w-full"
                          />
                          <div class="flex flex-wrap gap-2">
                            <UButton
                              color="neutral"
                              variant="soft"
                              @click="
                                () => {
                                  void addGalleryFromUrl()
                                }
                              "
                              >{{ t('pp_add_image') }}</UButton
                            >
                            <label class="relative inline-flex">
                              <input
                                class="peer sr-only"
                                type="file"
                                accept="image/*"
                                @change="onGalleryUpload"
                              />
                              <span
                                class="inline-flex rounded-md peer-focus-visible:ring-2 peer-focus-visible:ring-primary"
                              >
                                <UButton
                                  as="span"
                                  class="cursor-pointer"
                                  color="neutral"
                                  variant="outline"
                                  :loading="uploading"
                                  >{{ t('pp_upload_image') }}</UButton
                                >
                              </span>
                            </label>
                          </div>
                        </div>
                      </UFormField>

                      <draggable
                        v-model="galleryMediaModel"
                        item-key="id"
                        handle=".drag-handle"
                        class="space-y-3"
                        data-reorder-list
                      >
                        <template #item="{ element, index }">
                          <div class="rounded-lg border border-default p-3">
                            <div class="flex items-start gap-3">
                              <UIcon
                                name="i-ph-list-bold"
                                class="drag-handle mt-1 h-5 w-5 cursor-move text-muted"
                              />
                              <img
                                :src="element.url"
                                :alt="element.alt || t('pp_gallery_image_alt')"
                                class="h-20 w-20 rounded-lg object-cover"
                              />
                              <div class="min-w-0 flex-1 space-y-3">
                                <div class="grid gap-3 @md:grid-cols-2">
                                  <UInput
                                    v-model="element.alt"
                                    :aria-label="t('pp_alt_text')"
                                    :placeholder="t('pp_alt_text')"
                                    class="w-full"
                                  />
                                  <UInput
                                    v-model="element.caption"
                                    :aria-label="t('pp_caption')"
                                    :placeholder="t('pp_caption')"
                                    class="w-full"
                                  />
                                </div>
                                <div class="text-xs text-muted">
                                  {{ t('pp_image_order', { number: index + 1 }) }}
                                </div>
                              </div>
                              <UiReorderButtons
                                :index="index"
                                :length="galleryMediaModel.length"
                                :label="element.alt || t('pp_image_order', { number: index + 1 })"
                                @move="
                                  galleryMediaModel = moveItem(galleryMediaModel, index, $event)
                                "
                              />
                              <UButton
                                :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                                color="error"
                                variant="ghost"
                                icon="i-ph-trash-bold"
                                @click="
                                  () => {
                                    void removeMedia(element.id)
                                  }
                                "
                              />
                            </div>
                          </div>
                        </template>
                      </draggable>

                      <div
                        v-if="!galleryImages.length"
                        class="rounded-lg border border-dashed border-default bg-muted px-4 py-8 text-center text-sm text-muted"
                      >
                        {{ t('pp_gallery_editor_empty') }}
                      </div>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'videoIntro'">
                    <div class="space-y-4">
                      <UFormField
                        :label="t('pp_youtube_url')"
                        :error="fieldError(videoIntroFieldPath)"
                      >
                        <UInput
                          v-model="videoIntroContent.videoUrl"
                          class="w-full"
                          placeholder="https://www.youtube.com/watch?v=..."
                          @blur="normalizeVideoIntroUrl"
                        />
                      </UFormField>
                      <UFormField :label="t('pp_caption')">
                        <UTextarea
                          v-model="videoIntroContent.caption"
                          :rows="3"
                          class="w-full"
                          :placeholder="t('pp_video_caption_placeholder')"
                        />
                      </UFormField>
                      <div
                        v-if="videoIntroEmbedUrl"
                        class="overflow-hidden rounded-lg border border-default bg-black"
                      >
                        <div class="aspect-video w-full">
                          <iframe
                            :src="videoIntroEmbedUrl"
                            :title="t('pp_video_preview_title')"
                            class="h-full w-full"
                            allow="
                              accelerometer;
                              autoplay;
                              clipboard-write;
                              encrypted-media;
                              gyroscope;
                              picture-in-picture;
                              web-share;
                            "
                            allowfullscreen
                          />
                        </div>
                      </div>
                      <div
                        v-else
                        class="rounded-lg border border-dashed border-default bg-muted px-4 py-8 text-center text-sm text-muted"
                      >
                        {{ t('pp_video_editor_empty') }}
                      </div>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'featuredPlans'">
                    <div class="space-y-4">
                      <div
                        class="rounded-lg border border-default bg-muted px-4 py-3 text-sm text-muted"
                      >
                        {{ t('pp_featured_editor_hint') }}
                      </div>

                      <UFormField :label="t('pp_search_plans')">
                        <UInput
                          v-model="planSearchQuery"
                          class="w-full"
                          :placeholder="t('pp_search_plans_placeholder')"
                        />
                      </UFormField>

                      <div class="space-y-3">
                        <div class="text-sm font-semibold text-highlighted">
                          {{ t('pp_featured_on_page') }}
                        </div>
                        <draggable
                          v-model="featuredPlanConfigsModel"
                          item-key="planId"
                          handle=".drag-handle"
                          class="space-y-3"
                          data-reorder-list
                        >
                          <template #item="{ element, index }">
                            <div class="rounded-lg border border-primary/20 bg-primary/5 p-4">
                              <div class="flex items-start gap-3">
                                <UIcon
                                  name="i-ph-list-bold"
                                  class="drag-handle mt-1 h-5 w-5 cursor-move text-muted"
                                />
                                <div class="min-w-0 flex-1 space-y-4">
                                  <div
                                    class="flex flex-col gap-3 @md:flex-row @md:items-start @md:justify-between"
                                  >
                                    <div class="min-w-0 space-y-2">
                                      <div class="flex flex-wrap gap-2">
                                        <UBadge color="primary" variant="soft" size="sm">{{
                                          t('featured')
                                        }}</UBadge>
                                        <UBadge color="neutral" variant="soft" size="sm">
                                          {{
                                            enumLabel(planById(element.planId)?.primarySport) ||
                                            t('pp_plan')
                                          }}
                                        </UBadge>
                                      </div>
                                      <div class="text-base font-semibold text-highlighted">
                                        {{
                                          planById(element.planId)?.name || t('pp_selected_plan')
                                        }}
                                      </div>
                                      <div class="text-sm text-muted">
                                        {{
                                          planById(element.planId)?.publicHeadline ||
                                          planById(element.planId)?.publicDescription ||
                                          t('pp_no_public_summary')
                                        }}
                                      </div>
                                    </div>
                                    <div class="flex gap-2">
                                      <UiReorderButtons
                                        :index="index"
                                        :length="featuredPlanConfigsModel.length"
                                        :label="
                                          planById(element.planId)?.name || t('pp_selected_plan')
                                        "
                                        @move="
                                          featuredPlanConfigsModel = moveItem(
                                            featuredPlanConfigsModel,
                                            index,
                                            $event
                                          )
                                        "
                                      />
                                      <UButton
                                        color="neutral"
                                        variant="outline"
                                        size="sm"
                                        @click="
                                          () => {
                                            peekPlan(planById(element.planId))
                                          }
                                        "
                                      >
                                        {{ t('pp_peek') }}
                                      </UButton>
                                      <UButton
                                        color="error"
                                        variant="ghost"
                                        size="sm"
                                        @click="
                                          () => {
                                            void removeFeaturedPlan(element.planId)
                                          }
                                        "
                                      >
                                        {{ t('pp_remove') }}
                                      </UButton>
                                    </div>
                                  </div>

                                  <div class="grid gap-4 @md:grid-cols-[220px_minmax(0,1fr)]">
                                    <UFormField :label="t('pp_highlighted_week')">
                                      <USelect
                                        v-model="element.highlightWeekId"
                                        :items="sampleWeekOptions(planById(element.planId))"
                                        class="w-full"
                                      />
                                    </UFormField>
                                    <div class="space-y-2">
                                      <div class="text-sm font-medium text-highlighted">
                                        {{ t('pp_coach_note') }}
                                      </div>
                                      <PublicRichTextEditor
                                        v-model="element.coachNote"
                                        :label="t('pp_coach_note')"
                                        :placeholder="t('pp_coach_note_placeholder')"
                                      />
                                    </div>
                                  </div>
                                </div>
                              </div>
                            </div>
                          </template>
                        </draggable>

                        <div
                          v-if="!featuredPlanConfigs.length"
                          class="rounded-lg border border-dashed border-default bg-muted px-4 py-8 text-center text-sm text-muted"
                        >
                          {{ t('pp_featured_editor_empty') }}
                        </div>
                      </div>

                      <div class="space-y-3">
                        <div class="text-sm font-semibold text-highlighted">
                          {{ t('pp_browse_public_plans') }}
                        </div>
                        <div v-if="filteredAvailablePlans.length" class="space-y-3">
                          <div
                            v-for="plan in filteredAvailablePlans"
                            :key="plan.id"
                            class="rounded-lg border border-default bg-default p-4"
                          >
                            <div
                              class="flex flex-col gap-3 @md:flex-row @md:items-start @md:justify-between"
                            >
                              <div class="min-w-0 space-y-2">
                                <div class="flex flex-wrap gap-2">
                                  <UBadge
                                    :color="isPlanFeatured(plan.id) ? 'primary' : 'neutral'"
                                    variant="soft"
                                    size="sm"
                                  >
                                    {{
                                      isPlanFeatured(plan.id) ? t('pp_selected') : t('pp_available')
                                    }}
                                  </UBadge>
                                  <UBadge color="neutral" variant="soft" size="sm">
                                    {{ enumLabel(plan.primarySport) || t('pp_plan') }}
                                  </UBadge>
                                </div>
                                <div class="text-base font-semibold text-highlighted">
                                  {{ plan.name }}
                                </div>
                                <div class="text-sm text-muted">
                                  {{
                                    plan.publicHeadline ||
                                    plan.publicDescription ||
                                    t('pp_no_public_summary')
                                  }}
                                </div>
                                <div class="flex flex-wrap gap-3 text-xs text-muted">
                                  <span>{{
                                    plan.lengthWeeks
                                      ? t('pp_weeks_count', { count: plan.lengthWeeks })
                                      : t('pp_flexible_weeks')
                                  }}</span>
                                  <span>{{
                                    plan.daysPerWeek
                                      ? t('pp_days_per_week', { count: plan.daysPerWeek })
                                      : t('pp_flexible_rhythm')
                                  }}</span>
                                  <span>{{
                                    enumLabel(plan.skillLevel) || t('pp_all_levels')
                                  }}</span>
                                </div>
                              </div>
                              <div class="flex gap-2">
                                <UButton
                                  color="neutral"
                                  variant="outline"
                                  size="sm"
                                  @click="
                                    () => {
                                      void peekPlan(plan)
                                    }
                                  "
                                >
                                  {{ t('pp_peek') }}
                                </UButton>
                                <UButton
                                  :color="isPlanFeatured(plan.id) ? 'neutral' : 'primary'"
                                  :variant="isPlanFeatured(plan.id) ? 'soft' : 'solid'"
                                  size="sm"
                                  @click="
                                    () => {
                                      void toggleFeaturedPlan(plan)
                                    }
                                  "
                                >
                                  {{ isPlanFeatured(plan.id) ? t('pp_selected') : t('pp_feature') }}
                                </UButton>
                              </div>
                            </div>
                          </div>
                        </div>
                        <div
                          v-else
                          class="rounded-lg border border-dashed border-default bg-default px-4 py-8 text-center text-sm text-muted"
                        >
                          {{ t('pp_no_plans_match') }}
                        </div>
                      </div>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'allPlans'">
                    <div
                      class="rounded-lg border border-default bg-muted px-4 py-4 text-sm leading-6 text-muted"
                    >
                      {{ t('pp_all_plans_editor_hint') }}
                    </div>
                  </template>

                  <template
                    v-else-if="
                      selectedSection?.type === 'socials' || selectedSection?.type === 'links'
                    "
                  >
                    <div class="space-y-3">
                      <UFormField :label="t('pp_website_label')">
                        <UInput
                          v-model="socialSectionContent.websiteLabel"
                          class="w-full"
                          :placeholder="t('pp_website')"
                        />
                      </UFormField>
                      <UFormField
                        :label="t('pp_website')"
                        :error="fieldError('settings.websiteUrl')"
                      >
                        <UInput v-model="profile.settings.websiteUrl" class="w-full" />
                      </UFormField>
                      <div class="flex items-center justify-between gap-3">
                        <div class="text-sm text-muted">
                          {{ t('pp_links_editor_hint') }}
                        </div>
                        <UButton
                          color="neutral"
                          variant="soft"
                          size="sm"
                          @click="
                            () => {
                              void addSocialLink()
                            }
                          "
                          >{{ t('pp_add_link') }}</UButton
                        >
                      </div>
                      <div
                        v-for="(link, index) in profile.settings.socialLinks"
                        :key="socialLinkKey(link)"
                        class="grid gap-3 @md:grid-cols-[180px_minmax(0,1fr)_auto]"
                      >
                        <UInput
                          v-model="link.label"
                          :aria-label="t('pp_label')"
                          placeholder="Instagram"
                          class="w-full"
                        />
                        <UFormField :error="fieldError(`settings.socialLinks.${index}.url`)">
                          <UInput
                            v-model="link.url"
                            :aria-label="t('pp_link')"
                            placeholder="https://instagram.com/..."
                            class="w-full"
                          />
                        </UFormField>
                        <UButton
                          :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                          color="error"
                          variant="ghost"
                          icon="i-ph-trash-bold"
                          @click="
                            () => {
                              removeSocialLink(Number(index))
                            }
                          "
                        />
                      </div>
                      <div
                        v-if="!profile.settings.socialLinks.length && !profile.settings.websiteUrl"
                        class="rounded-lg border border-dashed border-default bg-muted px-4 py-8 text-center text-sm text-muted"
                      >
                        {{ t('pp_links_editor_empty') }}
                      </div>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'footerCta'">
                    <div class="space-y-3">
                      <UFormField
                        :label="t('pp_primary_cta_url')"
                        :error="fieldError('settings.ctaUrl')"
                      >
                        <UInput
                          v-model="profile.settings.ctaUrl"
                          class="w-full"
                          :placeholder="t('pp_cta_url_placeholder')"
                        />
                      </UFormField>
                      <UFormField :label="t('pp_button_label')">
                        <UInput
                          v-model="footerCtaContent.buttonLabel"
                          class="w-full"
                          :placeholder="t('pp_work_with_me')"
                        />
                      </UFormField>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'contact'">
                    <div class="space-y-4">
                      <div class="flex items-center justify-between gap-3">
                        <div class="text-sm text-muted">
                          {{ t('pp_contact_editor_hint') }}
                        </div>
                        <UButton
                          color="neutral"
                          variant="soft"
                          size="sm"
                          @click="
                            () => {
                              void addContactMethod()
                            }
                          "
                        >
                          {{ t('pp_add_method') }}
                        </UButton>
                      </div>

                      <div class="space-y-3">
                        <div
                          v-for="method in contactContent.methods"
                          :key="method.id"
                          class="rounded-lg border border-default p-4"
                        >
                          <div
                            class="grid gap-3 @md:grid-cols-[140px_minmax(0,180px)_minmax(0,1fr)_auto]"
                          >
                            <USelect
                              v-model="method.type"
                              :aria-label="$t({ key: 'editor_type', ns: 'a11y' })"
                              :items="[
                                { label: t('pp_link'), value: 'link' },
                                { label: t('pp_email'), value: 'email' },
                                { label: t('pp_phone'), value: 'phone' }
                              ]"
                              class="w-full"
                            />
                            <UInput
                              v-model="method.label"
                              :aria-label="t('pp_label')"
                              :placeholder="t('pp_label')"
                              class="w-full"
                            />
                            <UFormField :error="fieldError(contactMethodFieldPath(method.id))">
                              <UInput
                                v-model="method.value"
                                :aria-label="t('pp_value')"
                                :placeholder="
                                  method.type === 'phone'
                                    ? '+36 20 123 4567'
                                    : method.type === 'email'
                                      ? 'coach@example.com'
                                      : 'https://cal.com/coach'
                                "
                                class="w-full"
                              />
                            </UFormField>
                            <UButton
                              :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                              color="error"
                              variant="ghost"
                              icon="i-ph-trash-bold"
                              @click="
                                () => {
                                  void removeContactMethod(method.id)
                                }
                              "
                            />
                          </div>
                        </div>
                      </div>

                      <div
                        v-if="!contactContent.methods.length"
                        class="rounded-lg border border-dashed border-default bg-muted px-4 py-8 text-center text-sm text-muted"
                      >
                        {{ t('pp_contact_editor_empty') }}
                      </div>

                      <div class="rounded-lg border border-default bg-muted p-4">
                        <div class="flex items-center justify-between gap-3">
                          <div>
                            <div class="text-sm font-semibold text-highlighted">
                              {{ t('pp_contact_form') }}
                            </div>
                            <div class="text-xs text-muted">
                              {{ t('pp_contact_form_note') }}
                            </div>
                          </div>
                          <USwitch
                            v-model="contactContent.formEnabled"
                            :aria-label="t('pp_contact_form')"
                          />
                        </div>

                        <div
                          v-if="contactContent.formEnabled"
                          class="mt-4 grid gap-4 @md:grid-cols-2"
                        >
                          <UFormField :label="t('pp_form_title')">
                            <UInput
                              v-model="contactContent.formTitle"
                              class="w-full"
                              :placeholder="t('pp_send_a_message')"
                            />
                          </UFormField>
                          <UFormField :label="t('pp_submit_label')">
                            <UInput
                              v-model="contactContent.submitLabel"
                              class="w-full"
                              :placeholder="t('pp_send_message')"
                            />
                          </UFormField>
                          <UFormField :label="t('pp_form_intro')" class="@md:col-span-2">
                            <UTextarea
                              v-model="contactContent.formIntro"
                              :rows="3"
                              class="w-full"
                              :placeholder="t('pp_contact_intro_placeholder')"
                            />
                          </UFormField>
                        </div>
                      </div>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'highlights'">
                    <div class="flex items-center justify-between gap-3">
                      <div class="text-sm text-muted">
                        {{ t('pp_highlights_editor_hint') }}
                      </div>
                      <UButton
                        color="neutral"
                        variant="soft"
                        size="sm"
                        @click="
                          () => {
                            void addHighlight()
                          }
                        "
                        >{{ t('pp_add_highlight') }}</UButton
                      >
                    </div>
                    <div class="space-y-3">
                      <div
                        v-for="highlight in profile.highlights"
                        :key="highlight.id"
                        class="space-y-3 rounded-lg border border-default p-4"
                      >
                        <div class="grid gap-3 @md:grid-cols-2">
                          <UInput
                            v-model="highlight.title"
                            :aria-label="t('pp_title')"
                            :placeholder="t('pp_title')"
                            class="w-full"
                          />
                          <UInput
                            v-model="highlight.value"
                            :aria-label="t('pp_value')"
                            :placeholder="t('pp_value')"
                            class="w-full"
                          />
                        </div>
                        <UTextarea
                          v-model="highlight.description"
                          :aria-label="t('pp_short_context')"
                          :rows="2"
                          :placeholder="t('pp_short_context')"
                          class="w-full"
                        />
                        <div class="flex justify-end">
                          <UButton
                            color="error"
                            variant="ghost"
                            size="sm"
                            @click="
                              () => {
                                void removeHighlight(highlight.id)
                              }
                            "
                            >{{ t('pp_remove') }}</UButton
                          >
                        </div>
                      </div>
                    </div>
                  </template>

                  <template v-else-if="selectedSection?.type === 'achievements'">
                    <div class="flex items-center justify-between gap-3">
                      <div class="text-sm text-muted">
                        {{ t('pp_achievements_editor_hint') }}
                      </div>
                      <UButton
                        color="neutral"
                        variant="soft"
                        size="sm"
                        @click="
                          () => {
                            void addAchievement()
                          }
                        "
                        >{{ t('pp_add_achievement') }}</UButton
                      >
                    </div>
                    <div class="space-y-3">
                      <div
                        v-for="achievement in profile.achievements"
                        :key="achievement.id"
                        class="space-y-3 rounded-lg border border-default p-4"
                      >
                        <div class="grid gap-3 @md:grid-cols-2">
                          <UInput
                            v-model="achievement.title"
                            :aria-label="t('pp_title')"
                            :placeholder="t('pp_title')"
                            class="w-full"
                          />
                          <UInput
                            v-model="achievement.year"
                            :aria-label="t('pp_year')"
                            :placeholder="t('pp_year')"
                            class="w-full"
                          />
                        </div>
                        <UTextarea
                          v-model="achievement.description"
                          :aria-label="t('pp_short_context')"
                          :rows="2"
                          :placeholder="t('pp_short_context')"
                          class="w-full"
                        />
                        <div class="flex justify-end">
                          <UButton
                            color="error"
                            variant="ghost"
                            size="sm"
                            @click="
                              () => {
                                void removeAchievement(achievement.id)
                              }
                            "
                            >{{ t('pp_remove') }}</UButton
                          >
                        </div>
                      </div>
                    </div>
                  </template>
                </div>
              </div>
            </section>
          </div>
        </div>

        <div class="border-t border-default px-5 py-4">
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              @click="
                () => {
                  void emit('close')
                }
              "
              >{{ t('pp_close') }}</UButton
            >
            <UButton
              color="primary"
              :loading="saving"
              @click="
                () => {
                  void emit('save')
                }
              "
              >{{ t('pp_save_changes') }}</UButton
            >
          </div>
        </div>
      </div>
    </template>
  </USlideover>

  <PlanOverviewModal v-model:open="showPlanPreview" :plan="previewPlan" :loading="previewLoading">
    <template #footer-actions>
      <div class="flex w-full justify-between gap-2">
        <UButton
          v-if="previewPlanPath"
          :to="previewPlanPath"
          color="primary"
          target="_blank"
          trailing-icon="i-ph-arrow-square-out-bold"
        >
          {{ t('pp_open_public_plan') }}
        </UButton>
        <UButton
          :label="t('pp_close')"
          color="neutral"
          variant="ghost"
          @click="
            () => {
              showPlanPreview = false
            }
          "
        />
      </div>
    </template>
  </PlanOverviewModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import draggable from 'vuedraggable'
  import UiReorderButtons from '~/components/ui/ReorderButtons.vue'
  import { moveItem } from '~/utils/reorder'
  import { buildPublicPlanPath } from '#shared/public-plans'
  import { getYouTubeEmbedUrl, normalizeYouTubeUrl } from '~/utils/strengthExerciseLibrary'
  import PlanOverviewModal from '~/components/plans/PlanOverviewModal.vue'
  import PublicRichTextEditor from './PublicRichTextEditor.vue'

  const { t } = useTranslate('public-coach')
  const { enumLabel } = useEnumLabel()

  const props = defineProps<{
    open: boolean
    role: 'coach' | 'athlete'
    availablePlans?: any[]
    validationErrors?: Record<string, string>
    saving?: boolean
    uploading?: boolean
  }>()

  const emit = defineEmits<{
    close: []
    save: []
    upload: [kind: 'cover' | 'gallery', file: File]
  }>()

  const profile = defineModel<any>('profile', { required: true })
  const coverUrlInput = ref('')
  const galleryUrlInput = ref('')
  const planSearchQuery = ref('')
  const showPlanPreview = ref(false)
  const previewLoading = ref(false)
  const previewPlan = ref<any>(null)
  const selectedSectionId = ref<string | null>(null)
  const coverUrlInputError = ref('')
  const galleryUrlInputError = ref('')

  const heroSection = computed(
    () => profile.value?.sections?.find((section: any) => section.type === 'hero') || null
  )

  const reorderableSections = computed({
    get: () =>
      [...(profile.value?.sections || [])]
        .filter((section: any) => section.type !== 'hero')
        .sort((a: any, b: any) => a.order - b.order),
    set: (value) => {
      const hero = profile.value.sections.find((section: any) => section.type === 'hero')
      profile.value.sections = [
        { ...hero, order: 0, enabled: true },
        ...value.map((section: any, index: number) => ({ ...section, order: index + 1 }))
      ]
    }
  })

  const selectedSection = computed(() => {
    const fallbackId = heroSection.value?.id || profile.value?.sections?.[0]?.id || null
    const sectionId = selectedSectionId.value || fallbackId
    return (
      profile.value?.sections?.find((section: any) => section.id === sectionId) || heroSection.value
    )
  })

  const selectedSectionTitle = computed(() => {
    if (!selectedSection.value) return t.value('pp_section')
    const headline = selectedSection.value.headline?.trim()
    return headline || formatSectionLabel(selectedSection.value.type)
  })

  const selectedSectionHelp = computed(() => sectionHelpText(selectedSection.value?.type))

  const enabledSectionCount = computed(
    () => (profile.value?.sections || []).filter((section: any) => section.enabled).length
  )

  const coverImage = computed(
    () => profile.value?.media?.find((image: any) => image.kind === 'cover') || null
  )

  const galleryImages = computed(() =>
    [...(profile.value?.media || [])]
      .filter((image: any) => image.kind === 'gallery')
      .sort((a: any, b: any) => a.order - b.order)
  )

  const galleryMediaModel = computed({
    get: () => galleryImages.value,
    set: (value) => {
      const cover = (profile.value.media || []).filter((image: any) => image.kind === 'cover')
      profile.value.media = [
        ...cover,
        ...value.map((image: any, index: number) => ({ ...image, order: index }))
      ]
    }
  })

  const specialtiesText = computed({
    get: () => (profile.value?.settings?.specialties || []).join(', '),
    set: (value: string) => {
      profile.value.settings.specialties = tokenizeList(value)
    }
  })

  const credentialsText = computed({
    get: () => (profile.value?.settings?.credentials || []).join(', '),
    set: (value: string) => {
      profile.value.settings.credentials = tokenizeList(value)
    }
  })

  const focusSportsText = computed({
    get: () => (profile.value?.settings?.focusSports || []).join(', '),
    set: (value: string) => {
      profile.value.settings.focusSports = tokenizeList(value)
    }
  })

  const featuredPlanConfigs = computed(() =>
    [...(profile.value?.settings?.featuredPlanMeta || [])].sort(
      (a: any, b: any) => a.order - b.order
    )
  )

  const featuredPlanConfigsModel = computed({
    get: () => featuredPlanConfigs.value,
    set: (value) => {
      profile.value.settings.featuredPlanMeta = value.map((item: any, index: number) => ({
        ...item,
        order: index
      }))
    }
  })

  const filteredAvailablePlans = computed(() => {
    const query = planSearchQuery.value.trim().toLowerCase()
    const plans = props.availablePlans || []
    if (!query) return plans
    return plans.filter((plan: any) => {
      const haystack = [
        plan.name,
        plan.publicHeadline,
        plan.publicDescription,
        plan.primarySport,
        plan.sportSubtype,
        plan.skillLevel
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return haystack.includes(query)
    })
  })

  const previewPlanPath = computed(() =>
    previewPlan.value ? buildPublicPlanPath(previewPlan.value) : null
  )
  const videoIntroFieldPath = computed(() => {
    const sectionIndex = (profile.value?.sections || []).findIndex(
      (section: any) => section.id === selectedSection.value?.id
    )
    return sectionIndex >= 0 ? `sections.${sectionIndex}.content.videoUrl` : 'videoIntro'
  })

  watch(
    () => [props.open, profile.value?.sections?.length],
    () => {
      if (!selectedSectionId.value) {
        selectedSectionId.value = heroSection.value?.id || null
      }
      if (
        selectedSectionId.value &&
        !profile.value?.sections?.some((section: any) => section.id === selectedSectionId.value)
      ) {
        selectedSectionId.value = heroSection.value?.id || null
      }
    },
    { immediate: true }
  )

  function selectSection(sectionId?: string | null) {
    if (!sectionId) return
    selectedSectionId.value = sectionId
  }

  function sectionButtonClass(sectionId?: string | null) {
    return sectionId === selectedSectionId.value
      ? 'border-primary bg-muted'
      : 'border-default hover:border-accented'
  }

  function sectionHelpText(type?: string) {
    const help: Record<string, string> = {
      hero: t.value('pp_help_hero'),
      credibility: t.value('pp_help_credibility'),
      about: t.value('pp_help_about'),
      story: t.value('pp_help_story'),
      specialties: t.value('pp_help_specialties'),
      credentials: t.value('pp_help_credentials'),
      faq: t.value('pp_help_faq'),
      testimonials: t.value('pp_help_testimonials'),
      gallery: t.value('pp_help_gallery'),
      videoIntro: t.value('pp_help_video'),
      socials: t.value('pp_help_socials'),
      featuredPlans: t.value('pp_help_featured_plans'),
      allPlans: t.value('pp_help_all_plans'),
      footerCta: t.value('pp_help_footer'),
      contact: t.value('pp_help_contact'),
      highlights: t.value('pp_help_highlights'),
      achievements: t.value('pp_help_achievements'),
      links: t.value('pp_help_links')
    }
    return help[type || 'hero'] || t.value('pp_help_default')
  }

  function tokenizeList(value: string) {
    return value
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean)
  }

  function formatSectionLabel(type: string) {
    const labelMap: Record<string, string> = {
      hero: t.value('pp_sec_hero'),
      credibility: t.value('pp_sec_credibility'),
      about: t.value('pp_sec_about'),
      specialties: t.value('specialties'),
      credentials: t.value('credentials'),
      faq: t.value('faq'),
      testimonials: t.value('pp_testimonials'),
      gallery: t.value('pp_gallery'),
      videoIntro: t.value('pp_video_intro'),
      socials: t.value('pp_socials'),
      featuredPlans: t.value('pp_featured_plans'),
      allPlans: t.value('pp_all_plans'),
      footerCta: t.value('pp_footer_cta'),
      contact: t.value('pp_contact'),
      story: t.value('pp_story'),
      highlights: t.value('pp_highlights'),
      achievements: t.value('pp_achievements'),
      links: t.value('pp_links')
    }
    return labelMap[type] || type
  }

  function makeId(prefix: string) {
    return `${prefix}-${Math.random().toString(36).slice(2, 10)}`
  }

  function isValidHttpUrl(value: string) {
    try {
      const url = new URL(value)
      return url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
      return false
    }
  }

  function fieldError(path: string) {
    return props.validationErrors?.[path] || undefined
  }

  function setCoverFromUrl() {
    if (!coverUrlInput.value.trim()) return
    if (!isValidHttpUrl(coverUrlInput.value.trim())) {
      coverUrlInputError.value = t.value('pp_invalid_http_url')
      return
    }
    coverUrlInputError.value = ''
    const otherMedia = (profile.value.media || []).filter((image: any) => image.kind !== 'cover')
    profile.value.media = [
      ...otherMedia,
      {
        id: makeId('cover'),
        type: 'external',
        url: coverUrlInput.value.trim(),
        alt: profile.value.settings.displayName || '',
        caption: null,
        kind: 'cover',
        order: 0
      }
    ]
    coverUrlInput.value = ''
  }

  function addGalleryFromUrl() {
    if (!galleryUrlInput.value.trim()) return
    if (!isValidHttpUrl(galleryUrlInput.value.trim())) {
      galleryUrlInputError.value = t.value('pp_invalid_http_url')
      return
    }
    galleryUrlInputError.value = ''
    profile.value.media.push({
      id: makeId('gallery'),
      type: 'external',
      url: galleryUrlInput.value.trim(),
      alt: profile.value.settings.displayName || '',
      caption: null,
      kind: 'gallery',
      order: galleryImages.value.length
    })
    galleryUrlInput.value = ''
  }

  function removeCover() {
    profile.value.media = (profile.value.media || []).filter((image: any) => image.kind !== 'cover')
  }

  function removeMedia(id: string) {
    const nextGallery = galleryImages.value
      .filter((image: any) => image.id !== id)
      .map((image: any, index: number) => ({ ...image, order: index }))
    const cover = (profile.value.media || []).filter((image: any) => image.kind === 'cover')
    profile.value.media = [...cover, ...nextGallery]
  }

  function addTestimonial() {
    profile.value.testimonials.push({
      id: makeId('testimonial'),
      authorName: '',
      authorRole: '',
      quote: ''
    })
  }

  function removeTestimonial(id: string) {
    profile.value.testimonials = profile.value.testimonials.filter((item: any) => item.id !== id)
  }

  function addHighlight() {
    profile.value.highlights.push({
      id: makeId('highlight'),
      title: '',
      value: '',
      description: ''
    })
  }

  function removeHighlight(id: string) {
    profile.value.highlights = profile.value.highlights.filter((item: any) => item.id !== id)
  }

  function addAchievement() {
    profile.value.achievements.push({
      id: makeId('achievement'),
      title: '',
      year: '',
      description: ''
    })
  }

  function removeAchievement(id: string) {
    profile.value.achievements = profile.value.achievements.filter((item: any) => item.id !== id)
  }

  const socialLinkKeys = new WeakMap<object, string>()
  let nextSocialLinkKey = 0

  function socialLinkKey(link: object) {
    const raw = toRaw(link)
    let key = socialLinkKeys.get(raw)
    if (!key) {
      key = `social-link-${++nextSocialLinkKey}`
      socialLinkKeys.set(raw, key)
    }
    return key
  }

  function addSocialLink() {
    profile.value.settings.socialLinks.push({ label: '', url: '' })
  }

  function removeSocialLink(index: number) {
    profile.value.settings.socialLinks = profile.value.settings.socialLinks.filter(
      (_: any, currentIndex: number) => currentIndex !== index
    )
  }

  function isPlanFeatured(planId: string) {
    return featuredPlanConfigs.value.some((item: any) => item.planId === planId)
  }

  function planById(planId?: string | null) {
    return (props.availablePlans || []).find((plan: any) => plan.id === planId) || null
  }

  function ensureSectionContent(section: any) {
    if (!section.content || typeof section.content !== 'object') {
      section.content = {}
    }
    return section.content
  }

  const contactContent = computed(() => {
    const content = ensureSectionContent(selectedSection.value || {})
    if (!Array.isArray(content.methods)) content.methods = []
    if (typeof content.formEnabled !== 'boolean') content.formEnabled = false
    if (typeof content.formTitle !== 'string') content.formTitle = ''
    if (typeof content.formIntro !== 'string') content.formIntro = ''
    if (typeof content.submitLabel !== 'string') content.submitLabel = ''
    return content
  })

  const faqContent = computed(() => {
    const content = ensureSectionContent(selectedSection.value || {})
    if (!Array.isArray(content.items)) content.items = []
    return content as { items: Array<{ id: string; question: string; answer: string }> }
  })

  const socialSectionContent = computed(() => {
    const content = ensureSectionContent(selectedSection.value || {})
    if (typeof content.websiteLabel !== 'string') content.websiteLabel = ''
    return content as { websiteLabel: string }
  })

  const credibilityContent = computed(() => {
    const content = ensureSectionContent(selectedSection.value || {})
    if (typeof content.eyebrow !== 'string') content.eyebrow = ''
    if (typeof content.spotlightTitle !== 'string') content.spotlightTitle = ''
    if (typeof content.spotlightBody !== 'string') content.spotlightBody = ''
    if (!Array.isArray(content.trustBullets)) content.trustBullets = []
    if (typeof content.showSpotlight !== 'boolean') content.showSpotlight = true
    if (typeof content.showSpecialties !== 'boolean') content.showSpecialties = true
    if (typeof content.showCredentials !== 'boolean') content.showCredentials = true
    if (typeof content.showSocialProof !== 'boolean') content.showSocialProof = true
    return content as {
      eyebrow: string
      spotlightTitle: string
      spotlightBody: string
      trustBullets: string[]
      showSpotlight: boolean
      showSpecialties: boolean
      showCredentials: boolean
      showSocialProof: boolean
    }
  })

  const credibilityTrustBulletsText = computed({
    get: () => credibilityContent.value.trustBullets.join('\n'),
    set: (value: string) => {
      credibilityContent.value.trustBullets = value
        .split('\n')
        .map((item) => item.trim())
        .filter(Boolean)
    }
  })

  const footerCtaContent = computed(() => {
    const content = ensureSectionContent(selectedSection.value || {})
    if (typeof content.buttonLabel !== 'string') content.buttonLabel = ''
    return content as { buttonLabel: string }
  })

  const videoIntroContent = computed(() => {
    const content = ensureSectionContent(selectedSection.value || {})
    if (typeof content.videoUrl !== 'string') content.videoUrl = ''
    if (typeof content.caption !== 'string') content.caption = ''
    return content
  })

  const videoIntroEmbedUrl = computed(() => getYouTubeEmbedUrl(videoIntroContent.value.videoUrl))

  function contactMethodFieldPath(methodId: string) {
    const sectionIndex = (profile.value?.sections || []).findIndex(
      (section: any) => section.id === selectedSection.value?.id
    )
    const methodIndex = contactContent.value.methods.findIndex(
      (method: any) => method.id === methodId
    )
    if (sectionIndex < 0 || methodIndex < 0) return methodId
    return `sections.${sectionIndex}.content.methods.${methodIndex}.value`
  }

  function normalizeVideoIntroUrl() {
    if (!videoIntroContent.value.videoUrl?.trim()) return
    videoIntroContent.value.videoUrl =
      normalizeYouTubeUrl(videoIntroContent.value.videoUrl) || videoIntroContent.value.videoUrl
  }

  function addContactMethod() {
    contactContent.value.methods.push({
      id: makeId('contact-method'),
      type: 'link',
      label: '',
      value: ''
    })
  }

  function removeContactMethod(id: string) {
    contactContent.value.methods = contactContent.value.methods.filter(
      (item: any) => item.id !== id
    )
  }

  function addFaqItem() {
    faqContent.value.items.push({
      id: makeId('faq'),
      question: '',
      answer: ''
    })
  }

  function removeFaqItem(id: string) {
    faqContent.value.items = faqContent.value.items.filter((item: any) => item.id !== id)
  }

  function sampleWeekOptions(plan: any) {
    const weeks = plan?.sampleWeeks || []
    if (!weeks.length) {
      return [{ label: t.value('pp_default_sample_week'), value: null }]
    }
    return weeks.map((week: any) => ({
      label: `${t.value('pp_week_number', { number: week.weekNumber })}${week.focus ? ` • ${week.focus}` : ''}`,
      value: week.id
    }))
  }

  function toggleFeaturedPlan(plan: any) {
    if (!plan?.id) return
    if (isPlanFeatured(plan.id)) {
      removeFeaturedPlan(plan.id)
      return
    }
    profile.value.settings.featuredPlanMeta = [
      ...featuredPlanConfigs.value,
      {
        planId: plan.id,
        order: featuredPlanConfigs.value.length,
        highlightWeekId: plan.sampleWeeks?.[0]?.id || null,
        coachNote: null
      }
    ]
  }

  function removeFeaturedPlan(planId: string) {
    profile.value.settings.featuredPlanMeta = featuredPlanConfigs.value
      .filter((item: any) => item.planId !== planId)
      .map((item: any, index: number) => ({ ...item, order: index }))
  }

  async function peekPlan(plan: any) {
    if (!plan?.slug) return
    previewLoading.value = true
    showPlanPreview.value = true
    try {
      const response = await $fetch<any, string & {}>(`/api/public/plans/${plan.slug}`)
      previewPlan.value = (response as any).plan
    } finally {
      previewLoading.value = false
    }
  }

  function emitUpload(kind: 'cover' | 'gallery', event: Event) {
    const input = event.target as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    emit('upload', kind, file)
    input.value = ''
  }

  function onCoverUpload(event: Event) {
    emitUpload('cover', event)
  }

  function onGalleryUpload(event: Event) {
    emitUpload('gallery', event)
  }
</script>
