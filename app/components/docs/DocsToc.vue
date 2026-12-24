<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  interface TocLink {
    id: string
    text: string
    depth: number
    children?: TocLink[]
  }

  defineProps<{
    links: TocLink[]
  }>()

  const route = useRoute()
  const activeId = ref('')

  // Simple intersection observer to highlight active section
  onMounted(() => {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            activeId.value = entry.target.id
          }
        })
      },
      { rootMargin: '0% 0% -80% 0%' }
    )

    document.querySelectorAll('h2, h3').forEach((el) => {
      observer.observe(el)
    })

    onUnmounted(() => observer.disconnect())
  })
</script>

<template>
  <aside
    class="sticky top-(--header-height) max-h-[calc(100vh-var(--header-height))] overflow-y-auto py-10"
  >
    <h2 class="mb-3 text-sm font-semibold text-highlighted">{{ t('docs_toc_title') }}</h2>

    <nav :aria-label="t('docs_toc_title')">
      <template v-for="link in links" :key="link.id">
        <a
          v-for="item in [link, ...(link.children ?? [])]"
          :key="item.id"
          :href="`#${item.id}`"
          class="block border-l-2 py-1.5 text-sm"
          :class="[
            item === link ? 'pl-3' : 'pl-6',
            activeId === item.id
              ? 'border-primary font-medium text-primary'
              : 'border-default text-muted hover:text-highlighted'
          ]"
        >
          {{ item.text }}
        </a>
      </template>
    </nav>
  </aside>
</template>
