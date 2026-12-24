<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('settings')
  const route = useRoute()

  definePageMeta({
    middleware: 'auth'
  })

  useHead(
    computed(() => ({
      title: t.value('settings_meta_title'),
      meta: [
        {
          name: 'description',
          content: t.value('settings_meta_description')
        }
      ]
    }))
  )

  // Redirect to /settings/apps by default
  // Keep OAuth and billing callback query parameters when normalizing the
  // legacy /settings entry point to the Connected Apps page.
  navigateTo({ path: '/settings/apps', query: route.query }, { replace: true })
</script>

<template>
  <div />
</template>
