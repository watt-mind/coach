<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('common')

  definePageMeta({
    layout: 'docs',
    // The docs background is always dark. This forces the mode without changing the saved choice.
    colorMode: 'dark'
  })

  useSeoMeta({
    title: () => t.value('docs_hub_title'),
    description: () => t.value('docs_hub_description')
  })
</script>

<template>
  <div class="max-w-4xl mx-auto">
    <header class="mb-12">
      <h1 class="text-4xl font-extrabold text-gray-900 dark:text-white mb-4 tracking-tight">
        {{ t('docs_index_heading') }}
      </h1>
      <p class="text-xl text-gray-500 dark:text-gray-400">{{ t('docs_index_intro') }}</p>
    </header>

    <div class="grid grid-cols-1 gap-8 mt-8">
      <!-- Athlete Card -->
      <UCard
        v-press
        class="hover:ring-2 hover:ring-primary-500 transition-all cursor-pointer group flex flex-col h-full"
        @click="
          () => {
            void navigateTo('/documentation/athletes')
          }
        "
      >
        <template #header>
          <div class="flex items-center gap-3">
            <div
              class="p-2 bg-primary-50 dark:bg-primary-950/30 rounded-lg group-hover:bg-primary-100 dark:group-hover:bg-primary-900/50 transition-colors"
            >
              <UIcon name="i-ph-users-bold" class="size-6 text-primary-600 dark:text-primary-400" />
            </div>
            <h2 class="font-bold text-lg">{{ t('docs_index_athletes') }}</h2>
          </div>
        </template>

        <p class="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
          {{ t('docs_index_athletes_desc') }}
        </p>

        <template #footer>
          <div
            class="flex items-center text-primary-600 dark:text-primary-400 font-medium text-sm group-hover:gap-2 transition-all"
          >
            {{ t('docs_index_browse_athletes') }}<UIcon name="i-ph-arrow-right-bold" class="ml-1" />
          </div>
        </template>
      </UCard>

      <!-- Coach Card -->
      <UCard
        v-press
        class="hover:ring-2 hover:ring-primary-500 transition-all cursor-pointer group flex flex-col h-full"
        @click="
          () => {
            void navigateTo('/documentation/coaches')
          }
        "
      >
        <template #header>
          <div class="flex items-center gap-3">
            <div
              class="p-2 bg-primary-50 dark:bg-primary-950/30 rounded-lg group-hover:bg-primary-100 dark:group-hover:bg-primary-900/50 transition-colors"
            >
              <UIcon
                name="i-ph-graduation-cap-bold"
                class="size-6 text-primary-600 dark:text-primary-400"
              />
            </div>
            <h2 class="font-bold text-lg">{{ t('docs_index_coaches') }}</h2>
          </div>
        </template>

        <p class="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
          {{ t('docs_index_coaches_desc') }}
        </p>

        <template #footer>
          <div
            class="flex items-center text-primary-600 dark:text-primary-400 font-medium text-sm group-hover:gap-2 transition-all"
          >
            {{ t('docs_index_browse_coaches') }}<UIcon name="i-ph-arrow-right-bold" class="ml-1" />
          </div>
        </template>
      </UCard>

      <!-- Developer Card -->
      <UCard
        v-press
        class="hover:ring-2 hover:ring-primary-500 transition-all cursor-pointer group flex flex-col h-full"
        @click="
          () => {
            void navigateTo('/documentation/developers')
          }
        "
      >
        <template #header>
          <div class="flex items-center gap-3">
            <div
              class="p-2 bg-primary-50 dark:bg-primary-950/30 rounded-lg group-hover:bg-primary-100 dark:group-hover:bg-primary-900/50 transition-colors"
            >
              <UIcon name="i-ph-code-bold" class="size-6 text-primary-600 dark:text-primary-400" />
            </div>
            <h2 class="font-bold text-lg">{{ t('docs_index_developers') }}</h2>
          </div>
        </template>

        <p class="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
          {{ t('docs_index_developers_desc') }}
        </p>

        <template #footer>
          <div
            class="flex items-center text-primary-600 dark:text-primary-400 font-medium text-sm group-hover:gap-2 transition-all"
          >
            {{ t('docs_index_browse_developers')
            }}<UIcon name="i-ph-arrow-right-bold" class="ml-1" />
          </div>
        </template>
      </UCard>

      <!-- Help Card -->
      <UCard
        v-press
        class="hover:ring-2 hover:ring-primary-500 transition-all cursor-pointer group flex flex-col h-full"
        @click="
          () => {
            void navigateTo('/documentation/help')
          }
        "
      >
        <template #header>
          <div class="flex items-center gap-3">
            <div
              class="p-2 bg-primary-50 dark:bg-primary-950/30 rounded-lg group-hover:bg-primary-100 dark:group-hover:bg-primary-900/50 transition-colors"
            >
              <UIcon
                name="i-ph-question-bold"
                class="size-6 text-primary-600 dark:text-primary-400"
              />
            </div>
            <h2 class="font-bold text-lg">{{ t('docs_index_help') }}</h2>
          </div>
        </template>

        <p class="text-sm text-gray-600 dark:text-gray-400 leading-relaxed">
          {{ t('docs_index_help_desc') }}
        </p>

        <template #footer>
          <div
            class="flex items-center text-primary-600 dark:text-primary-400 font-medium text-sm group-hover:gap-2 transition-all"
          >
            {{ t('docs_index_browse_help') }}<UIcon name="i-ph-arrow-right-bold" class="ml-1" />
          </div>
        </template>
      </UCard>
    </div>

    <div class="mt-16 pt-8 border-t border-gray-100 dark:border-gray-900">
      <h3 class="text-sm font-bold uppercase tracking-wider text-gray-400 mb-6">
        {{ t('docs_index_quick_links') }}
      </h3>
      <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
        <UButton
          to="/documentation/athletes/getting-started"
          variant="ghost"
          color="neutral"
          class="justify-start"
          >{{ t('docs_index_getting_started') }}</UButton
        >
        <UButton
          to="/documentation/athletes/integrations"
          variant="ghost"
          color="neutral"
          class="justify-start"
          >{{ t('docs_index_integrations') }}</UButton
        >
        <UButton
          to="/documentation/athletes/training-plans"
          variant="ghost"
          color="neutral"
          class="justify-start"
          >{{ t('docs_index_training_plans') }}</UButton
        >
        <UButton
          to="/documentation/athletes/mcp-server"
          variant="ghost"
          color="neutral"
          class="justify-start"
          >{{ t('docs_index_ai_assistants') }}</UButton
        >
        <UButton
          to="/documentation/coaches"
          variant="ghost"
          color="neutral"
          class="justify-start"
          >{{ t('docs_index_coach_guides') }}</UButton
        >
        <UButton
          to="/documentation/developers/api-reference"
          variant="ghost"
          color="neutral"
          class="justify-start"
          >{{ t('docs_index_api_reference') }}</UButton
        >
        <UButton
          to="/documentation/help/faq"
          variant="ghost"
          color="neutral"
          class="justify-start"
          >{{ t('docs_index_faq') }}</UButton
        >
        <UButton
          to="https://github.com/watt-mind/coach"
          target="_blank"
          variant="ghost"
          color="neutral"
          class="justify-start"
          >{{ t('docs_index_github') }}</UButton
        >
      </div>
    </div>
  </div>
</template>
