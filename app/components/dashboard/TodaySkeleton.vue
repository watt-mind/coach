<template>
  <div class="mx-auto max-w-7xl space-y-3 sm:space-y-5" aria-busy="true">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ $t({ key: 'navigation_section_today', ns: 'common' }) }}
      </h1>
      <USkeleton class="mt-1 h-4 w-32" />
    </header>
    <div
      class="grid gap-6 rounded-xl border border-default bg-default p-4 sm:p-6 lg:grid-cols-[minmax(0,1fr)_21rem] lg:gap-8"
    >
      <div>
        <div class="flex items-center gap-3">
          <USkeleton class="size-12 rounded-lg" />
          <div v-if="summary" class="min-w-0 flex-1">
            <h2 class="break-words text-2xl font-semibold text-highlighted">{{ summary.title }}</h2>
            <p v-if="summary.details" class="text-sm text-muted">{{ summary.details }}</p>
          </div>
          <div v-else class="flex-1 space-y-2">
            <USkeleton class="h-7 w-1/2" />
            <USkeleton class="h-4 w-1/3" />
          </div>
        </div>
        <USkeleton class="mt-4 h-20 w-full sm:h-36" />
      </div>
      <div class="space-y-3 border-t border-default pt-5 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
        <USkeleton class="h-4 w-24" />
        <USkeleton class="h-8 w-3/4" />
        <USkeleton class="h-14 w-full" />
        <USkeleton class="h-9 w-28" />
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
  defineProps<{ summary?: { title: string; details: string } | null }>()
</script>
