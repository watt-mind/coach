<template>
  <div class="space-y-6 animate-fade-in">
    <UCard>
      <template #header>
        <div class="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('public_author_title') }}
            </h3>
            <p class="mt-1 text-sm text-muted">
              {{ t('public_author_desc') }}
            </p>
          </div>

          <UButton
            :to="publicProfileUrl"
            color="neutral"
            variant="outline"
            class="w-full sm:w-auto justify-center"
            icon="i-ph-arrow-square-out-bold"
            :disabled="!publicProfileUrl"
            target="_blank"
          >
            {{ t('public_author_view') }}
          </UButton>
        </div>
      </template>

      <div class="grid grid-cols-1 sm:grid-cols-2 gap-6">
        <UFormField
          :label="t('public_author_display_name')"
          :help="t('public_author_display_name_help')"
        >
          <UInput
            v-model="localProfile.publicDisplayName"
            placeholder="Coach Jane Doe"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('public_author_slug')" :help="t('public_author_slug_help')">
          <UInput
            v-model="localProfile.publicAuthorSlug"
            placeholder="coach-jane-doe"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('public_author_brand')">
          <UInput
            v-model="localProfile.publicCoachingBrand"
            placeholder="Summit Endurance"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('public_author_location')">
          <UInput
            v-model="localProfile.publicLocation"
            placeholder="Budapest, Hungary"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('public_author_website')" class="sm:col-span-2">
          <UInput
            v-model="localProfile.publicWebsiteUrl"
            placeholder="https://example.com"
            class="w-full"
          />
        </UFormField>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <div>
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('public_author_privacy') }}
          </h3>
          <p class="mt-1 text-sm text-muted">
            {{ t('public_author_privacy_desc') }}
          </p>
        </div>
      </template>

      <div class="space-y-4">
        <UAlert
          color="neutral"
          variant="soft"
          icon="i-ph-shield-check-bold"
          :title="t('public_author_visibility_alert_title')"
          :description="t('public_author_visibility_alert_desc')"
        />

        <UFormField
          :label="t('public_author_visibility_label')"
          :help="t('public_author_visibility_help')"
        >
          <USelectMenu
            v-model="localProfile.visibility"
            :items="visibilityOptions"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>
      </div>
    </UCard>

    <UCard>
      <template #header>
        <div>
          <h3 class="text-base font-semibold text-highlighted">
            {{ t('public_author_bio_title') }}
          </h3>
          <p class="mt-1 text-sm text-muted">
            {{ t('public_author_bio_desc') }}
          </p>
        </div>
      </template>

      <UFormField :label="t('public_author_bio')">
        <UTextarea
          v-model="localProfile.publicBio"
          :rows="6"
          :placeholder="t('public_author_bio_placeholder')"
          class="w-full"
        />
      </UFormField>
    </UCard>

    <UCard>
      <template #header>
        <div class="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div>
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('public_author_social') }}
            </h3>
            <p class="mt-1 text-sm text-muted">
              {{ t('public_author_social_desc') }}
            </p>
          </div>
          <UButton
            color="neutral"
            variant="outline"
            size="sm"
            class="w-full sm:w-auto justify-center"
            @click="
              () => {
                void addLink()
              }
            "
          >
            {{ t('public_author_add_link') }}
          </UButton>
        </div>
      </template>

      <div class="space-y-4">
        <div
          v-for="(link, index) in socialLinks"
          :key="socialLinkKey(link)"
          class="grid grid-cols-1 md:grid-cols-[minmax(0,220px)_minmax(0,1fr)_auto] gap-4"
        >
          <UFormField :label="t('public_author_link_label')">
            <UInput v-model="link.label" placeholder="Instagram" class="w-full" />
          </UFormField>

          <UFormField label="URL">
            <UInput v-model="link.url" placeholder="https://instagram.com/..." class="w-full" />
          </UFormField>

          <div class="flex items-end">
            <UButton
              :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
              color="error"
              variant="ghost"
              icon="i-ph-trash-bold"
              class="w-full md:w-auto justify-center"
              @click="
                () => {
                  void removeLink(index)
                }
              "
            />
          </div>
        </div>

        <div v-if="!socialLinks.length" class="text-sm text-muted">
          {{ t('public_author_no_links') }}
        </div>
      </div>
    </UCard>

    <div class="flex justify-end">
      <UButton
        color="primary"
        :loading="loading"
        @click="
          () => {
            void save()
          }
        "
        >{{ t('public_author_save') }}</UButton
      >
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { computed, reactive, toRaw, watch } from 'vue'

  const { t } = useTranslate('profile')
  const visibilityOptions = computed(() => [
    { label: t.value('basic_visibility_private'), value: 'Private' },
    { label: t.value('basic_visibility_public'), value: 'Public' },
    { label: t.value('basic_visibility_followers'), value: 'Followers Only' }
  ])

  const props = defineProps<{
    modelValue: any
    loading?: boolean
  }>()

  const emit = defineEmits<{
    'update:modelValue': [value: any]
  }>()

  const localProfile = reactive({
    visibility: 'Private',
    publicDisplayName: '',
    publicAuthorSlug: '',
    publicCoachingBrand: '',
    publicLocation: '',
    publicWebsiteUrl: '',
    publicBio: '',
    publicSocialLinks: [] as Array<{ label: string; url: string }>
  })

  watch(
    () => props.modelValue,
    (value) => {
      Object.assign(localProfile, {
        visibility: value?.visibility || 'Private',
        publicDisplayName: value?.publicDisplayName || '',
        publicAuthorSlug: value?.publicAuthorSlug || '',
        publicCoachingBrand: value?.publicCoachingBrand || '',
        publicLocation: value?.publicLocation || '',
        publicWebsiteUrl: value?.publicWebsiteUrl || '',
        publicBio: value?.publicBio || '',
        publicSocialLinks: Array.isArray(value?.publicSocialLinks) ? value.publicSocialLinks : []
      })
    },
    { immediate: true, deep: true }
  )

  const socialLinks = computed({
    get: () => localProfile.publicSocialLinks,
    set: (value) => {
      localProfile.publicSocialLinks = value
    }
  })

  const publicProfileUrl = computed(() => {
    const slug = props.modelValue?.publicAuthorSlug
    return slug ? `/coach/${slug}` : undefined
  })

  const socialLinkKeys = new WeakMap<object, string>()
  let nextSocialLinkKey = 0

  function socialLinkKey(link: { label: string; url: string }) {
    const raw = toRaw(link)
    let key = socialLinkKeys.get(raw)
    if (!key) {
      key = `social-link-${++nextSocialLinkKey}`
      socialLinkKeys.set(raw, key)
    }
    return key
  }

  function addLink() {
    socialLinks.value = [...socialLinks.value, { label: '', url: '' }]
  }

  function removeLink(index: number) {
    socialLinks.value = socialLinks.value.filter((_, currentIndex) => currentIndex !== index)
  }

  function save() {
    emit('update:modelValue', {
      visibility: localProfile.visibility || 'Private',
      publicDisplayName: localProfile.publicDisplayName || null,
      publicAuthorSlug: localProfile.publicAuthorSlug || null,
      publicCoachingBrand: localProfile.publicCoachingBrand || null,
      publicLocation: localProfile.publicLocation || null,
      publicWebsiteUrl: localProfile.publicWebsiteUrl || null,
      publicBio: localProfile.publicBio || null,
      publicSocialLinks: socialLinks.value.filter((link) => link.label && link.url)
    })
  }
</script>
