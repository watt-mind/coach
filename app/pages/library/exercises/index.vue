<template>
  <UDashboardPanel id="exercise-library">
    <template #header>
      <UDashboardNavbar :ui="{ title: 'hidden!' }" :title="t('exercises_title')">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <UButton
            color="primary"
            icon="i-ph-plus-bold"
            :label="t('exercises_new')"
            @click="
              () => {
                void openCreateModal()
              }
            "
          />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6">
        <div class="flex flex-col justify-between gap-4 px-1 md:flex-row md:items-center sm:px-0">
          <div>
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ t('exercises_title') }}
            </h1>
          </div>

          <div class="flex flex-col items-stretch gap-2 md:items-end">
            <div v-if="isCoachingMode" class="flex items-center gap-1 overflow-x-auto no-scrollbar">
              <UButton
                v-for="option in librarySourceOptions"
                :key="option.value"
                size="xs"
                :aria-pressed="librarySource === option.value"
                :color="librarySource === option.value ? 'primary' : 'neutral'"
                :variant="librarySource === option.value ? 'solid' : 'ghost'"
                class="shrink-0 rounded-xl px-3"
                @click="
                  () => {
                    librarySource = option.value
                  }
                "
              >
                {{ option.label }}
              </UButton>
            </div>

            <div class="flex items-center gap-2">
              <UInput
                v-model="searchQuery"
                :aria-label="t('exercises_search')"
                icon="i-ph-magnifying-glass-bold"
                :placeholder="t('exercises_search')"
                class="min-w-0 flex-1 md:w-72 md:flex-none"
              />
            </div>
          </div>
        </div>

        <div class="flex flex-col gap-2 md:hidden">
          <div class="flex items-center gap-2">
            <UButton
              icon="i-ph-sliders-horizontal-bold"
              color="neutral"
              variant="outline"
              class="min-h-11"
              :label="
                activeFilterCount
                  ? t('exercises_filters_count', { count: activeFilterCount })
                  : t('exercises_filters')
              "
              :aria-label="t('exercises_open_filters')"
              @click="
                () => {
                  isMobileFilterOpen = true
                }
              "
            />
            <p v-if="mobileFilterSummary" class="min-w-0 flex-1 truncate text-xs text-muted">
              {{ mobileFilterSummary }}
            </p>
          </div>
        </div>

        <div
          class="hidden flex-col gap-3 rounded-xl border border-default bg-default px-4 py-3 md:flex md:flex-row md:flex-wrap md:items-center sm:p-4"
        >
          <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <UButton
              size="xs"
              :aria-pressed="selectedPattern === 'all'"
              :color="selectedPattern === 'all' ? 'primary' : 'neutral'"
              :variant="selectedPattern === 'all' ? 'solid' : 'ghost'"
              icon="i-ph-squares-four-bold"
              @click="
                () => {
                  selectedPattern = 'all'
                }
              "
            >
              {{ t('exercises_all_patterns') }}
            </UButton>
            <UButton
              v-for="option in movementPatternFilterOptions"
              :key="option.value"
              size="xs"
              :aria-pressed="selectedPattern === option.value"
              :color="selectedPattern === option.value ? 'primary' : 'neutral'"
              :variant="selectedPattern === option.value ? 'solid' : 'ghost'"
              @click="
                () => {
                  selectedPattern = option.value
                }
              "
            >
              {{ option.label }}
            </UButton>
          </div>

          <div class="hidden h-4 w-px bg-default md:block" />

          <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
            <UButton
              v-for="option in intentFilterOptions"
              :key="option.value"
              size="xs"
              :aria-pressed="selectedIntent === option.value"
              :color="selectedIntent === option.value ? 'primary' : 'neutral'"
              :variant="selectedIntent === option.value ? 'solid' : 'ghost'"
              @click="
                () => {
                  selectedIntent = option.value
                }
              "
            >
              {{ option.label }}
            </UButton>
          </div>

          <div class="hidden h-4 w-px bg-default md:block" />

          <div class="min-w-0 md:min-w-[230px]">
            <USelectMenu
              v-model="selectedMuscleGroups"
              :aria-label="t('exercises_filter_muscles')"
              multiple
              :items="muscleGroupOptions"
              value-key="value"
              :placeholder="t('exercises_filter_muscles')"
              class="w-full"
            />
          </div>

          <div class="hidden h-4 w-px bg-default md:block" />

          <div class="flex items-center gap-2 md:ml-auto">
            <span class="text-xs font-medium text-muted">
              {{ t('exercises_sort') }}
            </span>
            <USelect
              v-model="sortBy"
              :aria-label="t('exercises_sort')"
              :items="sortOptions"
              size="xs"
              class="min-w-[170px]"
            />
          </div>
        </div>

        <div
          v-if="loading && !exerciseItems.length"
          class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-3"
        >
          <UCard v-for="i in 6" :key="i" class="min-h-[220px]" :ui="mobileListCardUi">
            <USkeleton class="mb-4 h-5 w-2/3" />
            <USkeleton class="mb-3 h-4 w-1/2" />
            <USkeleton class="mb-2 h-20 w-full" />
            <USkeleton class="h-10 w-full" />
          </UCard>
        </div>

        <UiEmptyState
          v-else-if="filteredExercises.length === 0"
          icon="i-ph-barbell-bold"
          :title="searchQuery ? t('exercises_empty_search') : t('exercises_empty')"
          :description="searchQuery ? t('exercises_empty_search_desc') : t('exercises_empty_desc')"
        >
          <UButton
            @click="
              () => {
                void openCreateModal()
              }
            "
          >
            {{ t('exercises_create_first') }}
          </UButton>
        </UiEmptyState>

        <div v-else class="grid grid-cols-1 gap-3 md:grid-cols-2 md:gap-4 xl:grid-cols-3">
          <UCard
            v-for="exercise in filteredExercises"
            :key="exercise.id"
            data-mouse-shortcut
            class="group flex h-full cursor-pointer flex-col transition-colors hover:ring-accented"
            :ui="{
              ...mobileListCardUi,
              header: 'px-4 py-3 sm:px-4',
              body: 'flex flex-1 flex-col px-4 py-3 sm:px-4',
              footer: 'px-4 py-3 sm:px-4'
            }"
            @click="
              () => {
                void openPreview(exercise)
              }
            "
          >
            <template #header>
              <div class="flex items-start justify-between gap-3">
                <div class="min-w-0">
                  <button
                    type="button"
                    class="block w-full truncate text-left text-sm font-semibold leading-snug text-highlighted"
                  >
                    {{ exercise.title }}
                  </button>
                  <div class="mt-2 flex min-h-6 flex-wrap items-center gap-1.5">
                    <UBadge
                      v-if="isCoachingMode && exercise.ownerScope"
                      color="primary"
                      variant="outline"
                      size="xs"
                      class="font-medium"
                    >
                      {{
                        exercise.ownerScope === 'coach'
                          ? t('exercises_owner_coach')
                          : t('exercises_owner_athlete')
                      }}
                    </UBadge>
                    <UBadge
                      v-if="exercise.movementPattern"
                      color="neutral"
                      variant="soft"
                      size="xs"
                    >
                      {{ formatTokenLabel(exercise.movementPattern) }}
                    </UBadge>
                    <UBadge v-if="exercise.intent" color="neutral" variant="soft" size="xs">
                      {{ formatTokenLabel(exercise.intent) }}
                    </UBadge>
                    <UBadge
                      v-for="muscle in (exercise.targetMuscleGroups || []).slice(0, 2)"
                      :key="muscle"
                      color="neutral"
                      variant="soft"
                      size="xs"
                    >
                      {{ formatTokenLabel(muscle) }}
                    </UBadge>
                  </div>
                </div>

                <div class="flex items-center gap-1">
                  <UButton
                    :aria-label="$t({ key: 'a11y_youtube', ns: 'common' })"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-ph-youtube-logo-bold"
                    @click.stop="openYouTubeSearch(exercise.title)"
                  />
                  <UButton
                    :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-ph-note-pencil-bold"
                    @click.stop="openEditModal(exercise)"
                  />
                  <UButton
                    :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
                    color="neutral"
                    variant="ghost"
                    size="xs"
                    icon="i-ph-trash-bold"
                    :loading="deletingExerciseId === exercise.id"
                    @click.stop="deleteExercise(exercise)"
                  />
                </div>
              </div>
            </template>

            <div class="flex h-full flex-col space-y-3">
              <div class="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
                <span>{{ t('exercises_set_count', { count: getSetCount(exercise) }) }}</span>
                <span class="text-dimmed" aria-hidden="true">•</span>
                <span>{{ prescriptionColumnLabel(exercise.prescriptionMode) }}</span>
                <template v-if="exercise.loadMode && exercise.loadMode !== 'none'">
                  <span class="text-dimmed" aria-hidden="true">•</span>
                  <span>{{ loadModeLabel(exercise.loadMode) }}</span>
                </template>
                <template v-if="exercise.defaultRest || exercise.rest">
                  <span class="text-dimmed" aria-hidden="true">•</span>
                  <span>{{
                    t('exercises_rest_value', { value: exercise.defaultRest || exercise.rest })
                  }}</span>
                </template>
              </div>

              <p v-if="exercise.notes" class="line-clamp-2 text-sm text-muted">
                {{ exercise.notes }}
              </p>

              <div v-if="getYouTubeEmbedUrl(exercise.videoUrl)" class="overflow-hidden">
                <iframe
                  :src="getYouTubeEmbedUrl(exercise.videoUrl) || undefined"
                  :title="t('exercises_video')"
                  class="aspect-video w-full"
                  allow="
                    accelerometer;
                    autoplay;
                    clipboard-write;
                    encrypted-media;
                    gyroscope;
                    picture-in-picture;
                  "
                  allowfullscreen
                />
              </div>

              <!-- A table of empty cells says nothing the set count above does not. -->
              <div v-if="hasPreviewValues(exercise)" class="overflow-hidden">
                <div
                  class="grid text-xs font-medium text-muted"
                  :style="gridTemplateColumns(exercise)"
                >
                  <div class="border-b border-default px-3 py-3">{{ t('exercises_set') }}</div>
                  <div
                    v-if="exercise.loadMode && exercise.loadMode !== 'none'"
                    class="border-b border-default px-3 py-3"
                  >
                    {{ loadModeLabel(exercise.loadMode) }}
                  </div>
                  <div class="border-b border-default px-3 py-3">
                    {{ prescriptionColumnLabel(exercise.prescriptionMode) }}
                  </div>
                  <div v-if="exercise.showRestColumn" class="border-b border-default px-3 py-3">
                    {{ t('exercises_rest') }}
                  </div>
                </div>

                <div
                  v-for="row in previewRows(exercise).slice(0, 3)"
                  :key="row.id"
                  class="grid text-sm"
                  :style="gridTemplateColumns(exercise)"
                >
                  <div class="border-b border-default px-3 py-3 font-semibold text-highlighted">
                    {{ row.index }}
                  </div>
                  <div
                    v-if="exercise.loadMode && exercise.loadMode !== 'none'"
                    class="border-b border-default px-3 py-3 text-highlighted"
                  >
                    {{ row.loadValue || '--' }}
                  </div>
                  <div class="border-b border-default px-3 py-3 text-highlighted">
                    {{ row.value || '--' }}
                  </div>
                  <div
                    v-if="exercise.showRestColumn"
                    class="border-b border-default px-3 py-3 text-highlighted"
                  >
                    {{ row.restOverride || exercise.defaultRest || '--' }}
                  </div>
                </div>

                <div
                  v-if="previewRows(exercise).length > 3"
                  class="px-3 py-2 text-xs font-medium text-muted"
                >
                  {{ t('exercises_more_sets', { count: previewRows(exercise).length - 3 }) }}
                </div>
              </div>

              <div class="flex-1" />
            </div>

            <template #footer>
              <div class="flex items-center justify-between gap-3 text-xs text-muted">
                <span>
                  {{
                    t('exercises_updated', {
                      date: formatLocalizedDate(
                        exercise.updatedAt || exercise.createdAt || new Date(),
                        { month: 'short', day: 'numeric', year: 'numeric' }
                      )
                    })
                  }}
                </span>
                <UButton
                  color="neutral"
                  variant="ghost"
                  size="xs"
                  trailing-icon="i-ph-arrow-right-bold"
                  @click.stop="openPreview(exercise)"
                >
                  {{ t('exercises_view_details') }}
                </UButton>
              </div>
            </template>
          </UCard>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <USlideover
    v-model:open="isMobileFilterOpen"
    :title="t('exercises_filter_title')"
    side="bottom"
    class="md:hidden"
  >
    <template #content>
      <div class="flex max-h-[85dvh] flex-col gap-6 overflow-y-auto p-4 pb-6">
        <div class="flex items-center justify-between gap-3">
          <h2 class="text-lg font-semibold text-highlighted">{{ t('exercises_filter_title') }}</h2>
          <UButton
            color="neutral"
            variant="ghost"
            icon="i-ph-x-bold"
            :aria-label="t('exercises_close_filters')"
            @click="
              () => {
                isMobileFilterOpen = false
              }
            "
          />
        </div>

        <div class="space-y-2">
          <p class="text-xs font-medium text-muted">
            {{ t('exercises_movement_pattern_short') }}
          </p>
          <div class="flex flex-wrap gap-1.5">
            <UButton
              size="xs"
              :aria-pressed="selectedPattern === 'all'"
              :color="selectedPattern === 'all' ? 'primary' : 'neutral'"
              :variant="selectedPattern === 'all' ? 'solid' : 'ghost'"
              icon="i-ph-squares-four-bold"
              @click="
                () => {
                  selectedPattern = 'all'
                }
              "
            >
              {{ t('exercises_all_patterns') }}
            </UButton>
            <UButton
              v-for="option in movementPatternFilterOptions"
              :key="option.value"
              size="xs"
              :aria-pressed="selectedPattern === option.value"
              :color="selectedPattern === option.value ? 'primary' : 'neutral'"
              :variant="selectedPattern === option.value ? 'solid' : 'ghost'"
              @click="
                () => {
                  selectedPattern = option.value
                }
              "
            >
              {{ option.label }}
            </UButton>
          </div>
        </div>

        <div class="space-y-2">
          <p class="text-xs font-medium text-muted">
            {{ t('exercises_intent') }}
          </p>
          <div class="flex flex-wrap gap-1.5">
            <UButton
              v-for="option in intentFilterOptions"
              :key="option.value"
              size="xs"
              :aria-pressed="selectedIntent === option.value"
              :color="selectedIntent === option.value ? 'primary' : 'neutral'"
              :variant="selectedIntent === option.value ? 'solid' : 'ghost'"
              @click="
                () => {
                  selectedIntent = option.value
                }
              "
            >
              {{ option.label }}
            </UButton>
          </div>
        </div>

        <UFormField :label="t('exercises_muscle_groups')">
          <USelectMenu
            v-model="selectedMuscleGroups"
            multiple
            :items="muscleGroupOptions"
            value-key="value"
            :placeholder="t('exercises_filter_muscles')"
            class="w-full"
          />
        </UFormField>

        <UFormField :label="t('exercises_sort')">
          <USelect v-model="sortBy" :items="sortOptions" class="w-full" />
        </UFormField>

        <div class="flex gap-2 pt-2">
          <UButton
            color="neutral"
            variant="outline"
            class="min-h-11 flex-1"
            @click="
              () => {
                selectedPattern = 'all'
                selectedIntent = 'all'
                selectedMuscleGroups = []
                sortBy = 'updated'
              }
            "
          >
            {{ t('exercises_reset') }}
          </UButton>
          <UButton
            color="primary"
            class="min-h-11 flex-1"
            @click="
              () => {
                isMobileFilterOpen = false
              }
            "
          >
            {{ t('exercises_show_results') }}
          </UButton>
        </div>
      </div>
    </template>
  </USlideover>

  <USlideover
    v-model:open="isPreviewOpen"
    :title="previewItem?.title || t('exercises_details')"
    side="right"
  >
    <template #content>
      <div class="flex h-full flex-col">
        <div class="border-b border-default px-5 py-4">
          <div class="flex items-start justify-between gap-3">
            <div class="min-w-0">
              <p class="text-xs font-medium text-muted">
                {{ t('exercises_saved') }}
              </p>
              <h2 class="text-lg font-semibold text-highlighted mt-1">
                {{ previewItem?.title || t('exercises_details') }}
              </h2>
              <div class="mt-3 flex flex-wrap items-center gap-1.5">
                <UBadge v-if="previewItem?.ownerScope" color="primary" variant="outline" size="xs">
                  {{
                    previewItem.ownerScope === 'coach'
                      ? t('exercises_owner_coach')
                      : t('exercises_owner_athlete')
                  }}
                </UBadge>
                <UBadge
                  v-if="previewItem?.movementPattern"
                  color="neutral"
                  variant="soft"
                  size="xs"
                >
                  {{ formatTokenLabel(previewItem.movementPattern) }}
                </UBadge>
                <UBadge v-if="previewItem?.intent" color="primary" variant="soft" size="xs">
                  {{ formatTokenLabel(previewItem.intent) }}
                </UBadge>
                <UBadge
                  v-for="muscle in previewItem?.targetMuscleGroups || []"
                  :key="muscle"
                  color="warning"
                  variant="subtle"
                  size="xs"
                >
                  {{ formatTokenLabel(muscle) }}
                </UBadge>
              </div>
            </div>

            <div class="flex items-center gap-1">
              <UButton
                :aria-label="$t({ key: 'a11y_youtube', ns: 'common' })"
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-ph-youtube-logo-bold"
                class="text-error"
                @click.stop="openYouTubeSearch(previewItem?.title || '')"
              />
              <UButton
                :aria-label="$t({ key: 'a11y_edit', ns: 'common' })"
                color="neutral"
                variant="ghost"
                size="sm"
                icon="i-ph-note-pencil-bold"
                @click="
                  () => {
                    previewItem && openEditModal(previewItem)
                  }
                "
              />
            </div>
          </div>
        </div>

        <div class="flex-1 space-y-5 overflow-y-auto px-5 py-5">
          <div v-if="previewItem" class="grid gap-3 rounded-lg bg-muted p-4 sm:grid-cols-3">
            <div>
              <div class="text-xs font-medium text-muted">
                {{ t('exercises_sets') }}
              </div>
              <div class="mt-1 text-lg font-semibold text-highlighted">
                {{ getSetCount(previewItem) }}
              </div>
            </div>
            <div>
              <div class="text-xs font-medium text-muted">
                {{ t('exercises_primary_metric') }}
              </div>
              <div class="mt-1 text-sm font-medium text-highlighted">
                {{ prescriptionColumnLabel(previewItem.prescriptionMode) }}
              </div>
            </div>
            <div>
              <div class="text-xs font-medium text-muted">
                {{ t('exercises_load') }}
              </div>
              <div class="mt-1 text-sm font-medium text-highlighted">
                {{
                  previewItem.loadMode && previewItem.loadMode !== 'none'
                    ? loadModeLabel(previewItem.loadMode)
                    : t('exercises_none')
                }}
              </div>
            </div>
          </div>

          <div v-if="previewEmbedUrl" class="space-y-2">
            <div class="text-xs font-medium text-muted">
              {{ t('exercises_video_label') }}
            </div>
            <div class="overflow-hidden rounded-xl border border-default bg-default">
              <iframe
                :src="previewEmbedUrl"
                :title="t('exercises_video')"
                class="aspect-video w-full"
                allow="
                  accelerometer;
                  autoplay;
                  clipboard-write;
                  encrypted-media;
                  gyroscope;
                  picture-in-picture;
                "
                allowfullscreen
              />
            </div>
          </div>

          <div
            v-if="previewItem"
            class="overflow-hidden rounded-xl border border-default bg-default"
          >
            <div
              class="grid text-xs font-medium text-muted"
              :style="gridTemplateColumns(previewItem)"
            >
              <div class="border-b border-default px-3 py-3">{{ t('exercises_set') }}</div>
              <div
                v-if="previewItem.loadMode && previewItem.loadMode !== 'none'"
                class="border-b border-default px-3 py-3"
              >
                {{ loadModeLabel(previewItem.loadMode) }}
              </div>
              <div class="border-b border-default px-3 py-3">
                {{ prescriptionColumnLabel(previewItem.prescriptionMode) }}
              </div>
              <div v-if="previewItem.showRestColumn" class="border-b border-default px-3 py-3">
                {{ t('exercises_rest') }}
              </div>
            </div>

            <div
              v-for="row in previewRows(previewItem)"
              :key="row.id"
              class="grid text-sm"
              :style="gridTemplateColumns(previewItem)"
            >
              <div class="border-b border-default px-3 py-3 font-semibold text-highlighted">
                {{ row.index }}
              </div>
              <div
                v-if="previewItem.loadMode && previewItem.loadMode !== 'none'"
                class="border-b border-default px-3 py-3 text-highlighted"
              >
                {{ row.loadValue || '--' }}
              </div>
              <div class="border-b border-default px-3 py-3 text-highlighted">
                {{ row.value || '--' }}
              </div>
              <div
                v-if="previewItem.showRestColumn"
                class="border-b border-default px-3 py-3 text-highlighted"
              >
                {{ row.restOverride || previewItem.defaultRest || '--' }}
              </div>
            </div>
          </div>

          <div v-if="previewItem?.notes" class="space-y-2">
            <div class="text-xs font-medium text-muted">
              {{ t('exercises_notes') }}
            </div>
            <div class="rounded-lg bg-muted p-4 text-sm text-muted">
              {{ previewItem.notes }}
            </div>
          </div>
        </div>
      </div>
    </template>
  </USlideover>

  <UModal
    v-model:open="isEditorOpen"
    :title="editorMode === 'create' ? t('exercises_create') : t('exercises_edit')"
    :ui="{ content: 'w-[calc(100vw-1rem)] max-w-5xl max-h-[100dvh] overflow-hidden' }"
  >
    <template #content>
      <div class="flex max-h-[100dvh] min-h-0 flex-col overflow-hidden">
        <div class="shrink-0 border-b border-default px-5 py-4">
          <h2 class="text-lg font-semibold text-highlighted">
            {{ editorMode === 'create' ? t('exercises_create') : t('exercises_edit') }}
          </h2>
          <p class="mt-1 text-sm text-muted">
            {{ t('exercises_editor_desc') }}
          </p>
        </div>

        <div class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
          <div class="grid min-w-0 gap-5 lg:grid-cols-[minmax(0,1.6fr)_minmax(280px,0.95fr)]">
            <div class="space-y-5">
              <div class="grid gap-4 md:grid-cols-2">
                <div class="md:col-span-2">
                  <label class="mb-2 block text-xs font-medium text-muted">
                    {{ t('exercises_field_title') }}
                  </label>
                  <div class="flex items-center gap-2">
                    <UInput
                      v-model="form.title"
                      :aria-label="t('exercises_field_title')"
                      :placeholder="t('exercises_title_placeholder')"
                      class="w-full"
                    />
                    <UButton
                      :aria-label="$t({ key: 'a11y_youtube', ns: 'common' })"
                      color="neutral"
                      variant="outline"
                      size="sm"
                      icon="i-ph-youtube-logo-bold"
                      class="shrink-0 text-error"
                      :disabled="!form.title.trim()"
                      @click="
                        () => {
                          void openYouTubeSearch(form.title)
                        }
                      "
                    />
                  </div>
                </div>

                <div class="md:col-span-2">
                  <label class="mb-2 block text-xs font-medium text-muted">
                    {{ t('exercises_aliases') }}
                  </label>
                  <UInput
                    v-model="form.aliasesText"
                    :aria-label="t('exercises_aliases')"
                    :placeholder="t('exercises_aliases_placeholder')"
                    class="w-full"
                  />
                  <p class="mt-2 text-xs text-muted">
                    {{ t('exercises_aliases_help') }}
                  </p>
                </div>

                <div>
                  <label class="mb-2 block text-xs font-medium text-muted">
                    {{ t('exercises_sort_pattern') }}
                  </label>
                  <USelect
                    v-model="movementPatternSelectValue"
                    :aria-label="t('exercises_sort_pattern')"
                    :items="movementPatternOptions"
                    class="w-full"
                  />
                </div>

                <div>
                  <label class="mb-2 block text-xs font-medium text-muted">
                    {{ t('exercises_intent') }}
                  </label>
                  <USelect
                    v-model="intentSelectValue"
                    :aria-label="t('exercises_intent')"
                    :items="intentOptions"
                    class="w-full"
                  />
                </div>

                <div class="md:col-span-2">
                  <label class="mb-2 block text-xs font-medium text-muted">
                    {{ t('exercises_target_muscles') }}
                  </label>
                  <USelectMenu
                    v-model="form.targetMuscleGroups"
                    :aria-label="t('exercises_target_muscles')"
                    multiple
                    :items="muscleGroupOptions"
                    value-key="value"
                    :placeholder="t('exercises_select_muscles')"
                    class="w-full"
                  />
                </div>
              </div>

              <div class="border-t border-default">
                <div
                  class="flex items-center justify-between gap-3 border-b border-default px-4 py-3"
                >
                  <div>
                    <div class="text-sm font-semibold text-highlighted">
                      {{ t('exercises_set_table') }}
                    </div>
                    <div class="text-xs text-muted">
                      {{ t('exercises_set_table_desc') }}
                    </div>
                  </div>
                  <div class="flex items-center gap-2">
                    <UButton
                      :aria-label="$t({ key: 'a11y_decrease', ns: 'common' })"
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      icon="i-ph-minus-bold"
                      :disabled="form.setRows.length <= 1"
                      @click="
                        () => {
                          void removeSetRow()
                        }
                      "
                    />
                    <div class="min-w-[56px] text-center text-sm font-semibold text-highlighted">
                      {{ t('exercises_set_count', { count: form.setRows.length }) }}
                    </div>
                    <UButton
                      :aria-label="$t({ key: 'a11y_increase', ns: 'common' })"
                      size="xs"
                      color="neutral"
                      variant="ghost"
                      icon="i-ph-plus-bold"
                      @click="
                        () => {
                          void addSetRow()
                        }
                      "
                    />
                  </div>
                </div>

                <div class="overflow-x-auto">
                  <div
                    class="grid min-w-0 text-xs font-medium text-muted sm:min-w-[520px]"
                    :style="gridTemplateColumns(form)"
                  >
                    <div class="border-b border-default px-3 py-3">{{ t('exercises_set') }}</div>
                    <div v-if="form.loadMode !== 'none'" class="border-b border-default px-3 py-3">
                      {{ loadModeLabel(form.loadMode) }}
                    </div>
                    <div class="border-b border-default px-3 py-3">
                      {{ prescriptionColumnLabel(form.prescriptionMode) }}
                    </div>
                    <div v-if="form.showRestColumn" class="border-b border-default px-3 py-3">
                      {{ t('exercises_rest') }}
                    </div>
                  </div>

                  <div
                    v-for="row in form.setRows"
                    :key="row.id"
                    class="grid min-w-0 sm:min-w-[520px]"
                    :style="gridTemplateColumns(form)"
                  >
                    <div class="border-b border-default px-3 py-3 font-semibold text-highlighted">
                      {{ row.index }}
                    </div>
                    <div v-if="form.loadMode !== 'none'" class="border-b border-default px-3 py-2">
                      <UInput
                        v-model="row.loadValue"
                        :aria-label="`${t('exercises_set')} ${row.index}, ${loadModeLabel(form.loadMode)}`"
                        :placeholder="loadModePlaceholder(form.loadMode)"
                        class="w-full"
                      />
                    </div>
                    <div class="border-b border-default px-3 py-2">
                      <UInput
                        v-model="row.value"
                        :aria-label="`${t('exercises_set')} ${row.index}, ${prescriptionColumnLabel(form.prescriptionMode)}`"
                        :placeholder="prescriptionPlaceholder(form.prescriptionMode)"
                        class="w-full"
                      />
                    </div>
                    <div v-if="form.showRestColumn" class="border-b border-default px-3 py-2">
                      <UInput
                        v-model="row.restOverride"
                        :aria-label="`${t('exercises_set')} ${row.index}, ${t('exercises_rest')}`"
                        :placeholder="t('exercises_rest_example')"
                        class="w-full"
                      />
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div class="space-y-4">
              <UCard :ui="{ body: 'space-y-4 p-4' }">
                <div>
                  <div class="text-sm font-semibold text-highlighted">
                    {{ t('exercises_options') }}
                  </div>
                  <div class="text-xs text-muted">
                    {{ t('exercises_options_desc') }}
                  </div>
                </div>

                <div v-if="isCoachingMode && editorMode === 'create'" class="space-y-2">
                  <label class="block text-xs font-medium text-muted">
                    {{ t('exercises_library_owner') }}
                  </label>
                  <USelect
                    v-model="form.ownerScope"
                    :aria-label="t('exercises_library_owner')"
                    :items="createScopeOptions"
                    class="w-full"
                  />
                </div>

                <div class="space-y-2">
                  <label class="block text-xs font-medium text-muted">
                    {{ t('exercises_primary_metric') }}
                  </label>
                  <USelect
                    :aria-label="t('exercises_primary_metric')"
                    :model-value="getParameterTokens(form)[0]"
                    :items="primaryParameterOptions"
                    class="w-full"
                    @update:model-value="updateParameter(0, $event)"
                  />
                </div>

                <div
                  v-for="(token, index) in getParameterTokens(form).slice(1)"
                  :key="`${token}-${index}`"
                  class="space-y-2"
                >
                  <div class="flex items-center justify-between gap-2">
                    <label class="block text-xs font-medium text-muted">
                      {{ t('exercises_additional_metric') }}
                    </label>
                    <UButton
                      :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
                      color="neutral"
                      variant="ghost"
                      size="xs"
                      icon="i-ph-x-bold"
                      @click="
                        () => {
                          void removeParameter(index + 1)
                        }
                      "
                    />
                  </div>
                  <USelect
                    :aria-label="t('exercises_additional_metric')"
                    :model-value="token"
                    :items="secondaryParameterOptions(form, index + 1)"
                    class="w-full"
                    @update:model-value="updateParameter(index + 1, $event)"
                  />
                </div>

                <UButton
                  size="sm"
                  color="neutral"
                  variant="outline"
                  icon="i-ph-plus-bold"
                  :disabled="!canAddParameter(form)"
                  @click="
                    () => {
                      void addParameter()
                    }
                  "
                >
                  {{ t('exercises_add_metric') }}
                </UButton>

                <div class="space-y-2">
                  <label class="block text-xs font-medium text-muted">
                    {{ t('exercises_default_rest') }}
                  </label>
                  <UInput
                    v-model="form.defaultRest"
                    :aria-label="t('exercises_default_rest')"
                    :placeholder="t('exercises_default_rest_example')"
                    class="w-full"
                  />
                </div>
              </UCard>

              <UCard :ui="{ body: 'space-y-4 p-4' }">
                <div class="space-y-2">
                  <label class="block text-xs font-medium text-muted">
                    {{ t('exercises_video_url') }}
                  </label>
                  <UInput
                    v-model="form.videoUrl"
                    :aria-label="t('exercises_video_url')"
                    placeholder="https://www.youtube.com/watch?v=..."
                    class="w-full"
                  />
                </div>

                <div class="space-y-2">
                  <label class="block text-xs font-medium text-muted">
                    {{ t('exercises_notes') }}
                  </label>
                  <UTextarea
                    v-model="form.notes"
                    :aria-label="t('exercises_notes')"
                    :rows="6"
                    :placeholder="t('exercises_notes_placeholder')"
                    class="w-full"
                  />
                </div>
              </UCard>
            </div>
          </div>
        </div>

        <div
          class="sticky bottom-0 flex shrink-0 items-center justify-end gap-2 border-t border-default bg-default px-5 py-4"
        >
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                isEditorOpen = false
              }
            "
            >{{ t('exercises_cancel') }}</UButton
          >
          <UButton
            color="primary"
            :loading="saving"
            @click="
              () => {
                void saveExercise()
              }
            "
          >
            {{ editorMode === 'create' ? t('exercises_create') : t('exercises_save_changes') }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import {
    getYouTubeEmbedUrl,
    normalizeYouTubeUrl,
    type StrengthLibraryExercise,
    type StrengthLibraryExercisePayload
  } from '~/utils/strengthExerciseLibrary'
  import {
    DEFAULT_LOAD_MODE,
    DEFAULT_PRESCRIPTION_MODE,
    createStrengthSetRow,
    normalizeStrengthSetRows,
    type StrengthLoadMode,
    type StrengthPrescriptionMode,
    type StrengthSetRow
  } from '~/utils/strengthWorkout'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const { serverError, errorText } = useServerMessage()

  definePageMeta({
    middleware: ['auth']
  })

  const { t } = useTranslate('library')
  const { formatLocalizedDate } = useLocalizedDate()

  useHead(computed(() => ({ title: t.value('exercises_title') })))

  type EditableLibraryExercise = {
    title: string
    aliasesText: string
    movementPattern: string
    intent: string
    targetMuscleGroups: string[]
    notes: string
    videoUrl: string
    ownerScope: 'athlete' | 'coach'
    prescriptionMode: StrengthPrescriptionMode
    loadMode: StrengthLoadMode
    defaultRest: string
    showRestColumn: boolean
    setRows: StrengthSetRow[]
  }

  type ParameterToken =
    | `prescription:${StrengthPrescriptionMode}`
    | `load:${Exclude<StrengthLoadMode, 'none'>}`
    | 'rest'

  const {
    source: librarySource,
    options: librarySourceOptions,
    isCoachingMode
  } = useLibrarySource('exercise-library', {
    itemLabel: 'exercises'
  })

  const toast = useToast()
  const searchQuery = ref('')
  const selectedPattern = ref('all')
  const selectedIntent = ref('all')
  const selectedMuscleGroups = ref<string[]>([])
  const sortBy = ref('updated')
  const isMobileFilterOpen = ref(false)
  const isPreviewOpen = ref(false)
  const isEditorOpen = ref(false)
  const saving = ref(false)
  const deletingExerciseId = ref<string | null>(null)
  const editorMode = ref<'create' | 'edit'>('create')
  const editingExerciseId = ref<string | null>(null)
  const previewItem = ref<StrengthLibraryExercise | null>(null)
  const EMPTY_SELECT_VALUE = '__none__'
  const TRANSLATED_TOKENS = new Set([
    'squat',
    'hinge',
    'push',
    'pull',
    'lunge',
    'core',
    'carry',
    'mobility',
    'max_strength',
    'power',
    'muscular_endurance',
    'prehab',
    'chest',
    'back',
    'shoulders',
    'biceps',
    'triceps',
    'forearms',
    'glutes',
    'quadriceps',
    'hamstrings',
    'calves',
    'hip_flexors',
    'adductors',
    'abductors',
    'full_body'
  ])

  // Forwards the visitor's cookies during server rendering; plain $fetch does not (401 on reload).
  const requestFetch = useRequestFetch() as any
  const {
    data: exercises,
    refresh,
    status
  } = (await useAsyncData<StrengthLibraryExercise[]>(
    'library-strength-exercises',
    () =>
      requestFetch('/api/library/strength-exercises', {
        query: {
          scope: librarySource.value,
          q: searchQuery.value || undefined
        }
      }),
    {
      watch: [librarySource, searchQuery]
    }
  )) as any
  const loading = computed(() => status.value === 'pending')

  const sortOptions = computed(() => [
    { label: t.value('exercises_sort_updated'), value: 'updated' },
    { label: t.value('exercises_sort_title'), value: 'title' },
    { label: t.value('exercises_sort_pattern'), value: 'movementPattern' }
  ])

  const movementPatternOptions = computed(() => [
    { label: t.value('exercises_no_pattern'), value: EMPTY_SELECT_VALUE },
    { label: t.value('exercises_token_squat'), value: 'squat' },
    { label: t.value('exercises_token_hinge'), value: 'hinge' },
    { label: t.value('exercises_token_push'), value: 'push' },
    { label: t.value('exercises_token_pull'), value: 'pull' },
    { label: t.value('exercises_token_lunge'), value: 'lunge' },
    { label: t.value('exercises_token_core'), value: 'core' },
    { label: t.value('exercises_token_carry'), value: 'carry' },
    { label: t.value('exercises_token_mobility'), value: 'mobility' }
  ])

  const intentOptions = computed(() => [
    { label: t.value('exercises_no_intent'), value: EMPTY_SELECT_VALUE },
    { label: t.value('exercises_token_max_strength'), value: 'max_strength' },
    { label: t.value('exercises_token_power'), value: 'power' },
    { label: t.value('exercises_token_muscular_endurance'), value: 'muscular_endurance' },
    { label: t.value('exercises_token_prehab'), value: 'prehab' }
  ])

  const movementPatternFilterOptions = computed(() =>
    movementPatternOptions.value.filter((option) => option.value !== EMPTY_SELECT_VALUE)
  )
  const muscleGroupOptions = computed(() =>
    [
      'chest',
      'back',
      'shoulders',
      'biceps',
      'triceps',
      'forearms',
      'glutes',
      'quadriceps',
      'hamstrings',
      'calves',
      'core',
      'hip_flexors',
      'adductors',
      'abductors',
      'full_body'
    ].map((value) => ({
      label: formatTokenLabel(value),
      value
    }))
  )
  const intentFilterOptions = computed(() => [
    { label: t.value('exercises_all_intents'), value: 'all' },
    ...intentOptions.value.filter((option) => option.value !== EMPTY_SELECT_VALUE)
  ])

  const activeFilterCount = computed(() => {
    let count = 0
    if (selectedPattern.value !== 'all') count++
    if (selectedIntent.value !== 'all') count++
    if (selectedMuscleGroups.value.length > 0) count++
    return count
  })

  const mobileFilterSummary = computed(() => {
    const parts: string[] = []
    if (selectedPattern.value !== 'all') {
      parts.push(
        movementPatternFilterOptions.value.find((option) => option.value === selectedPattern.value)
          ?.label || selectedPattern.value
      )
    }
    if (selectedIntent.value !== 'all') {
      parts.push(
        intentFilterOptions.value.find((option) => option.value === selectedIntent.value)?.label ||
          selectedIntent.value
      )
    }
    if (selectedMuscleGroups.value.length > 0) {
      parts.push(t.value('exercises_muscle_count', { count: selectedMuscleGroups.value.length }))
    }
    return parts.join(' · ')
  })

  const prescriptionModeOptions = computed<
    Array<{ label: string; value: StrengthPrescriptionMode }>
  >(() => [
    { label: t.value('exercises_reps'), value: 'reps' },
    { label: t.value('exercises_reps_per_side'), value: 'reps_per_side' },
    { label: t.value('exercises_duration'), value: 'duration' },
    { label: t.value('exercises_distance_m'), value: 'distance_meters' },
    { label: t.value('exercises_distance_km'), value: 'distance_km' },
    { label: t.value('exercises_distance_ft'), value: 'distance_ft' },
    { label: t.value('exercises_distance_yd'), value: 'distance_yd' },
    { label: t.value('exercises_distance_miles'), value: 'distance_miles' }
  ])

  const loadModeOptions = computed<Array<{ label: string; value: StrengthLoadMode }>>(() => [
    { label: t.value('exercises_no_load'), value: 'none' },
    { label: t.value('exercises_generic_load'), value: 'generic' },
    { label: t.value('exercises_weight_lb'), value: 'weight_lb' },
    { label: t.value('exercises_weight_kg'), value: 'weight_kg' },
    { label: t.value('exercises_weight_side_lb'), value: 'weight_per_side_lb' },
    { label: t.value('exercises_weight_side_kg'), value: 'weight_per_side_kg' }
  ])

  const primaryParameterOptions = computed<Array<{ label: string; value: ParameterToken }>>(() =>
    prescriptionModeOptions.value.map((option) => ({
      label: option.label,
      value: `prescription:${option.value}` as ParameterToken
    }))
  )

  const createScopeOptions = computed(() => [
    { label: t.value('exercises_athlete_library'), value: 'athlete' },
    ...(isCoachingMode.value ? [{ label: t.value('exercises_coach_library'), value: 'coach' }] : [])
  ])

  function createEmptyForm(): EditableLibraryExercise {
    return {
      title: '',
      aliasesText: '',
      movementPattern: '',
      intent: '',
      targetMuscleGroups: [],
      notes: '',
      videoUrl: '',
      ownerScope: isCoachingMode.value && librarySource.value !== 'athlete' ? 'coach' : 'athlete',
      prescriptionMode: DEFAULT_PRESCRIPTION_MODE,
      loadMode: DEFAULT_LOAD_MODE,
      defaultRest: '',
      showRestColumn: false,
      setRows: normalizeStrengthSetRows([{ value: '', loadValue: '', restOverride: '' }])
    }
  }

  const form = reactive<EditableLibraryExercise>(createEmptyForm())

  const exerciseItems = computed(() => (Array.isArray(exercises.value) ? exercises.value : []))

  const filteredExercises = computed(() => {
    let result = [...exerciseItems.value]

    if (selectedPattern.value !== 'all') {
      result = result.filter((exercise) => exercise.movementPattern === selectedPattern.value)
    }

    if (selectedIntent.value !== 'all') {
      result = result.filter((exercise) => exercise.intent === selectedIntent.value)
    }

    if (selectedMuscleGroups.value.length) {
      result = result.filter((exercise) =>
        selectedMuscleGroups.value.every((muscle) =>
          Array.isArray(exercise.targetMuscleGroups)
            ? exercise.targetMuscleGroups.includes(muscle)
            : false
        )
      )
    }

    result.sort((a, b) => {
      if (sortBy.value === 'title') return (a.title || '').localeCompare(b.title || '')
      if (sortBy.value === 'movementPattern') {
        return (a.movementPattern || '').localeCompare(b.movementPattern || '')
      }
      const aUpdated = new Date((a as any).updatedAt || (a as any).createdAt || 0).getTime()
      const bUpdated = new Date((b as any).updatedAt || (b as any).createdAt || 0).getTime()
      return bUpdated - aUpdated
    })

    return result
  })

  const previewEmbedUrl = computed(() => getYouTubeEmbedUrl(previewItem.value?.videoUrl))

  const movementPatternSelectValue = computed({
    get: () => selectValue(form.movementPattern),
    set: (value) => {
      form.movementPattern = normalizeSelectValue(value)
    }
  })

  const intentSelectValue = computed({
    get: () => selectValue(form.intent),
    set: (value) => {
      form.intent = normalizeSelectValue(value)
    }
  })

  function selectValue(value: unknown) {
    const normalized = String(value || '').trim()
    return normalized || EMPTY_SELECT_VALUE
  }

  function normalizeSelectValue(value: unknown) {
    const normalized = String(value || '').trim()
    return normalized === EMPTY_SELECT_VALUE ? '' : normalized
  }

  function resetForm() {
    Object.assign(form, createEmptyForm())
  }

  function getSetCount(exercise: { sets?: number; setRows?: StrengthSetRow[] }) {
    return Math.max(Number(exercise.sets || exercise.setRows?.length || 1), 1)
  }

  function hasPreviewValues(exercise: { setRows?: StrengthSetRow[] }) {
    return previewRows(exercise).some((row) => row.value || row.loadValue || row.restOverride)
  }

  function previewRows(exercise: { setRows?: StrengthSetRow[] }) {
    return normalizeStrengthSetRows(exercise.setRows)
  }

  function prescriptionColumnLabel(mode: StrengthPrescriptionMode | undefined) {
    switch (mode) {
      case 'reps_per_side':
        return t.value('exercises_reps_per_side')
      case 'duration':
        return t.value('exercises_duration')
      case 'distance_meters':
        return t.value('exercises_distance_m')
      case 'distance_km':
        return t.value('exercises_distance_km')
      case 'distance_ft':
        return t.value('exercises_distance_ft')
      case 'distance_yd':
        return t.value('exercises_distance_yd')
      case 'distance_miles':
        return t.value('exercises_distance_miles')
      default:
        return t.value('exercises_reps')
    }
  }

  function loadModeLabel(mode: StrengthLoadMode | undefined) {
    switch (mode) {
      case 'weight_lb':
        return t.value('exercises_weight_lb')
      case 'weight_kg':
        return t.value('exercises_weight_kg')
      case 'weight_per_side_lb':
        return t.value('exercises_weight_side_lb')
      case 'weight_per_side_kg':
        return t.value('exercises_weight_side_kg')
      default:
        return t.value('exercises_load')
    }
  }

  function prescriptionPlaceholder(mode: StrengthPrescriptionMode | undefined) {
    switch (mode) {
      case 'reps_per_side':
        return t.value('exercises_ph_reps_side')
      case 'duration':
        return t.value('exercises_ph_seconds')
      case 'distance_meters':
        return t.value('exercises_ph_meters')
      case 'distance_km':
        return t.value('exercises_ph_km')
      case 'distance_ft':
        return t.value('exercises_ph_feet')
      case 'distance_yd':
        return t.value('exercises_ph_yards')
      case 'distance_miles':
        return t.value('exercises_ph_miles')
      default:
        return t.value('exercises_reps')
    }
  }

  function loadModePlaceholder(mode: StrengthLoadMode | undefined) {
    switch (mode) {
      case 'weight_lb':
        return 'lb'
      case 'weight_kg':
        return 'kg'
      case 'weight_per_side_lb':
        return t.value('exercises_lb_side')
      case 'weight_per_side_kg':
        return t.value('exercises_kg_side')
      default:
        return t.value('exercises_load')
    }
  }

  function formatTokenLabel(value: string) {
    if (TRANSLATED_TOKENS.has(value)) return t.value(`exercises_token_${value}`)
    return value.replace(/_/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase())
  }

  function getParameterTokens(target: {
    prescriptionMode: StrengthPrescriptionMode
    loadMode: StrengthLoadMode
    showRestColumn?: boolean
  }): ParameterToken[] {
    const tokens: ParameterToken[] = [
      `prescription:${target.prescriptionMode || DEFAULT_PRESCRIPTION_MODE}` as ParameterToken
    ]

    if (target.loadMode && target.loadMode !== 'none') {
      tokens.push(`load:${target.loadMode as Exclude<StrengthLoadMode, 'none'>}` as ParameterToken)
    }

    if (target.showRestColumn) {
      tokens.push('rest')
    }

    return tokens
  }

  function availableSecondaryParameterOptions(
    selected: ParameterToken[],
    current?: ParameterToken
  ) {
    const options: Array<{ label: string; value: ParameterToken }> = [
      ...loadModeOptions.value
        .filter((option) => option.value !== 'none')
        .map((option) => ({
          label: option.label,
          value: `load:${option.value as Exclude<StrengthLoadMode, 'none'>}` as ParameterToken
        })),
      { label: t.value('exercises_rest_override'), value: 'rest' as ParameterToken }
    ]

    return options.filter((option) => option.value === current || !selected.includes(option.value))
  }

  function canAddParameter(target: {
    prescriptionMode: StrengthPrescriptionMode
    loadMode: StrengthLoadMode
    showRestColumn?: boolean
  }) {
    return availableSecondaryParameterOptions(getParameterTokens(target)).length > 0
  }

  function updatePrescriptionMode(target: EditableLibraryExercise, value: unknown) {
    target.prescriptionMode = String(value || DEFAULT_PRESCRIPTION_MODE) as StrengthPrescriptionMode
    target.setRows = normalizeStrengthSetRows(
      target.setRows.map((row) => ({ ...row, value: '' })),
      target.setRows.length
    )
  }

  function updateLoadMode(target: EditableLibraryExercise, value: unknown) {
    target.loadMode = String(value || DEFAULT_LOAD_MODE) as StrengthLoadMode
    if (target.loadMode === 'none') {
      target.setRows = normalizeStrengthSetRows(
        target.setRows.map((row) => ({ ...row, loadValue: '' })),
        target.setRows.length
      )
    }
  }

  function toggleRestOverrideColumn(target: EditableLibraryExercise, value: unknown) {
    const enabled = Boolean(value)
    target.showRestColumn = enabled
    if (!enabled) {
      target.setRows = normalizeStrengthSetRows(
        target.setRows.map((row) => ({ ...row, restOverride: '' })),
        target.setRows.length
      )
    }
  }

  function setPrimaryParameter(target: EditableLibraryExercise, value: ParameterToken) {
    const mode = String(value || `prescription:${DEFAULT_PRESCRIPTION_MODE}`).replace(
      'prescription:',
      ''
    ) as StrengthPrescriptionMode

    if (target.prescriptionMode === mode) return
    updatePrescriptionMode(target, mode)
  }

  function applyParameterTokens(target: EditableLibraryExercise, tokens: ParameterToken[]) {
    const nextPrimary = tokens.find((token) => token.startsWith('prescription:'))
    setPrimaryParameter(
      target,
      nextPrimary || (`prescription:${DEFAULT_PRESCRIPTION_MODE}` as ParameterToken)
    )

    const nextLoad = tokens.find((token) => token.startsWith('load:'))
    updateLoadMode(target, nextLoad ? nextLoad.replace('load:', '') : DEFAULT_LOAD_MODE)

    toggleRestOverrideColumn(target, tokens.includes('rest'))
  }

  function secondaryParameterOptions(target: EditableLibraryExercise, index: number) {
    const tokens = getParameterTokens(target)
    return availableSecondaryParameterOptions(
      tokens.filter((_, tokenIndex) => tokenIndex !== index),
      tokens[index]
    )
  }

  function updateParameter(index: number, value: unknown) {
    const tokens = getParameterTokens(form)
    tokens[index] = String(value) as ParameterToken
    applyParameterTokens(form, tokens)
  }

  function addParameter() {
    const tokens = getParameterTokens(form)
    const next = availableSecondaryParameterOptions(tokens)[0]
    if (!next) {
      toast.add({
        title: t.value('exercises_no_more_metrics'),
        description: t.value('exercises_no_more_metrics_desc'),
        color: 'neutral'
      })
      return
    }
    tokens.push(next.value)
    applyParameterTokens(form, tokens)
  }

  function removeParameter(index: number) {
    if (index === 0) return
    const tokens = getParameterTokens(form).filter((_, tokenIndex) => tokenIndex !== index)
    applyParameterTokens(form, tokens)
  }

  function addSetRow() {
    const previousRow = form.setRows[form.setRows.length - 1]
    form.setRows = normalizeStrengthSetRows(
      [
        ...form.setRows,
        createStrengthSetRow({
          value: String(previousRow?.value || '').trim(),
          loadValue: String(previousRow?.loadValue || '').trim(),
          restOverride: String(previousRow?.restOverride || '').trim()
        })
      ],
      form.setRows.length + 1
    )
  }

  function removeSetRow() {
    if (form.setRows.length <= 1) return
    form.setRows = normalizeStrengthSetRows(form.setRows.slice(0, -1))
  }

  function mapExerciseToForm(exercise: StrengthLibraryExercise): EditableLibraryExercise {
    return {
      title: exercise.title || '',
      aliasesText: Array.isArray(exercise.aliases) ? exercise.aliases.join(', ') : '',
      movementPattern: exercise.movementPattern || '',
      intent: exercise.intent || '',
      targetMuscleGroups: Array.isArray(exercise.targetMuscleGroups)
        ? [...exercise.targetMuscleGroups]
        : [],
      notes: exercise.notes || '',
      videoUrl: exercise.videoUrl || '',
      ownerScope: exercise.ownerScope === 'coach' && isCoachingMode.value ? 'coach' : 'athlete',
      prescriptionMode: exercise.prescriptionMode || DEFAULT_PRESCRIPTION_MODE,
      loadMode: exercise.loadMode || DEFAULT_LOAD_MODE,
      defaultRest: exercise.defaultRest || exercise.rest || '',
      showRestColumn: Boolean(
        exercise.setRows?.some((row) => String(row.restOverride || '').trim())
      ),
      setRows: normalizeStrengthSetRows(exercise.setRows)
    }
  }

  function buildPayload(): StrengthLibraryExercisePayload {
    const title = String(form.title || '').trim()
    if (!title) throw new Error(t.value('exercises_title_required'))

    const payload: StrengthLibraryExercisePayload = {
      title,
      aliases: String(form.aliasesText || '')
        .split(',')
        .map((alias) => alias.trim())
        .filter(Boolean),
      movementPattern: form.movementPattern,
      intent: form.intent,
      targetMuscleGroups: form.targetMuscleGroups,
      notes: form.notes,
      videoUrl: form.videoUrl,
      ownerScope: editorMode.value === 'create' ? form.ownerScope : undefined,
      prescriptionMode: form.prescriptionMode,
      loadMode: form.loadMode,
      defaultRest: form.defaultRest,
      setRows: form.setRows.map((row) => ({
        id: row.id,
        index: row.index,
        value: String(row.value || '').trim() || undefined,
        loadValue: String(row.loadValue || '').trim() || undefined,
        restOverride: String(row.restOverride || '').trim() || undefined
      }))
    }

    if (payload.videoUrl) {
      const normalized = normalizeYouTubeUrl(payload.videoUrl)
      if (!normalized) throw new Error(t.value('exercises_youtube_only'))
      payload.videoUrl = normalized
    }

    return payload
  }

  function openCreateModal() {
    editorMode.value = 'create'
    editingExerciseId.value = null
    resetForm()
    isEditorOpen.value = true
  }

  function openEditModal(exercise: StrengthLibraryExercise) {
    editorMode.value = 'edit'
    editingExerciseId.value = exercise.id
    Object.assign(form, mapExerciseToForm(exercise))
    isEditorOpen.value = true
    isPreviewOpen.value = false
  }

  function openPreview(exercise: StrengthLibraryExercise) {
    previewItem.value = exercise
    isPreviewOpen.value = true
  }

  async function saveExercise() {
    saving.value = true
    try {
      const body = buildPayload()
      await $fetch<any, string & {}>(
        editorMode.value === 'edit' && editingExerciseId.value
          ? `/api/library/strength-exercises/${editingExerciseId.value}`
          : '/api/library/strength-exercises',
        {
          method: editorMode.value === 'edit' ? 'PATCH' : 'POST',
          body
        }
      )

      await refresh()
      isEditorOpen.value = false
      toast.add({
        title:
          editorMode.value === 'edit'
            ? t.value('exercises_toast_updated')
            : t.value('exercises_toast_created'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('exercises_toast_save_failed'),
        description: errorText(error) || t.value('exercises_toast_save_desc'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  async function deleteExercise(exercise: StrengthLibraryExercise) {
    if (!window.confirm(t.value('exercises_confirm_delete', { title: exercise.title }))) return
    deletingExerciseId.value = exercise.id
    try {
      await $fetch<any, string & {}>(`/api/library/strength-exercises/${exercise.id}`, {
        method: 'DELETE'
      })
      if (previewItem.value?.id === exercise.id) {
        isPreviewOpen.value = false
        previewItem.value = null
      }
      await refresh()
      toast.add({
        title: t.value('exercises_toast_deleted'),
        color: 'success'
      })
    } catch (error: any) {
      toast.add({
        title: t.value('exercises_toast_delete_failed'),
        description: serverError(error) || t.value('exercises_toast_delete_desc'),
        color: 'error'
      })
    } finally {
      deletingExerciseId.value = null
    }
  }

  function openYouTubeSearch(title: string) {
    if (!title.trim()) return
    window.open(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(title).replace(/%20/g, '+')}`,
      '_blank',
      'noopener,noreferrer'
    )
  }

  function gridTemplateColumns(target: { loadMode?: StrengthLoadMode; showRestColumn?: boolean }) {
    const columns = ['72px']
    if (target.loadMode && target.loadMode !== 'none') columns.push('minmax(120px, 180px)')
    columns.push('minmax(140px, 1fr)')
    if (target.showRestColumn) columns.push('minmax(110px, 140px)')
    return {
      gridTemplateColumns: columns.join(' ')
    }
  }
</script>
