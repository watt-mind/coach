<script setup lang="ts">
  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  const url = ref('')
  const method = ref('GET')
  const loading = ref(false)
  const result = ref<any>(null)

  const methods = ['GET', 'POST', 'PUT', 'DELETE', 'HEAD', 'PATCH']

  async function handlePing() {
    if (!url.value) return

    loading.value = true
    result.value = null

    try {
      const data = await $fetch<any, string & {}>('/api/admin/debug/ping', {
        method: 'POST',
        body: { url: url.value, method: method.value }
      })
      result.value = data
    } catch (e: any) {
      // This catch handles API errors (e.g. 403 Forbidden), not the fetch result itself which is handled by the API
      result.value = {
        success: false,
        error: e.message || 'Unknown error occurred calling the API'
      }
    } finally {
      loading.value = false
    }
  }

  const statusColor = computed(() => {
    if (!result.value) return 'neutral'
    if (result.value.success) return 'success'
    if (result.value.status >= 400 && result.value.status < 500) return 'warning'
    return 'error'
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Network Ping Debug"
        ><template #leading><UDashboardSidebarCollapse /></template
      ></UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6">
        <UCard>
          <template #header>
            <div class="flex items-center gap-2">
              <UIcon name="i-ph-globe-bold" class="w-5 h-5 text-muted" />
              <h3 class="text-base font-semibold leading-6 text-highlighted">
                Server-Side Request
              </h3>
            </div>
          </template>

          <form
            class="flex flex-col sm:flex-row gap-4 items-start sm:items-end"
            @submit.prevent="handlePing"
          >
            <UFormField label="Method" name="method" class="w-full sm:w-32">
              <USelect v-model="method" :items="methods" />
            </UFormField>

            <UFormField label="Target URL" name="url" class="flex-1 w-full" required>
              <UInput
                v-model="url"
                placeholder="https://api.example.com/health"
                icon="i-ph-link-bold"
                class="w-full"
              />
            </UFormField>

            <UButton
              type="submit"
              label="Ping"
              color="primary"
              :loading="loading"
              icon="i-ph-paper-plane-tilt-bold"
              class="w-full sm:w-auto"
            />
          </form>
        </UCard>

        <UCard v-if="result" :ui="{ body: 'p-0' }">
          <template #header>
            <div class="flex items-center justify-between">
              <h3 class="font-semibold text-highlighted flex items-center gap-2">
                Result
                <UBadge :color="statusColor" variant="subtle" size="xs">
                  {{
                    result.status ? `${result.status} ${result.statusText || ''}` : 'Network Error'
                  }}
                </UBadge>
              </h3>
              <div class="text-xs text-muted font-mono">{{ result.duration }}ms</div>
            </div>
          </template>

          <div v-if="result.error" class="p-4 bg-error/10 border-b border-error/30">
            <p class="text-sm text-error font-medium">Error: {{ result.error }}</p>
            <p v-if="result.code" class="text-xs text-error mt-1 font-mono">
              Code: {{ result.code }}
            </p>
          </div>

          <div v-if="result.headers" class="border-b border-default">
            <UAccordion
              :items="[
                { label: 'Response Headers', slot: 'headers', icon: 'i-ph-list-bullets-bold' }
              ]"
            >
              <template #headers>
                <div class="p-4 bg-muted max-h-48 overflow-y-auto font-mono text-xs">
                  <div v-for="(val, key) in result.headers" :key="key" class="flex gap-2">
                    <span class="text-muted shrink-0">{{ key }}:</span>
                    <span class="text-highlighted break-all">{{ val }}</span>
                  </div>
                </div>
              </template>
            </UAccordion>
          </div>

          <div class="p-0">
            <div class="px-4 py-2 bg-muted border-b border-default text-xs font-medium text-muted">
              Response Body
            </div>
            <pre
              class="p-4 bg-muted border-t border-default text-default overflow-x-auto max-w-full break-all text-xs font-mono whitespace-pre-wrap max-h-[500px]"
              >{{ result.body || '(Empty body)' }}</pre>
          </div>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
