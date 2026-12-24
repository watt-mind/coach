<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  defineProps<{
    title: string
    name: string
    avatar?: string | null
    /** Brand or place, under the title. */
    details?: string | null
    lead?: string | null
    coverUrl?: string | null
    coverAlt?: string | null
    /** The name beside the photo, for pages whose title is something else. */
    showName?: boolean
  }>()

  const { t } = useTranslate('public-coach')
</script>

<template>
  <section class="brand-surface bg-default">
    <div
      class="public-wrap grid items-center gap-8 pt-8 pb-12 @4xl:gap-16 @4xl:pt-12 @4xl:pb-20"
      :class="coverUrl ? '@4xl:grid-cols-[minmax(0,6fr)_minmax(0,5fr)]' : ''"
    >
      <div class="min-w-0">
        <div class="flex items-center gap-4">
          <UAvatar
            :src="avatar || undefined"
            :alt="name"
            :class="showName ? 'size-16 text-xl' : 'size-20 text-2xl @4xl:size-24'"
          />
          <div v-if="showName" class="min-w-0">
            <p class="text-lg font-semibold break-words text-highlighted">{{ name }}</p>
            <p v-if="details" class="break-words text-muted">{{ details }}</p>
          </div>
        </div>
        <h1 class="public-title mt-6 break-words">{{ title }}</h1>
        <p v-if="details && !showName" class="mt-4 text-lg font-medium break-words text-toned">
          {{ details }}
        </p>
        <p v-if="lead" class="public-lead mt-4 break-words">{{ lead }}</p>
        <slot />
      </div>
      <img
        v-if="coverUrl"
        :src="coverUrl"
        :alt="coverAlt || t('pp_cover_image')"
        class="aspect-[3/2] w-full rounded-xl object-cover"
      />
    </div>
  </section>
</template>
