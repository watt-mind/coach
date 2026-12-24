<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import PublicLineList from './PublicLineList.vue'
  import PublicQuote from './PublicQuote.vue'
  import PublicTagList from './PublicTagList.vue'

  defineProps<{
    proof?: {
      specialties?: string[]
      credentials?: string[]
      testimonial?: { quote: string; authorName: string; authorRole?: string | null } | null
    } | null
  }>()

  const { t } = useTranslate('public-coach')
</script>

<!-- What a coach can show for themselves. Renders nothing for the parts they left out. -->
<template>
  <div v-if="proof?.specialties?.length">
    <h3 class="mb-3 text-xl font-semibold text-highlighted">{{ t('specialties') }}</h3>
    <PublicTagList :items="proof.specialties.slice(0, 6)" />
  </div>
  <div v-if="proof?.credentials?.length">
    <h3 class="mb-3 text-xl font-semibold text-highlighted">{{ t('credentials') }}</h3>
    <PublicLineList :items="proof.credentials.slice(0, 4)" />
  </div>
  <PublicQuote
    v-if="proof?.testimonial"
    :quote="proof.testimonial.quote"
    :name="proof.testimonial.authorName"
    :role="proof.testimonial.authorRole"
  />
</template>
