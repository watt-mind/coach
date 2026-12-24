<template>
  <UDashboardPanel id="developer">
    <template #header>
      <UDashboardNavbar :title="t('portal_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            :label="t('create_new_app')"
            icon="i-heroicons-plus"
            color="primary"
            @click="
              () => {
                isCreateModalOpen = true
              }
            "
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-4 sm:p-6 space-y-6">
        <div>
          <h1 class="text-2xl font-bold text-gray-900 dark:text-white">{{ t('apps_heading') }}</h1>
          <p class="text-sm text-gray-500 dark:text-gray-400 mt-1 font-medium">
            {{ t('apps_intro') }}
          </p>
        </div>

        <div v-if="pending" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <USkeleton v-for="i in 3" :key="i" class="h-48 w-full" />
        </div>

        <div
          v-else-if="apps && apps.length === 0"
          class="text-center py-20 border-2 border-dashed border-gray-200 dark:border-gray-800 rounded-xl"
        >
          <UIcon
            name="i-heroicons-cube"
            class="w-12 h-12 text-gray-300 dark:text-gray-700 mx-auto mb-4"
          />
          <h3 class="text-lg font-medium text-gray-900 dark:text-white">
            {{ t('apps_empty_title') }}
          </h3>
          <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
            {{ t('apps_empty_desc') }}
          </p>
          <UButton
            :label="t('create_new_app')"
            icon="i-heroicons-plus"
            color="primary"
            variant="ghost"
            class="mt-4"
            @click="
              () => {
                isCreateModalOpen = true
              }
            "
          />
        </div>

        <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
          <UCard
            v-for="app in apps"
            :key="app.id"
            class="flex flex-col hover:ring-2 hover:ring-primary-500 transition-shadow cursor-pointer"
            @click="
              () => {
                void navigateTo(`/developer/${app.id}`)
              }
            "
          >
            <div class="flex items-start gap-4">
              <UAvatar
                :src="app.logoUrl || undefined"
                :alt="app.name"
                size="lg"
                icon="i-heroicons-cube"
              />
              <div class="min-w-0">
                <h3 class="font-bold text-gray-900 dark:text-white truncate">{{ app.name }}</h3>
                <p class="text-xs text-gray-500 truncate font-mono">{{ app.clientId }}</p>
              </div>
            </div>
            <p class="text-sm text-gray-600 dark:text-gray-400 mt-4 line-clamp-2 min-h-[3rem]">
              {{ app.description || t('no_description') }}
            </p>
            <template #footer>
              <div class="flex items-center justify-between">
                <UBadge :color="app.isPublic ? 'success' : 'neutral'" variant="subtle">
                  {{ app.isPublic ? t('public') : t('private') }}
                </UBadge>
                <span class="text-xs text-gray-400 font-medium">{{
                  t('user_count', { count: app._count?.consents || 0 })
                }}</span>
              </div>
            </template>
          </UCard>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Create App Modal -->
  <UModal
    v-model:open="isCreateModalOpen"
    :title="t('create_title')"
    :description="t('create_desc')"
  >
    <template #body>
      <UForm
        :schema="createAppSchema"
        :state="createForm"
        class="space-y-4"
        @submit="onCreateSubmit"
      >
        <UFormField :label="t('name')" name="name" required>
          <UInput v-model="createForm.name" :placeholder="t('name_placeholder')" />
        </UFormField>

        <UFormField :label="t('source_name')" name="sourceName" :help="t('source_name_help')">
          <UInput v-model="createForm.sourceName" placeholder="RunGap" />
        </UFormField>

        <UFormField :label="t('description')" name="description">
          <UTextarea v-model="createForm.description" :placeholder="t('description_placeholder')" />
        </UFormField>

        <UFormField :label="t('homepage')" name="homepageUrl">
          <UInput v-model="createForm.homepageUrl" placeholder="https://example.com" />
        </UFormField>

        <UFormField
          :label="t('redirect_uris')"
          name="redirectUris"
          :help="t('redirect_help')"
          required
        >
          <UTextarea v-model="redirectUrisString" placeholder="https://example.com/callback" />
        </UFormField>

        <div class="flex justify-end gap-3 mt-6">
          <UButton
            :label="t('cancel')"
            color="neutral"
            variant="ghost"
            @click="
              () => {
                isCreateModalOpen = false
              }
            "
          />
          <UButton type="submit" :label="t('create_submit')" color="primary" :loading="creating" />
        </div>
      </UForm>
    </template>
  </UModal>

  <!-- Success Modal for Client Secret -->
  <UModal
    v-model:open="isSuccessModalOpen"
    :title="t('created_title')"
    :description="t('created_desc')"
  >
    <template #body>
      <UAlert
        color="warning"
        variant="subtle"
        icon="i-heroicons-exclamation-triangle"
        :title="t('save_secret_title')"
        :description="t('save_secret_desc')"
        class="mb-6"
      />

      <div class="space-y-4">
        <UFormField :label="t('client_id_label')">
          <UInput
            :model-value="newApp?.clientId"
            readonly
            icon="i-heroicons-clipboard"
            @click="
              () => {
                void copyToClipboard(newApp?.clientId, t('client_id_label'))
              }
            "
          />
        </UFormField>

        <UFormField :label="t('client_secret_label')">
          <UInput
            :model-value="newApp?.clientSecret"
            readonly
            :type="isKeyVisible ? 'text' : 'password'"
            icon="i-heroicons-clipboard"
          >
            <template #trailing>
              <UButton
                :aria-label="
                  isKeyVisible
                    ? $t({ key: 'a11y_hide', ns: 'common' })
                    : $t({ key: 'a11y_show', ns: 'common' })
                "
                color="neutral"
                variant="ghost"
                :icon="isKeyVisible ? 'i-heroicons-eye-slash' : 'i-heroicons-eye'"
                size="xs"
                @click="
                  () => {
                    isKeyVisible = !isKeyVisible
                  }
                "
              />
            </template>
          </UInput>
        </UFormField>
        <div class="flex justify-end">
          <UButton
            color="neutral"
            variant="outline"
            icon="i-heroicons-clipboard"
            size="sm"
            @click="
              () => {
                void copyToClipboard(newApp?.clientSecret, t('client_secret_label'))
              }
            "
          >
            {{ t('copy_secret') }}
          </UButton>
        </div>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('secret_saved')"
        color="primary"
        block
        @click="
          () => {
            isSuccessModalOpen = false
          }
        "
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { z } from 'zod'
  import { useTranslate } from '@tolgee/vue'

  const { t } = useTranslate('developer')

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: computed(() => t.value('portal_title')),
    meta: [
      {
        name: 'description',
        content: computed(() => t.value('meta_description'))
      }
    ]
  })

  const toast = useToast()

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: apps,
    pending,
    refresh
  } = (await useAsyncData<any[]>('developer-apps', () =>
    requestFetch('/api/developer/apps')
  )) as any

  const isCreateModalOpen = ref(false)
  const isSuccessModalOpen = ref(false)
  const creating = ref(false)
  const isKeyVisible = ref(false)
  const newApp = ref<any>(null)

  const createAppSchema = z.object({
    name: z.string().min(3).max(50),
    sourceName: z.string().min(1).max(30).optional().or(z.literal('')),
    description: z.string().max(500).optional(),
    homepageUrl: z.string().url().optional().or(z.literal('')),
    redirectUris: z.array(z.string().url()).min(1).max(10)
  })

  const createForm = reactive({
    name: '',
    sourceName: '',
    description: '',
    homepageUrl: '',
    redirectUris: [] as string[]
  })

  const redirectUrisString = ref('')

  watch(redirectUrisString, (val) => {
    createForm.redirectUris = val
      .split('\n')
      .map((s) => s.trim())
      .filter((s) => s !== '')
  })

  async function onCreateSubmit() {
    creating.value = true
    try {
      const data = await $fetch<any, string & {}>('/api/developer/apps', {
        method: 'POST',
        body: createForm
      })

      newApp.value = data
      isCreateModalOpen.value = false
      isSuccessModalOpen.value = true
      refresh()

      // Reset form
      createForm.name = ''
      createForm.sourceName = ''
      createForm.description = ''
      createForm.homepageUrl = ''
      createForm.redirectUris = []
      redirectUrisString.value = ''
    } catch (error: any) {
      toast.add({
        title: t.value('error'),
        description: error.data?.message || t.value('create_failed'),
        color: 'error'
      })
    } finally {
      creating.value = false
    }
  }

  function copyToClipboard(text: string, label: string) {
    if (!text) return
    navigator.clipboard.writeText(text)
    toast.add({
      title: t.value('copied'),
      description: t.value('copied_desc', { label }),
      color: 'success'
    })
  }
</script>
