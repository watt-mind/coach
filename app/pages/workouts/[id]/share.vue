<template>
  <UDashboardPanel id="workout-share-preview">
    <template #header>
      <UDashboardNavbar :title="pageTitle">
        <template #leading>
          <UiBackButton :to="`/workouts/${workoutId}`" :label="t('intervals_back')" icon-only />
        </template>

        <template #right>
          <div class="flex items-center gap-2">
            <UButton
              icon="i-ph-download-simple-bold"
              :aria-label="t('share_download_all')"
              color="neutral"
              variant="outline"
              :disabled="!imageVariants.length"
              @click="
                () => {
                  void downloadAll()
                }
              "
            >
              <span class="hidden lg:inline">{{ t('share_download_all') }}</span>
            </UButton>
            <UButton
              icon="i-ph-eye-bold"
              :aria-label="t('share_open_share')"
              color="neutral"
              variant="outline"
              :to="shareLink || undefined"
              :disabled="!shareLink"
              target="_blank"
            >
              <span class="hidden lg:inline">{{ t('share_open_share') }}</span>
            </UButton>
            <UButton
              icon="i-ph-arrows-clockwise-bold"
              :aria-label="t('share_refresh')"
              color="primary"
              variant="solid"
              :loading="loading || generatingShareLink"
              @click="
                () => {
                  void refreshAll()
                }
              "
            >
              <span class="hidden lg:inline">{{ t('share_refresh') }}</span>
            </UButton>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="mx-auto flex w-full max-w-[1440px] flex-col gap-6">
        <div v-if="loading" class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <UCard v-for="i in 6" :key="i">
            <USkeleton class="aspect-[4/5] w-full rounded-xl" />
            <div class="mt-4 space-y-2">
              <USkeleton class="h-5 w-32" />
              <USkeleton class="h-4 w-full" />
            </div>
          </UCard>
        </div>

        <UAlert
          v-else-if="error"
          color="error"
          variant="soft"
          icon="i-ph-warning-bold"
          :title="t('share_load_failed_title')"
          :description="error"
        />

        <template v-else>
          <UCard>
            <div class="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
              <div class="space-y-3">
                <div>
                  <p class="text-xs font-semibold text-primary">
                    {{ t('share_preview') }}
                  </p>
                  <h2 class="text-2xl font-semibold tracking-tight text-highlighted">
                    {{ workout?.title || t('share_variants') }}
                  </h2>
                </div>
                <p class="max-w-2xl text-sm text-toned">
                  {{ t('share_pick_layout') }}
                </p>
              </div>

              <div class="grid gap-4 md:grid-cols-[minmax(0,1fr)_auto] xl:min-w-[620px]">
                <div class="space-y-2">
                  <p class="text-xs font-medium text-muted">
                    {{ t('share_link') }}
                  </p>
                  <UInput
                    :aria-label="t('share_link')"
                    :model-value="shareLink"
                    readonly
                    class="w-full"
                    :ui="{ base: 'font-medium pe-24' }"
                    @focus="selectInput"
                  >
                    <template #trailing>
                      <UButton
                        icon="i-ph-clipboard-bold"
                        color="neutral"
                        variant="ghost"
                        size="sm"
                        :disabled="!shareLink"
                        @click="
                          () => {
                            void copyShareLink()
                          }
                        "
                      >
                        {{ t('share_copy') }}
                      </UButton>
                    </template>
                  </UInput>
                </div>

                <div class="space-y-2">
                  <p class="text-xs font-medium text-muted">
                    {{ t('map_layout') }}
                  </p>
                  <div class="flex flex-wrap gap-2">
                    <UButton
                      v-for="option in ratioOptions"
                      :key="option.value"
                      :aria-pressed="selectedRatio === option.value"
                      :color="selectedRatio === option.value ? 'primary' : 'neutral'"
                      :variant="selectedRatio === option.value ? 'solid' : 'outline'"
                      size="sm"
                      @click="
                        () => {
                          selectedRatio = option.value
                        }
                      "
                    >
                      {{ option.label }}
                    </UButton>
                  </div>
                </div>
              </div>
            </div>
          </UCard>

          <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            <UCard
              v-for="item in imageVariants"
              :key="item.id"
              :ui="{ body: 'p-4', root: 'overflow-hidden' }"
            >
              <div class="group relative space-y-4">
                <div
                  class="share-card-container relative overflow-hidden"
                  :class="item.previewClass"
                >
                  <img
                    :src="item.url"
                    :alt="item.label"
                    class="block w-full object-contain"
                    :class="item.previewImageClass"
                  />

                  <div
                    class="pointer-events-none absolute right-4 top-4 hidden rounded-xl border border-white/15 bg-black/70 p-2 shadow-2xl backdrop-blur-sm transition duration-200 group-hover:block"
                  >
                    <div class="border-white/10">
                      <div class="overflow-hidden border-white/10">
                        <img
                          :src="item.storyPreviewUrl"
                          :alt="t('share_story_preview')"
                          class="h-44 w-24 object-cover"
                        />
                      </div>
                    </div>
                    <p class="mt-2 text-center text-xs font-semibold text-white">
                      {{ t('share_story_frame') }}
                    </p>
                  </div>
                </div>

                <div class="flex items-start justify-between gap-3">
                  <div class="space-y-1">
                    <h2 class="text-lg font-semibold text-highlighted">
                      {{ item.label }}
                    </h2>
                  </div>

                  <div class="flex items-center gap-2">
                    <UButton
                      icon="i-ph-download-simple-bold"
                      color="neutral"
                      variant="outline"
                      size="sm"
                      @click="
                        () => {
                          void downloadImage(item)
                        }
                      "
                    >
                      {{ t('detail_save') }}
                    </UButton>
                    <UButton
                      icon="i-ph-arrow-square-out-bold"
                      color="neutral"
                      variant="outline"
                      size="sm"
                      :to="item.url"
                      target="_blank"
                    >
                      {{ t('share_open') }}
                    </UButton>
                  </div>
                </div>

                <UInput
                  :model-value="absoluteUrl(item.url)"
                  readonly
                  class="w-full"
                  :aria-label="`${item.label} image link`"
                  :ui="{ base: 'text-xs' }"
                  @focus="selectInput"
                />
              </div>
            </UCard>
          </div>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { errorText } = useServerMessage()
  const { t } = useTranslate('workout')
  definePageMeta({
    middleware: 'auth'
  })

  useHead(computed(() => ({ title: t.value('share_head_title') })))

  type ShareRatio = 'story' | 'square' | 'post'
  type ShareStyle = 'map' | 'poster' | 'crest' | 'pulse'
  type ShareVariant = 'default' | 'flat' | 'transparent'

  interface PreviewVariant {
    id: string
    label: string
    style: ShareStyle
    variant: ShareVariant
    transparent: boolean
  }

  const route = useRoute()
  const toast = useToast()
  const config = useRuntimeConfig()

  const workoutId = computed(() => route.params.id as string)
  const requestFetch = useRequestFetch()
  const {
    data: workout,
    pending: loading,
    error: loadError,
    refresh: refreshAll
  } = await useAsyncData(
    () => `workout-share-${workoutId.value}`,
    () =>
      requestFetch<any, string & {}>(`/api/workouts/${workoutId.value}`, {
        query: { includeStreams: false }
      }),
    { watch: [workoutId] }
  )
  const linkError = ref<string | null>(null)
  const error = computed(() =>
    loadError.value ? errorText(loadError.value) || t.value('share_load_failed') : linkError.value
  )
  const selectedRatio = ref<ShareRatio>('story')
  const imageRenderVersion = '2026-03-08c'

  const ratioOptions = computed(() => [
    { label: t.value('share_ratio_story'), value: 'story' as const },
    { label: t.value('share_ratio_square'), value: 'square' as const },
    { label: t.value('share_ratio_post'), value: 'post' as const }
  ])

  const previewVariants = computed<PreviewVariant[]>(() => [
    {
      id: 'default',
      label: t.value('share_variant_standard'),
      style: 'map',
      variant: 'default',
      transparent: false
    },
    {
      id: 'flat',
      label: t.value('share_variant_flat'),
      style: 'map',
      variant: 'flat',
      transparent: false
    },
    {
      id: 'transparent',
      label: t.value('share_variant_transparent'),
      style: 'map',
      variant: 'transparent',
      transparent: true
    },
    {
      id: 'poster',
      label: t.value('share_variant_poster'),
      style: 'poster',
      variant: 'default',
      transparent: false
    },
    {
      id: 'poster-transparent',
      label: t.value('share_variant_poster_clear'),
      style: 'poster',
      variant: 'transparent',
      transparent: true
    },
    {
      id: 'crest',
      label: t.value('share_variant_crest'),
      style: 'crest',
      variant: 'default',
      transparent: false
    },
    {
      id: 'crest-transparent',
      label: t.value('share_variant_crest_clear'),
      style: 'crest',
      variant: 'transparent',
      transparent: true
    },
    {
      id: 'pulse',
      label: t.value('share_variant_pulse'),
      style: 'pulse',
      variant: 'default',
      transparent: false
    },
    {
      id: 'pulse-transparent',
      label: t.value('share_variant_pulse_clear'),
      style: 'pulse',
      variant: 'transparent',
      transparent: true
    }
  ])

  const { shareLink, generatingShareLink, generateShareLink } = useResourceShare(
    'WORKOUT',
    workoutId
  )

  const checkerboardClass =
    'bg-[linear-gradient(45deg,var(--ui-bg-muted)_25%,transparent_25%,transparent_75%,var(--ui-bg-muted)_75%,var(--ui-bg-muted)),linear-gradient(45deg,var(--ui-bg-muted)_25%,transparent_25%,transparent_75%,var(--ui-bg-muted)_75%,var(--ui-bg-muted))] bg-[length:24px_24px] bg-[position:0_0,12px_12px]'

  const pageTitle = computed(() =>
    workout.value?.title
      ? t.value('share_head_named', { title: workout.value.title })
      : t.value('share_head_title')
  )

  const shareToken = computed(() => {
    if (!shareLink.value) return ''
    const parts = shareLink.value.split('/').filter(Boolean)
    return parts[parts.length - 1] || ''
  })

  const imageVariants = computed(() => {
    if (!shareToken.value) return []

    return previewVariants.value.map((item) => ({
      ...item,
      url: buildImageUrl(item.style, item.variant, selectedRatio.value),
      storyPreviewUrl: buildImageUrl(item.style, item.variant, 'story'),
      previewClass: item.transparent ? checkerboardClass : '',
      previewImageClass:
        selectedRatio.value === 'story'
          ? 'aspect-[9/16]'
          : selectedRatio.value === 'square'
            ? 'aspect-square'
            : 'aspect-[4/5]'
    }))
  })

  function buildImageUrl(style: ShareStyle, variant: ShareVariant, ratio: ShareRatio) {
    const params = new URLSearchParams()
    if (style !== 'map') params.set('style', style)
    if (variant !== 'default') params.set('variant', variant)
    if (ratio !== 'story') params.set('ratio', ratio)
    params.set('v', imageRenderVersion)
    const query = params.toString()
    return `/api/share/workouts/${shareToken.value}/image${query ? `?${query}` : ''}`
  }

  function absoluteUrl(path: string) {
    const siteUrl = (config.public.siteUrl || 'http://localhost:3000').replace(/\/$/, '')
    return `${siteUrl}${path}`
  }

  function selectInput(event: FocusEvent) {
    ;(event.target as HTMLInputElement).select()
  }

  async function copyShareLink() {
    if (!shareLink.value || !import.meta.client) return
    try {
      await navigator.clipboard.writeText(shareLink.value)
    } catch {
      // Without permission or a secure page the browser refuses.
      toast.add({ title: t.value('detail_copy_failed'), color: 'error' })
      return
    }
    toast.add({
      title: t.value('detail_copied'),
      description: t.value('share_link_copied'),
      color: 'success'
    })
  }

  async function downloadImage(item: { label: string; url: string }) {
    if (!import.meta.client) return

    const link = document.createElement('a')
    link.href = item.url
    link.download = `${slugify(item.label)}-${selectedRatio.value}.png`
    link.rel = 'noopener'
    document.body.append(link)
    link.click()
    link.remove()
  }

  async function downloadAll() {
    for (const item of imageVariants.value) {
      await downloadImage(item)
      await new Promise((resolve) => setTimeout(resolve, 80))
    }
  }

  if (import.meta.client) {
    watch(
      workout,
      async (value) => {
        linkError.value = null
        if (!value || value.id !== workoutId.value) return
        try {
          await generateShareLink({ expiresIn: null, forceNew: false })
        } catch (e) {
          linkError.value = errorText(e) || t.value('share_load_failed')
        }
      },
      { immediate: true }
    )
  }

  function slugify(value: string) {
    return value
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
  }
</script>
