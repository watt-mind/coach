<template>
  <PublicPlansCatalogPage v-if="isSubtype" :override-subtype="slug" />
  <PublicPlanDetailPage v-else :override-slug="slug" />
</template>

<script setup lang="ts">
  import PublicPlansCatalogPage from '~/components/plans/PublicPlansCatalogPage.vue'
  import PublicPlanDetailPage from '~/components/plans/PublicPlanDetailPage.vue'
  import { getPublicSportBySegment, getPublicSubtypeLabel } from '#shared/public-plans'

  const route = useRoute()
  const slug = computed(() => route.params.slug as string)

  const isSubtype = computed(() => {
    const sportMeta = getPublicSportBySegment(route.params.sport as string)
    if (!sportMeta) return false
    return !!getPublicSubtypeLabel(sportMeta.value, slug.value)
  })

  definePageMeta({
    layout: 'public'
  })
</script>
