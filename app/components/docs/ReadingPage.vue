<script setup lang="ts">
  defineProps<{
    title: string
    subtitle?: string
  }>()
</script>

<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <h1 class="public-title">{{ title }}</h1>
        <p v-if="subtitle" class="public-lead mt-4">{{ subtitle }}</p>
      </div>
    </section>

    <div class="bg-default py-10 lg:py-16">
      <div class="public-wrap">
        <div class="reading">
          <slot />
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
  /* About 70 characters to a line. */
  .reading {
    max-width: 60ch;
    font-size: 17px;
    line-height: 1.65;
    overflow-wrap: break-word;
  }

  .reading :deep(> * + *) {
    margin-top: 2.5rem;
  }

  .reading :deep(> div :is(p, ul, ol, div) + :is(p, ul, ol, div)) {
    margin-top: 1rem;
  }

  .reading :deep(:is(h2, h3)) {
    font-weight: 600;
    line-height: 1.25;
    color: var(--ui-text-highlighted);
    text-wrap: balance;
  }

  .reading :deep(h2) {
    margin-bottom: 1rem;
    font-size: 1.5rem;
    letter-spacing: -0.02em;
  }

  .reading :deep(h3) {
    margin-top: 1.5rem;
    margin-bottom: 0.5rem;
    font-size: 1.125rem;
  }

  .reading :deep(ul) {
    list-style: disc;
    padding-left: 1.25rem;
  }

  .reading :deep(li + li) {
    margin-top: 0.5rem;
  }

  .reading :deep(strong) {
    font-weight: 600;
    color: var(--ui-text-highlighted);
  }

  /* Lines of an address belong together. */
  .reading :deep(.address p) {
    margin-top: 0;
  }

  .reading :deep(:is(p, li) a) {
    color: var(--ui-primary);
    text-decoration: underline;
    text-underline-offset: 3px;
  }

  .reading :deep(table) {
    width: 100%;
    border-collapse: collapse;
    font-size: 0.9375rem;
    text-align: left;
  }

  .reading :deep(:is(th, td)) {
    border-bottom: 1px solid var(--ui-border);
    padding: 0.75rem 0.75rem 0.75rem 0;
    vertical-align: top;
    overflow-wrap: anywhere;
  }

  .reading :deep(th) {
    font-weight: 600;
    color: var(--ui-text-highlighted);
  }
</style>
