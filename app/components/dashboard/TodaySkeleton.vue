<template>
  <div class="mx-auto max-w-7xl space-y-3 sm:space-y-5" aria-busy="true">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
        {{ $t({ key: 'navigation_section_today', ns: 'common' }) }}
      </h1>
      <USkeleton class="mt-1 h-4 w-32" />
    </header>
    <div class="grid grid-cols-1 gap-3 sm:gap-5 lg:grid-cols-3">
      <UCard class="lg:col-span-2">
        <div class="flex items-center gap-3">
          <USkeleton class="size-12 rounded-lg" />
          <div class="flex-1 space-y-2">
            <USkeleton class="h-6 w-1/2" />
            <USkeleton class="h-4 w-1/3" />
          </div>
        </div>
        <USkeleton class="mt-6 h-4 w-3/4" />
        <USkeleton class="mt-2 h-4 w-2/3" />
        <USkeleton class="mt-6 h-9 w-28" />
      </UCard>
      <UCard>
        <USkeleton class="h-4 w-1/2" />
        <USkeleton class="mt-3 h-6 w-3/4" />
        <USkeleton class="mt-3 h-4 w-full" />
        <USkeleton class="mt-6 h-6 w-1/3" />
      </UCard>
    </div>
  </div>
</template>
