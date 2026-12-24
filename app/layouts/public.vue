<script setup lang="ts">
  import PublicHeader from '~/components/layout/PublicHeader.vue'
  import PublicFooter from '~/components/layout/PublicFooter.vue'
  import '~/assets/css/public.css'

  usePublicPageHead()
</script>

<template>
  <div class="public-site flex min-h-screen flex-col overflow-x-clip bg-canvas text-default">
    <PublicHeader />
    <main id="main" class="flex-grow">
      <slot />
    </main>
    <PublicFooter />
  </div>
</template>
