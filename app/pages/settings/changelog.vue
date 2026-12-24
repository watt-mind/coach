<template>
  <UCard :ui="profileSettingsCardUi">
    <template #header>
      <div class="flex items-center justify-between">
        <div>
          <h2 class="text-lg font-semibold text-highlighted">
            {{ t('dev_section_version_title') }}
          </h2>
          <p class="text-sm text-muted">
            {{ t('changelog_current_version', { version: buildVersionDisplay }) }}
          </p>
        </div>
      </div>
    </template>

    <div v-if="pending" class="py-8 text-center text-muted">{{ t('changelog_loading') }}</div>

    <div v-else-if="error" class="py-8 text-center text-error">
      {{ t('changelog_load_failed') }}
    </div>

    <div v-else class="max-w-none [&_h1]:hidden">
      <MDC :value="data?.content || ''" :components="components" />
    </div>
  </UCard>
</template>

<script setup lang="ts">
  import { h } from 'vue'
  import { useTranslate } from '@tolgee/vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'

  const { t } = useTranslate('settings')
  const config = useRuntimeConfig()
  const buildVersionDisplay = computed(
    () =>
      (config.public.buildVersion as string) ||
      `v${config.public.version}+${config.public.buildDate}.${config.public.commitHash}.${config.public.buildCodename}`
  )
  const { data, pending, error } = useFetch('/api/changelog')

  // Plain headings: the ones of Nuxt UI are links, and these texts hold links of their own.
  const heading =
    (level: string, look: string) =>
    (props: any, { slots }: any) =>
      h(level, { ...props, class: look }, slots.default?.())
  const components = {
    h2: heading('h2', 'mb-2 mt-8 text-lg font-semibold text-highlighted'),
    h3: heading('h3', 'mb-1 mt-4 text-sm font-semibold text-highlighted')
  }

  useHead(
    computed(() => ({
      title: t.value('changelog_meta_title'),
      meta: [{ name: 'description', content: t.value('changelog_meta_description') }]
    }))
  )
</script>
