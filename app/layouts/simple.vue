<script setup lang="ts">
  import '~/assets/css/public.css'
</script>

<!-- One task on one card: consent, sign-in for apps, unsubscribe. -->
<template>
  <div class="public-site flex min-h-screen flex-col bg-canvas text-default">
    <header class="brand-surface bg-default">
      <div class="public-wrap flex h-16 items-center">
        <NuxtLink to="/" class="py-3">
          <img
            src="/media/logo-lettering-dark.svg"
            alt="Coach Watts"
            width="688"
            height="55"
            class="h-[18px] w-auto"
          />
        </NuxtLink>
      </div>
    </header>
    <main class="flex flex-1 flex-col justify-center px-4 py-10 sm:px-6">
      <div
        class="mx-auto w-full max-w-[480px] rounded-xl border border-default bg-default px-5 py-8 sm:px-10"
      >
        <slot />
      </div>
    </main>
  </div>
</template>
