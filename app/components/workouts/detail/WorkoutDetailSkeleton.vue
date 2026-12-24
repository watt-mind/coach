<template>
  <div class="flex flex-col gap-3 sm:gap-4" aria-hidden="true">
    <div class="space-y-3 pb-1">
      <USkeleton class="h-4 w-56" />
      <USkeleton class="h-8 w-72 max-w-full" />
      <USkeleton class="h-6 w-40" />
    </div>
    <div class="space-y-4 rounded-xl border border-default bg-default p-4 sm:p-6">
      <USkeleton class="h-4 w-28" />
      <div class="max-w-prose space-y-2">
        <USkeleton class="h-6 w-full" />
        <USkeleton class="h-6 w-3/4" />
      </div>
      <USkeleton class="h-7 w-48" />
      <div class="grid gap-4 border-t border-default pt-5 sm:grid-cols-3">
        <USkeleton v-for="index in 3" :key="index" class="h-5 w-full" />
      </div>
    </div>
    <div class="space-y-3 rounded-xl border border-default bg-default p-4 sm:p-5">
      <USkeleton class="h-6 w-36" />
      <USkeleton class="h-52 w-full sm:h-72" />
    </div>
    <div
      class="grid grid-cols-3 gap-4 rounded-xl border border-default bg-default p-4 sm:p-5 lg:grid-cols-6"
    >
      <USkeleton v-for="index in 6" :key="index" class="h-12 w-full" />
    </div>
    <USkeleton v-for="index in 4" :key="index" class="h-14 w-full rounded-xl" />
  </div>
</template>
