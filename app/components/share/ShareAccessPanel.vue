<template>
  <div class="space-y-6">
    <div v-if="loading && !link" class="flex items-center justify-center py-8">
      <UIcon name="i-ph-circle-notch-bold" class="h-8 w-8 animate-spin text-primary" />
    </div>

    <div v-else-if="link" class="space-y-6">
      <div v-if="isWorkoutShare && imageVariants.length > 0" class="space-y-4">
        <div class="flex items-center justify-between gap-3">
          <p class="text-xs font-medium text-muted">
            {{ t('panel_images') }}
          </p>
          <div v-if="loading" class="flex items-center gap-2 text-xs text-muted">
            <UIcon name="i-ph-circle-notch-bold" class="h-4 w-4 animate-spin" />
            {{ t('panel_refreshing') }}
          </div>
        </div>

        <div class="flex gap-4 overflow-x-auto pb-2 snap-x snap-mandatory">
          <div
            v-for="imageVariant in imageVariants"
            :key="imageVariant.id"
            class="w-[82%] shrink-0 snap-center rounded-lg border border-default p-3 transition-colors hover:border-accented sm:w-[320px]"
          >
            <button
              type="button"
              class="block w-full text-left"
              @click="
                () => {
                  void handleOpenImage(imageVariant.id)
                }
              "
            >
              <div
                class="overflow-hidden rounded-lg border border-default"
                :class="imageVariant.previewClass"
              >
                <img
                  :src="imageVariant.previewUrl"
                  :alt="imageVariant.label"
                  class="block h-56 w-full object-contain"
                  loading="eager"
                />
              </div>

              <div class="mt-3">
                <p class="text-sm font-semibold text-highlighted">{{ imageVariant.label }}</p>
                <p class="mt-1 text-xs font-medium text-primary">{{ t('panel_tap') }}</p>
              </div>
            </button>
          </div>
        </div>
      </div>

      <div class="space-y-2">
        <div class="flex items-center justify-between gap-3">
          <p class="text-xs font-medium text-muted">
            {{ t('panel_link') }}
          </p>
          <p v-if="isGeneratedMode" class="text-xs font-medium text-muted">
            {{ t('panel_expiry') }}
          </p>
        </div>
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center">
          <div class="relative min-w-0 flex-1 group">
            <UInput
              :model-value="link"
              :aria-label="t('panel_link')"
              readonly
              size="xl"
              class="w-full"
              :ui="{ base: 'pr-32' }"
              @focus="handleFocus"
            >
              <template #trailing>
                <div class="flex items-center pr-1">
                  <UButton
                    :icon="copied ? 'i-ph-check-bold' : 'i-ph-clipboard-bold'"
                    :color="copied ? 'success' : 'neutral'"
                    variant="ghost"
                    size="sm"
                    @click="
                      () => {
                        void handleCopy()
                      }
                    "
                  >
                    {{ copied ? t('panel_copied') : t('panel_copy') }}
                  </UButton>
                </div>
              </template>
            </UInput>
          </div>

          <USelect
            v-if="isGeneratedMode"
            :model-value="expiryValue"
            :aria-label="t('panel_expiry')"
            :items="expiryOptions"
            value-key="value"
            class="w-full sm:w-44"
            @update:model-value="updateExpiryValue"
          />
        </div>
      </div>

      <div class="space-y-4">
        <p class="text-xs font-medium text-muted">
          {{ t('panel_direct') }}
        </p>
        <p v-if="resourceLabel === 'workout'" class="text-xs text-muted">
          {{ t('panel_preview_note') }}
        </p>
        <div class="grid grid-cols-4 gap-2 sm:grid-cols-7">
          <div
            v-for="network in networks"
            :key="network"
            data-mouse-shortcut
            @click="
              () => {
                void emitNetworkClick(network)
              }
            "
          >
            <SocialShare
              :network="network"
              :url="link"
              :title="shareTitle"
              :styled="false"
              :label="false"
              class="flex min-h-11 items-center justify-center rounded-lg border border-default p-3 text-highlighted transition-colors hover:border-accented hover:bg-muted"
            >
              <template #default="{ icon }">
                <UIcon :name="icon" class="size-5" />
              </template>
            </SocialShare>
          </div>
        </div>
      </div>
    </div>

    <div v-else class="flex flex-col items-center justify-center py-8 text-center">
      <UFormField
        v-if="isGeneratedMode"
        :label="t('panel_expiry_field')"
        class="mb-3 w-full max-w-xs text-left"
      >
        <USelect
          :model-value="expiryValue"
          :items="expiryOptions"
          value-key="value"
          class="w-full"
          @update:model-value="updateExpiryValue"
        />
      </UFormField>
      <p class="mb-4 text-sm text-muted">
        {{ isGeneratedMode ? t('panel_create_hint') : t('panel_load_failed') }}
      </p>
      <UButton
        color="primary"
        :loading="loading"
        @click="
          () => {
            void emitGenerateWithExpiry()
          }
        "
      >
        {{ isGeneratedMode ? t('panel_generate') : t('panel_retry') }}
      </UButton>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('share')

  interface Props {
    link: string
    loading: boolean
    resourceLabel: string
    shareTitle: string
    expiryValue: string
    mode?: 'generated' | 'static'
  }

  const props = defineProps<Props>()

  const emit = defineEmits<{
    generate: [payload?: { expiresIn?: number | null; forceNew?: boolean }]
    copy: []
    networkClick: [network: string]
    'update:expiryValue': [value: string]
  }>()

  const copied = ref(false)
  const expiryOptions = computed(() => [
    { label: t.value('panel_expiry_1d'), value: '86400' },
    { label: t.value('panel_expiry_7d'), value: '604800' },
    { label: t.value('panel_expiry_30d'), value: '2592000' },
    { label: t.value('panel_expiry_90d'), value: '7776000' },
    { label: t.value('panel_expiry_never'), value: 'never' }
  ])

  const networks = ['x', 'facebook', 'linkedin', 'reddit', 'whatsapp', 'telegram', 'email']
  const isGeneratedMode = computed(() => props.mode !== 'static')
  const isWorkoutShare = computed(() => props.resourceLabel === 'workout')
  const shareToken = computed(() => {
    if (!props.link) return ''

    const parts = props.link.split('/').filter(Boolean)
    return parts[parts.length - 1] || ''
  })
  const imageVariants = computed(() => {
    if (!isWorkoutShare.value || !shareToken.value) return []

    return [
      {
        id: 'default',
        label: t.value('panel_variant_standard'),
        previewUrl: buildImageUrl({ variant: 'default', style: 'map' }),
        previewClass: 'bg-default'
      },
      {
        id: 'flat',
        label: t.value('panel_variant_flat'),
        previewUrl: buildImageUrl({ variant: 'flat', style: 'map' }),
        previewClass: 'bg-default'
      },
      {
        id: 'transparent',
        label: t.value('panel_variant_transparent'),
        previewUrl: buildImageUrl({ variant: 'transparent', style: 'map' }),
        previewClass: 'bg-muted'
      },
      {
        id: 'poster',
        label: t.value('panel_variant_poster'),
        previewUrl: buildImageUrl({ variant: 'default', style: 'poster' }),
        previewClass: 'bg-default'
      },
      {
        id: 'poster-transparent',
        label: t.value('panel_variant_poster_clear'),
        previewUrl: buildImageUrl({ variant: 'transparent', style: 'poster' }),
        previewClass: 'bg-muted'
      },
      {
        id: 'crest',
        label: t.value('panel_variant_crest'),
        previewUrl: buildImageUrl({ variant: 'default', style: 'crest' }),
        previewClass: 'bg-default'
      },
      {
        id: 'crest-transparent',
        label: t.value('panel_variant_crest_clear'),
        previewUrl: buildImageUrl({ variant: 'transparent', style: 'crest' }),
        previewClass: 'bg-muted'
      },
      {
        id: 'pulse',
        label: t.value('panel_variant_pulse'),
        previewUrl: buildImageUrl({ variant: 'default', style: 'pulse' }),
        previewClass: 'bg-default'
      },
      {
        id: 'pulse-transparent',
        label: t.value('panel_variant_pulse_clear'),
        previewUrl: buildImageUrl({ variant: 'transparent', style: 'pulse' }),
        previewClass: 'bg-muted'
      }
    ]
  })
  const handleCopy = () => {
    emit('copy')
    copied.value = true
    setTimeout(() => {
      copied.value = false
    }, 2000)
  }

  const handleFocus = (event: FocusEvent) => {
    ;(event.target as HTMLInputElement).select()
  }

  const parseExpiryValue = (value: string): number | null => {
    if (value === 'never') return null
    const seconds = Number.parseInt(value, 10)
    return Number.isFinite(seconds) && seconds > 0 ? seconds : 30 * 24 * 60 * 60
  }

  const updateExpiryValue = (value: string | number) => {
    const nextValue = String(value)
    emit('update:expiryValue', nextValue)

    if (props.link && isGeneratedMode.value) {
      emit('generate', {
        expiresIn: parseExpiryValue(nextValue),
        forceNew: true
      })
    }
  }

  const emitGenerateWithExpiry = () =>
    emit('generate', {
      expiresIn: parseExpiryValue(props.expiryValue),
      forceNew: true
    })

  const emitNetworkClick = (network: string) => emit('networkClick', network)
  const imageRenderVersion = '2026-03-08c'

  const buildImageUrl = (options: {
    variant: 'default' | 'flat' | 'transparent'
    style: 'map' | 'poster' | 'crest' | 'pulse'
  }) => {
    if (!shareToken.value) return ''
    const params = new URLSearchParams()
    if (options.variant !== 'default') params.set('variant', options.variant)
    if (options.style !== 'map') params.set('style', options.style)
    params.set('v', imageRenderVersion)
    const query = params.toString()
    return `/api/share/workouts/${shareToken.value}/image${query ? `?${query}` : ''}`
  }

  const variantConfigById = computed(
    () =>
      new Map<
        string,
        {
          variant: 'default' | 'flat' | 'transparent'
          style: 'map' | 'poster' | 'crest' | 'pulse'
        }
      >(
        imageVariants.value.map((item) => [
          item.id,
          {
            variant: (item.id === 'flat'
              ? 'flat'
              : item.id.includes('transparent')
                ? 'transparent'
                : item.id === 'transparent'
                  ? 'transparent'
                  : 'default') as 'default' | 'flat' | 'transparent',
            style: (item.id.startsWith('poster')
              ? 'poster'
              : item.id.startsWith('crest')
                ? 'crest'
                : item.id.startsWith('pulse')
                  ? 'pulse'
                  : 'map') as 'map' | 'poster' | 'crest' | 'pulse'
          }
        ])
      )
  )

  const handleOpenImage = async (imageId: string = 'default') => {
    const config = variantConfigById.value.get(imageId) || { variant: 'default', style: 'map' }
    const imageUrl = buildImageUrl(config)
    if (!imageUrl) return

    if (
      import.meta.client &&
      typeof navigator !== 'undefined' &&
      typeof navigator.share === 'function'
    ) {
      try {
        await navigator.share({
          title: props.shareTitle,
          url: imageUrl
        })
        return
      } catch (error: any) {
        if (error?.name === 'AbortError') return
      }
    }

    window.open(imageUrl, '_blank', 'noopener,noreferrer')
  }
</script>
