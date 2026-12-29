<script setup lang="ts">
  definePageMeta({
    layout: 'admin',
    middleware: ['auth', 'admin']
  })

  type EnvResponse = {
    system: Record<string, any>
    env: Record<string, string>
    runtimeConfig: {
      public: Record<string, any>
      private: Record<string, any>
    }
  }

  const { data, pending, refresh } = (await (useFetch as any)('/api/admin/debug/env')) as any
  const searchQuery = ref('')

  const filteredRows = computed(() => {
    if (!data.value) return []
    const query = searchQuery.value.toLowerCase()

    const rows = []

    // System Info
    if (data.value.system) {
      for (const [key, value] of Object.entries(data.value.system)) {
        let displayValue = value
        if (key === 'uptime') {
          const hours = Math.floor(Number(value) / 3600)
          const minutes = Math.floor((Number(value) % 3600) / 60)
          displayValue = `${hours}h ${minutes}m (${value}s)`
        } else if (key === 'totalmem' || key === 'freemem') {
          displayValue = `${(Number(value) / 1024 / 1024 / 1024).toFixed(2)} GB`
        } else if (typeof value === 'object') {
          displayValue = JSON.stringify(value)
        }
        rows.push({
          key: `system.${key}`,
          value: displayValue,
          type: 'System Info',
          class: 'text-toned font-semibold'
        })
      }
    }

    // System Env
    if (data.value.env) {
      for (const [key, value] of Object.entries(data.value.env)) {
        rows.push({ key, value, type: 'System Env', class: 'text-muted' })
      }
    }
    // Public Config
    if (data.value.runtimeConfig?.public) {
      for (const [key, value] of Object.entries(data.value.runtimeConfig.public)) {
        rows.push({
          key: `public.${key}`,
          value,
          type: 'Runtime (Public)',
          class: 'text-success'
        })
      }
    }

    // Private Config
    if (data.value.runtimeConfig?.private) {
      for (const [key, value] of Object.entries(data.value.runtimeConfig.private)) {
        rows.push({
          key: `private.${key}`,
          value,
          type: 'Runtime (Private)',
          class: 'text-warning'
        })
      }
    }

    if (!query) return rows

    return rows.filter(
      (row) =>
        row.key.toLowerCase().includes(query) || String(row.value).toLowerCase().includes(query)
    )
  })
</script>

<template>
  <UDashboardPanel>
    <template #header>
      <UDashboardNavbar title="Environment Variables Debug">
        <template #leading><UDashboardSidebarCollapse /></template>
        <template #right>
          <UButton
            aria-label="Refresh"
            icon="i-ph-arrows-clockwise-bold"
            color="neutral"
            variant="ghost"
            :loading="pending"
            @click="() => refresh()"
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div>
        <UCard :ui="{ body: 'p-0 sm:p-0' }">
          <template #header>
            <div class="px-4 py-3">
              <UInput
                v-model="searchQuery"
                icon="i-ph-magnifying-glass-bold"
                placeholder="Search variables and config..."
                class="max-w-md w-full"
              />
            </div>
          </template>

          <div class="overflow-x-auto">
            <table class="min-w-full divide-y divide-default">
              <thead class="bg-muted">
                <tr>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    Key
                  </th>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    Type
                  </th>
                  <th scope="col" class="px-4 py-3 text-left text-xs font-medium text-muted">
                    Value
                  </th>
                </tr>
              </thead>
              <tbody class="bg-default divide-y divide-default">
                <tr
                  v-for="row in filteredRows"
                  :key="row.key + row.type"
                  class="hover:bg-muted transition-colors"
                >
                  <td
                    class="px-4 py-4 whitespace-nowrap text-sm font-medium text-highlighted font-mono select-all"
                  >
                    {{ row.key }}
                  </td>
                  <td class="px-4 py-4 whitespace-nowrap text-xs font-semibold" :class="row.class">
                    {{ row.type }}
                  </td>
                  <td class="px-4 py-4 text-sm text-muted font-mono select-all break-all">
                    {{ row.value }}
                  </td>
                </tr>
                <tr v-if="filteredRows.length === 0">
                  <td colspan="3" class="px-4 py-12 text-center text-sm text-muted">
                    No variables found matching your search.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </UCard>
      </div>
    </template>
  </UDashboardPanel>
</template>
