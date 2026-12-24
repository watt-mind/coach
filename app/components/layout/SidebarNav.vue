<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    activeNavIcon,
    findActiveNavPage,
    navPageLocation,
    type AppNavPage,
    type AppNavSection
  } from '~/utils/app-navigation'

  const props = defineProps<{
    sections: AppNavSection[]
    collapsed?: boolean
    label: (key: string, fallback: string) => string
  }>()

  const emit = defineEmits<{ navigate: [path: string, label: string] }>()

  const { t } = useTranslate('common')
  const route = useRoute()

  const active = computed(() => findActiveNavPage(props.sections, route.path, route.query?.focus))

  // The section of the open page is unfolded. Toggles hold until another section is opened.
  const toggled = ref<Record<string, boolean>>({})
  watch(
    () => active.value?.section.id,
    () => {
      toggled.value = {}
    }
  )
  const isActiveSection = (section: AppNavSection) => active.value?.section.id === section.id
  const isActivePage = (page: AppNavPage) => active.value?.page === page
  const isOpen = (section: AppNavSection) => toggled.value[section.id] ?? isActiveSection(section)

  function toggle(section: AppNavSection) {
    toggled.value = { ...toggled.value, [section.id]: !isOpen(section) }
  }

  function onNavigate(page: AppNavPage) {
    emit('navigate', page.to, props.label(page.labelKey, page.label))
  }
</script>

<template>
  <nav
    class="min-h-0 flex-1 overflow-y-auto overscroll-contain"
    :aria-label="label('navigation_sidebar_title', 'Navigation')"
  >
    <ul v-if="collapsed" class="flex flex-col items-center gap-1">
      <li v-for="section in sections" :key="section.id">
        <UPopover
          mode="hover"
          :open-delay="100"
          :close-delay="150"
          :content="{ side: 'right', align: 'start', sideOffset: 10 }"
        >
          <NuxtLink
            :to="navPageLocation(section.pages[0]!)"
            :aria-label="label(section.labelKey, section.label)"
            :aria-current="isActiveSection(section) ? 'true' : undefined"
            class="flex size-10 items-center justify-center rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-primary"
            :class="
              isActiveSection(section)
                ? 'bg-primary text-inverted'
                : 'text-muted hover:bg-elevated hover:text-highlighted'
            "
            @click="onNavigate(section.pages[0]!)"
          >
            <UIcon
              :name="isActiveSection(section) ? activeNavIcon(section.icon) : section.icon"
              class="size-5"
            />
          </NuxtLink>

          <template #content>
            <div class="min-w-44 p-1.5">
              <p class="px-2.5 py-1.5 text-sm font-semibold text-highlighted">
                {{ label(section.labelKey, section.label) }}
              </p>
              <ul v-if="section.pages.length > 1">
                <li v-for="page in section.pages" :key="page.labelKey">
                  <NuxtLink
                    :to="navPageLocation(page)"
                    :aria-current="isActivePage(page) ? 'page' : undefined"
                    class="flex h-8 items-center rounded-md px-2.5 text-sm transition-colors"
                    :class="
                      isActivePage(page)
                        ? 'bg-primary font-medium text-inverted'
                        : 'text-toned hover:bg-elevated hover:text-highlighted'
                    "
                    @click="onNavigate(page)"
                  >
                    {{ label(page.labelKey, page.label) }}
                  </NuxtLink>
                </li>
              </ul>
            </div>
          </template>
        </UPopover>
      </li>
    </ul>

    <ul v-else class="space-y-0.5">
      <li v-for="section in sections" :key="section.id">
        <div
          class="flex items-center rounded-lg transition-colors"
          :class="
            section.pages.length === 1 && isActiveSection(section)
              ? 'bg-primary'
              : 'hover:bg-elevated'
          "
        >
          <NuxtLink
            :to="navPageLocation(section.pages[0]!)"
            :aria-current="
              section.pages.length === 1 && isActiveSection(section) ? 'page' : undefined
            "
            class="flex min-w-0 flex-1 items-center gap-3 rounded-lg px-2.5 text-base font-medium focus-visible:outline-2 focus-visible:outline-primary max-lg:min-h-11 lg:h-9 lg:text-sm"
            :class="
              isActiveSection(section)
                ? section.pages.length === 1
                  ? 'text-inverted'
                  : 'text-highlighted'
                : 'text-toned'
            "
            @click="onNavigate(section.pages[0]!)"
          >
            <UIcon
              :name="isActiveSection(section) ? activeNavIcon(section.icon) : section.icon"
              class="size-5 shrink-0"
              :class="
                isActiveSection(section)
                  ? section.pages.length === 1
                    ? 'text-inverted'
                    : 'text-primary'
                  : 'text-muted'
              "
            />
            <span class="truncate">{{ label(section.labelKey, section.label) }}</span>
          </NuxtLink>
          <button
            v-if="section.pages.length > 1"
            type="button"
            class="flex shrink-0 items-center justify-center rounded-lg text-dimmed hover:text-highlighted focus-visible:outline-2 focus-visible:outline-primary max-lg:size-11 lg:size-9"
            :aria-expanded="isOpen(section)"
            :aria-controls="`nav-section-${section.id}`"
            :aria-label="`${label(section.labelKey, section.label)}: ${t('a11y_toggle')}`"
            @click="toggle(section)"
          >
            <UIcon
              name="i-lucide-chevron-down"
              class="size-4 transition-transform"
              :class="isOpen(section) || '-rotate-90'"
            />
          </button>
        </div>

        <ul
          v-if="section.pages.length > 1"
          v-show="isOpen(section)"
          :id="`nav-section-${section.id}`"
          class="mb-2 ml-5 mt-0.5 space-y-0.5 border-l border-default pl-3"
        >
          <li v-for="page in section.pages" :key="page.labelKey">
            <NuxtLink
              :to="navPageLocation(page)"
              :aria-current="isActivePage(page) ? 'page' : undefined"
              class="flex items-center rounded-lg px-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-primary max-lg:min-h-11 lg:h-8"
              :class="
                isActivePage(page)
                  ? 'bg-primary font-medium text-inverted'
                  : 'text-muted hover:bg-elevated hover:text-highlighted'
              "
              @click="onNavigate(page)"
            >
              <span class="truncate">{{ label(page.labelKey, page.label) }}</span>
            </NuxtLink>
          </li>
        </ul>
      </li>
    </ul>
  </nav>
</template>
