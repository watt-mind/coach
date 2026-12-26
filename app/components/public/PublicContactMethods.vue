<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { toSafeLinkUrl } from '../../../shared/safe-url'

  defineProps<{ methods: any[] }>()

  const { t } = useTranslate('public-coach')

  function defaultMethodLabel(type?: string | null) {
    if (type === 'phone') return t.value('pp_phone')
    if (type === 'email') return t.value('pp_email')
    return t.value('pp_link')
  }

  function iconForMethod(type?: string | null) {
    if (type === 'phone') return 'i-ph-phone-bold'
    if (type === 'email') return 'i-ph-envelope-simple-bold'
    return 'i-ph-link-bold'
  }

  function resolveMethodHref(method: any): string | null {
    const value = typeof method?.value === 'string' ? method.value.trim() : ''
    if (!value) return null
    if (method.type === 'phone') {
      return /^[+\d()[\]\-.\s]{6,}$/.test(value) ? `tel:${value}` : null
    }
    if (method.type === 'email') {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? `mailto:${value}` : null
    }
    return toSafeLinkUrl(value)
  }
</script>

<template>
  <ul v-if="methods.length">
    <li v-for="method in methods" :key="method.id" class="border-t border-default last:border-b">
      <a
        v-if="resolveMethodHref(method)"
        :href="resolveMethodHref(method)!"
        :target="method.type === 'link' ? '_blank' : undefined"
        :rel="method.type === 'link' ? 'noopener noreferrer' : undefined"
        class="group flex items-center gap-4 py-4"
      >
        <UIcon :name="iconForMethod(method.type)" class="size-5 shrink-0 text-primary" />
        <span class="min-w-0">
          <span
            class="block font-semibold break-words text-highlighted underline-offset-4 group-hover:underline"
            >{{ method.label || defaultMethodLabel(method.type) }}</span
          >
          <span class="block truncate text-muted">{{ method.value }}</span>
        </span>
      </a>
      <div v-else class="flex items-center gap-4 py-4">
        <UIcon :name="iconForMethod(method.type)" class="size-5 shrink-0 text-primary" />
        <span class="min-w-0">
          <span class="block font-semibold break-words text-highlighted">{{
            method.label || defaultMethodLabel(method.type)
          }}</span>
          <span class="block truncate text-muted">{{ method.value }}</span>
        </span>
      </div>
    </li>
  </ul>
</template>
