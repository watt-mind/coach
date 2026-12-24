<template>
  <div
    class="min-h-screen flex flex-col justify-center bg-(--ui-canvas) px-4 py-10 sm:px-6 lg:px-8"
  >
    <div class="sm:mx-auto sm:w-full sm:max-w-[480px]">
      <div class="rounded-2xl border border-default bg-default px-5 py-8 shadow-xs sm:px-10">
        <slot />
      </div>
    </div>
  </div>
</template>
