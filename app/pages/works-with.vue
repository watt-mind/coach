<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'

  definePageMeta({
    layout: 'public',
    auth: false,
    startInPage: true
  })

  const { t } = useTranslate('works-with')

  useHead(
    computed(() => ({
      title: t.value('meta_title'),
      meta: [{ name: 'description', content: t.value('meta_description') }]
    }))
  )

  interface Connection {
    name: string
    descKey: string
    logo?: string
    icon?: string
  }

  // Services an athlete can connect today. WHOOP takes no new connections.
  const GROUPS: { id: string; connections: Connection[] }[] = [
    {
      id: 'workouts',
      connections: [
        {
          name: 'Garmin Connect',
          logo: '/images/logos/garmin_connect_128.png',
          descKey: 'garmin_desc'
        },
        { name: 'Strava', logo: '/images/logos/strava.svg', descKey: 'strava_desc' },
        { name: 'Intervals.icu', logo: '/images/logos/intervals.png', descKey: 'intervals_desc' },
        { name: 'Wahoo', logo: '/images/logos/wahoo_logo_square.jpeg', descKey: 'wahoo_desc' },
        { name: 'Polar', logo: '/images/logos/polar_logo_square.png', descKey: 'polar_desc' },
        { name: 'ROUVY', logo: '/images/logos/rouvy-symbol-rgb.svg', descKey: 'rouvy_desc' }
      ]
    },
    {
      id: 'recovery',
      connections: [
        { name: 'Oura', logo: '/images/logos/oura.svg', descKey: 'oura_desc' },
        { name: 'Withings', logo: '/images/logos/withings.png', descKey: 'withings_desc' }
      ]
    },
    {
      id: 'nutrition',
      connections: [
        { name: 'Yazio', logo: '/images/logos/yazio_square.webp', descKey: 'yazio_desc' },
        { name: 'Fitbit', logo: '/images/logos/fitbit_square.png', descKey: 'fitbit_desc' }
      ]
    },
    {
      id: 'strength',
      connections: [
        { name: 'Hevy', logo: '/images/logos/hevy-icon.png', descKey: 'hevy_desc' },
        { name: 'Liftosaur', logo: '/images/logos/liftosaur.svg', descKey: 'liftosaur_desc' }
      ]
    },
    {
      id: 'messaging',
      connections: [{ name: 'Telegram', icon: 'i-simple-icons-telegram', descKey: 'telegram_desc' }]
    }
  ]

  const searchQuery = ref('')

  const groups = computed(() => {
    const query = searchQuery.value.trim().toLowerCase()
    return GROUPS.map((group) => ({
      id: group.id,
      connections: group.connections
        .map((connection) => ({ ...connection, description: t.value(connection.descKey) }))
        .filter((connection) =>
          `${connection.name} ${connection.description}`.toLowerCase().includes(query)
        )
    })).filter((group) => group.connections.length)
  })
</script>

<template>
  <div>
    <section class="brand-surface bg-default">
      <div class="public-wrap py-10 lg:py-16">
        <h1 class="public-title">{{ t('title') }}</h1>
        <p class="public-lead mt-4">{{ t('hero_desc') }}</p>
        <div class="mt-6 flex flex-wrap gap-3">
          <UButton to="/join" size="xl" class="public-action">{{ t('hero_cta_start') }}</UButton>
          <UButton
            to="/documentation"
            size="xl"
            class="public-action"
            color="neutral"
            variant="outline"
            >{{ t('hero_cta_api') }}</UButton
          >
        </div>
      </div>
    </section>

    <section class="public-section">
      <div class="public-wrap">
        <UInput
          v-model="searchQuery"
          type="search"
          icon="i-ph-magnifying-glass"
          size="xl"
          class="w-full max-w-sm"
          :placeholder="t('search_placeholder')"
          :aria-label="t('search_placeholder')"
        />

        <p v-if="!groups.length" class="mt-8 text-muted" role="status">{{ t('search_empty') }}</p>

        <div
          v-for="group in groups"
          :key="group.id"
          class="mt-10 grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2.5fr)] lg:gap-10"
        >
          <h2 class="text-2xl font-semibold text-highlighted">{{ t(`group_${group.id}`) }}</h2>
          <ul
            class="divide-y divide-default rounded-xl border border-default bg-default px-4 sm:px-6"
          >
            <li
              v-for="connection in group.connections"
              :key="connection.name"
              class="flex items-center gap-4 py-4"
            >
              <!-- Logos are drawn for a light ground and must not be recoloured. -->
              <span
                class="flex size-14 shrink-0 items-center justify-center rounded-lg bg-white p-1.5 text-black ring ring-default"
              >
                <UIcon v-if="connection.icon" :name="connection.icon" class="size-8" />
                <img
                  v-else
                  :src="connection.logo"
                  alt=""
                  width="44"
                  height="44"
                  loading="lazy"
                  decoding="async"
                  class="size-full object-contain"
                />
              </span>
              <div class="min-w-0 break-words hyphens-auto">
                <h3 class="text-lg font-semibold text-highlighted">{{ connection.name }}</h3>
                <p class="text-muted">{{ connection.description }}</p>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </section>

    <section class="public-section bg-default">
      <div class="public-wrap grid gap-10 lg:grid-cols-2">
        <div v-for="use in ['recovery', 'export']" :key="use">
          <h2 class="public-heading">{{ t(`use_${use}_title`) }}</h2>
          <p class="public-lead mt-4">{{ t(`use_${use}_desc`) }}</p>
        </div>
      </div>
    </section>
  </div>
</template>
