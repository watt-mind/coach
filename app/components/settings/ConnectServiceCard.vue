<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar :title="title">
        <template #leading>
          <UButton icon="i-ph-arrow-left-bold" variant="ghost" color="neutral" :to="backTo">
            {{ back() }}
          </UButton>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="w-full max-w-2xl mx-auto">
        <UCard>
          <div class="space-y-6">
            <div class="flex items-center gap-4">
              <div
                class="h-12 shrink-0 rounded-lg bg-white p-1.5 ring-1 ring-default"
                :class="wideLogo ? 'w-28' : 'w-12'"
              >
                <img
                  :src="logo"
                  :alt="tr('connect_logo_alt', '{provider} Logo', { provider })"
                  class="size-full rounded-md object-contain"
                />
              </div>
              <p class="min-w-0 text-sm text-muted">{{ description }}</p>
            </div>

            <slot name="notice" />

            <section v-for="list in lists" :key="list.title">
              <h2 class="mb-2 text-base font-semibold text-highlighted">{{ list.title }}</h2>
              <ul class="space-y-2 text-sm text-muted">
                <li v-for="item in list.items" :key="item" class="flex items-start gap-2">
                  <UIcon name="i-ph-check-bold" class="mt-0.5 size-4 shrink-0 text-primary" />
                  <span>{{ item }}</span>
                </li>
              </ul>
            </section>

            <slot />

            <div v-if="info" class="flex gap-3">
              <UIcon name="i-ph-info-bold" class="mt-0.5 size-5 shrink-0 text-muted" />
              <p class="text-sm text-muted">{{ info }}</p>
            </div>
          </div>

          <template #footer>
            <div class="flex flex-wrap justify-end gap-3">
              <UButton :to="backTo" color="neutral" variant="outline">{{ cancel() }}</UButton>
              <UButton :loading="loading" :disabled="disabled" @click="emit('connect')">
                {{ submitText }}
              </UButton>
            </div>
          </template>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>

<script setup lang="ts">
  const props = defineProps<{
    title: string
    /** Name of the service as it writes itself */
    provider: string
    logo: string
    /** For services that only have a wordmark */
    wideLogo?: boolean
    description: string
    /** What the athlete gets from the connection */
    features?: string[]
    permissions?: string[]
    info?: string
    backTo: string
    submitText: string
    loading?: boolean
    disabled?: boolean
  }>()

  const emit = defineEmits<{ connect: [] }>()

  const { tr, back, cancel } = useConnectI18n('')

  const lists = computed(() =>
    [
      { title: tr('connect_what_youll_get', `What you'll get:`), items: props.features },
      {
        title: tr('connect_permissions_title', `Permissions we'll request:`),
        items: props.permissions
      }
    ].filter((list) => list.items?.length)
  )
</script>
