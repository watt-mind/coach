<template>
  <div class="flex flex-col h-full max-h-[70vh]">
    <!-- Scrollable Content -->
    <div class="flex-1 overflow-y-auto px-1 py-2 space-y-6">
      <!-- Progress Indicator -->
      <p
        v-if="step <= 5"
        class="mb-4 text-center text-sm font-semibold text-highlighted sm:hidden"
        aria-live="polite"
      >
        {{ t('wizard_step_of', { step, label: wizardStepLabels[step - 1] }) }}
      </p>
      <div
        v-if="step <= 5"
        ref="wizardProgressRef"
        class="mb-4 hidden items-center justify-start gap-2 overflow-x-auto pb-2 scroll-smooth sm:flex"
      >
        <!-- Step 1 -->
        <div
          :aria-current="step === 1 ? 'step' : undefined"
          class="flex items-center flex-shrink-0"
        >
          <div
            class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold transition-colors"
            :class="step >= 1 ? 'bg-primary text-inverted' : 'bg-accented text-muted'"
          >
            1
          </div>
          <div class="text-xs font-medium ml-2" :class="step >= 1 ? 'text-primary' : 'text-muted'">
            {{ t('wizard_step_goal') }}
          </div>
        </div>
        <div class="w-8 sm:w-12 min-w-2 h-1 bg-accented rounded-full mx-2 overflow-hidden">
          <div
            class="h-full bg-primary transition-all duration-300"
            :style="{ width: step >= 2 ? '100%' : '0%' }"
          />
        </div>

        <!-- Step 2 -->
        <div
          :aria-current="step === 2 ? 'step' : undefined"
          class="flex items-center flex-shrink-0"
        >
          <div
            class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold transition-colors"
            :class="step >= 2 ? 'bg-primary text-inverted' : 'bg-accented text-muted'"
          >
            2
          </div>
          <div class="text-xs font-medium ml-2" :class="step >= 2 ? 'text-primary' : 'text-muted'">
            {{ t('wizard_step_strategy') }}
          </div>
        </div>
        <div class="w-8 sm:w-12 min-w-2 h-1 bg-accented rounded-full mx-2 overflow-hidden">
          <div
            class="h-full bg-primary transition-all duration-300"
            :style="{ width: step >= 3 ? '100%' : '0%' }"
          />
        </div>

        <!-- Step 3 (NEW) -->
        <div
          :aria-current="step === 3 ? 'step' : undefined"
          class="flex items-center flex-shrink-0"
        >
          <div
            class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold transition-colors"
            :class="step >= 3 ? 'bg-primary text-inverted' : 'bg-accented text-muted'"
          >
            3
          </div>
          <div class="text-xs font-medium ml-2" :class="step >= 3 ? 'text-primary' : 'text-muted'">
            {{ t('wizard_step_phases') }}
          </div>
        </div>
        <div class="w-8 sm:w-12 min-w-2 h-1 bg-accented rounded-full mx-2 overflow-hidden">
          <div
            class="h-full bg-primary transition-all duration-300"
            :style="{ width: step >= 4 ? '100%' : '0%' }"
          />
        </div>

        <!-- Step 4 -->
        <div
          :aria-current="step === 4 ? 'step' : undefined"
          class="flex items-center flex-shrink-0"
        >
          <div
            class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold transition-colors"
            :class="step >= 4 ? 'bg-primary text-inverted' : 'bg-accented text-muted'"
          >
            4
          </div>
          <div class="text-xs font-medium ml-2" :class="step >= 4 ? 'text-primary' : 'text-muted'">
            {{ t('wizard_step_schedule') }}
          </div>
        </div>
        <div class="w-8 sm:w-12 min-w-2 h-1 bg-accented rounded-full mx-2 overflow-hidden">
          <div
            class="h-full bg-primary transition-all duration-300"
            :style="{ width: step >= 5 ? '100%' : '0%' }"
          />
        </div>

        <!-- Step 5 -->
        <div
          :aria-current="step === 5 ? 'step' : undefined"
          class="flex items-center flex-shrink-0"
        >
          <div
            class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold transition-colors"
            :class="step >= 5 ? 'bg-primary text-inverted' : 'bg-accented text-muted'"
          >
            5
          </div>
          <div class="text-xs font-medium ml-2" :class="step >= 5 ? 'text-primary' : 'text-muted'">
            {{ t('wizard_step_details') }}
          </div>
        </div>
        <div class="w-8 sm:w-12 min-w-2 h-1 bg-accented rounded-full mx-2 overflow-hidden">
          <div
            class="h-full bg-primary transition-all duration-300"
            :style="{ width: step >= 6 ? '100%' : '0%' }"
          />
        </div>

        <!-- Step 6 -->
        <div
          :aria-current="step === 6 ? 'step' : undefined"
          class="flex items-center flex-shrink-0"
        >
          <div
            class="w-6 h-6 rounded-full flex items-center justify-center text-xs font-semibold transition-colors"
            :class="step >= 6 ? 'bg-primary text-inverted' : 'bg-accented text-muted'"
          >
            6
          </div>
          <div class="text-xs font-medium ml-2" :class="step >= 6 ? 'text-primary' : 'text-muted'">
            {{ t('wizard_step_review') }}
          </div>
        </div>
      </div>

      <!-- Step 1: Select Goal -->
      <div v-if="step === 1" class="space-y-6">
        <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_title_goal') }}</h3>

        <div v-if="loadingGoals" class="text-center py-8">
          <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
        </div>

        <div v-else class="space-y-4">
          <div
            v-if="goalsFailed"
            role="alert"
            class="text-center py-8 bg-muted rounded-lg border border-dashed border-accented"
          >
            <p class="text-sm text-muted mb-3">{{ t('wizard_goals_failed') }}</p>
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-arrow-clockwise-bold"
              @click="
                () => {
                  void fetchGoals()
                }
              "
            >
              {{ t('public_try_again') }}
            </UButton>
          </div>

          <!-- Create New Goal Option -->
          <button
            class="w-full p-4 rounded-lg border-2 border-dashed border-accented hover:border-primary hover:bg-primary/5 dark:hover:bg-primary/10 transition-colors flex items-center justify-center gap-2 text-muted hover:text-primary"
            @click="
              () => {
                showCreateGoal = true
              }
            "
          >
            <UIcon name="i-ph-plus-bold" class="w-5 h-5" />
            <span class="font-medium">{{ t('wizard_create_new_goal') }}</span>
          </button>

          <!-- Existing Goals -->
          <div
            v-if="goals.length > 0"
            class="space-y-3"
            role="radiogroup"
            :aria-label="t('wizard_choose_goal')"
          >
            <button
              v-for="goal in goals"
              :key="goal.id"
              type="button"
              role="radio"
              :aria-checked="selectedGoal?.id === goal.id"
              class="w-full rounded-lg border-2 p-4 text-left transition-all focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              :class="
                selectedGoal?.id === goal.id
                  ? 'border-primary bg-primary/5'
                  : 'border-default hover:border-primary/50'
              "
              @click="
                () => {
                  void selectGoal(goal)
                }
              "
            >
              <div class="flex justify-between items-start">
                <div>
                  <div class="font-semibold text-lg">{{ goal.title }}</div>
                  <div class="text-sm text-muted mt-1">{{ goal.description }}</div>
                  <div
                    v-if="goal.eventDate || goal.targetDate"
                    class="text-sm text-primary mt-2 flex items-center gap-1"
                  >
                    <UIcon name="i-ph-calendar-blank-bold" class="w-4 h-4" />
                    {{
                      t('wizard_target', {
                        date: formatGoalDate(goal.eventDate || goal.targetDate)
                      })
                    }}
                  </div>

                  <!-- Events List -->
                  <div v-if="goal.events?.length > 0" class="mt-3 space-y-1.5">
                    <div class="text-xs font-medium text-muted">
                      {{ t('wizard_associated_events') }}
                    </div>
                    <div class="flex flex-wrap gap-2">
                      <div
                        v-for="event in goal.events"
                        :key="event.id"
                        class="flex items-center gap-1.5 px-2 py-1 rounded bg-elevated border border-default"
                      >
                        <UIcon
                          name="i-ph-flag-bold"
                          class="w-3 h-3"
                          :class="event.priority === 'A' ? 'text-warning' : 'text-dimmed'"
                        />
                        <span class="text-2xs font-medium">{{ event.title }}</span>
                        <span class="text-2xs text-muted">• {{ formatEventDays(event) }}</span>
                        <UBadge
                          v-if="event.priority"
                          size="xs"
                          variant="soft"
                          :color="event.priority === 'A' ? 'warning' : 'neutral'"
                          class="text-2xs px-1 py-0 h-3"
                        >
                          {{ event.priority }}
                        </UBadge>
                      </div>
                    </div>
                  </div>
                </div>
                <UBadge :color="getPriorityColor(goal.priority)">{{
                  priorityLabel(goal.priority)
                }}</UBadge>
              </div>
            </button>
          </div>
        </div>
      </div>

      <!-- Step 2: Plan Strategy & Volume -->
      <div v-else-if="step === 2" class="space-y-8">
        <div class="flex items-center gap-3 mb-2">
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-ph-arrow-left-bold"
            variant="ghost"
            size="sm"
            @click="
              () => {
                cancelInitialization()
                step = 1
              }
            "
          />
          <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_title_strategy') }}</h3>
        </div>

        <!-- 1. Activity Types -->
        <div class="space-y-3">
          <label class="block text-sm font-medium">{{ t('wizard_which_activities') }}</label>
          <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div
              v-for="type in availableActivityTypes"
              :key="type.value"
              v-press
              :aria-pressed="selectedActivityTypes.includes(type.value)"
              class="p-3 rounded-lg border-2 text-center cursor-pointer transition-all select-none"
              :class="
                selectedActivityTypes.includes(type.value)
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/50'
                  : 'border-default text-muted hover:border-accented'
              "
              @click="
                () => {
                  void toggleActivityType(type.value)
                }
              "
            >
              <UIcon
                :name="type.icon"
                class="w-6 h-6 mb-1"
                :class="selectedActivityTypes.includes(type.value) ? 'text-primary' : 'text-dimmed'"
              />
              <div
                class="text-sm font-medium"
                :class="
                  selectedActivityTypes.includes(type.value) ? 'text-highlighted' : 'text-muted'
                "
              >
                {{ type.label }}
              </div>
            </div>
          </div>
        </div>

        <!-- 2. Volume -->
        <div class="space-y-4">
          <div class="flex justify-between items-end">
            <label class="block text-sm font-medium">{{ t('wizard_weekly_volume') }}</label>
            <span class="text-2xl font-semibold text-primary tabular-nums"
              >{{ volumeHours }}
              <span class="text-sm font-normal text-muted">{{
                t('wizard_hours_per_week')
              }}</span></span
            >
          </div>

          <USlider
            v-model="volumeHours"
            :aria-label="t('wizard_hours_per_week')"
            :min="3"
            :max="20"
            :step="0.5"
            color="primary"
          />

          <div class="flex justify-between text-xs text-muted px-1">
            <span>{{ t('wizard_volume_low') }}</span>
            <span>{{ t('wizard_volume_mid') }}</span>
            <span>{{ t('wizard_volume_high') }}</span>
          </div>

          <div class="text-xs text-muted bg-muted p-2 rounded">
            <UIcon name="i-ph-info-bold" class="w-3 h-3 inline mr-1" />
            {{ t('wizard_workouts_estimate', { count: Math.round(volumeHours / 1.5) }) }}
          </div>
        </div>

        <!-- 3. Strategy -->
        <div class="space-y-3">
          <div class="flex justify-between items-center">
            <label class="block text-sm font-medium">{{ t('wizard_training_approach') }}</label>
            <UButton
              variant="link"
              size="xs"
              color="primary"
              class="p-0"
              @click="
                () => {
                  void recommendStrategy()
                }
              "
            >
              {{ t('wizard_help_me_choose') }}
            </UButton>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              v-for="strat in strategyOptions"
              :key="strat.value"
              :aria-pressed="strategy === strat.value"
              class="relative p-4 rounded-lg border-2 text-left transition-all group overflow-hidden"
              :class="strategy === strat.value ? 'border-primary bg-primary/5' : 'border-default'"
              @click="
                () => {
                  strategy = strat.value
                }
              "
            >
              <!-- Selection Indicator -->
              <div v-if="strategy === strat.value" class="absolute top-2 right-2">
                <UIcon name="i-ph-check-circle-bold" class="w-5 h-5 text-primary" />
              </div>

              <div class="font-semibold mb-1">{{ strat.label }}</div>

              <!-- Mini Visualization -->
              <div class="h-8 w-full mb-2 opacity-50 group-hover:opacity-100 transition-opacity">
                <!-- Simple SVG sparklines -->
                <svg
                  v-if="strat.value === 'LINEAR'"
                  aria-hidden="true"
                  viewBox="0 0 100 20"
                  class="w-full h-full stroke-current text-primary"
                  fill="none"
                >
                  <path d="M0 18 L20 15 L40 12 L60 8 L80 4 L100 0" stroke-width="2" />
                </svg>
                <svg
                  v-else-if="strat.value === 'POLARIZED'"
                  aria-hidden="true"
                  viewBox="0 0 100 20"
                  class="w-full h-full stroke-current text-primary"
                  fill="none"
                >
                  <path
                    d="M0 18 L15 18 L20 2 L25 18 L40 18 L45 2 L50 18 L100 18"
                    stroke-width="2"
                  />
                </svg>
                <svg
                  v-else-if="strat.value === 'BLOCK'"
                  aria-hidden="true"
                  viewBox="0 0 100 20"
                  class="w-full h-full stroke-current text-primary"
                  fill="none"
                >
                  <path
                    d="M0 15 L30 15 L30 5 L60 5 L60 15 L90 15 L90 2"
                    stroke-width="2"
                    step="after"
                  />
                </svg>
                <svg
                  v-else-if="strat.value === 'UNDULATING'"
                  aria-hidden="true"
                  viewBox="0 0 100 20"
                  class="w-full h-full stroke-current text-primary"
                  fill="none"
                >
                  <path d="M0 10 Q25 0 50 10 T100 10" stroke-width="2" />
                </svg>
                <svg
                  v-else-if="strat.value === 'REVERSE'"
                  aria-hidden="true"
                  viewBox="0 0 100 20"
                  class="w-full h-full stroke-current text-primary"
                  fill="none"
                >
                  <path d="M0 0 L20 4 L40 8 L60 12 L80 15 L100 18" stroke-width="2" />
                </svg>
                <svg
                  v-else-if="strat.value === 'MAINTENANCE'"
                  aria-hidden="true"
                  viewBox="0 0 100 20"
                  class="w-full h-full stroke-current text-primary"
                  fill="none"
                >
                  <path d="M0 10 L100 10" stroke-width="2" />
                </svg>
              </div>

              <div class="text-xs text-muted leading-tight">{{ strat.description }}</div>
            </button>
          </div>

          <div
            v-if="aiRecommendation"
            class="text-xs text-primary bg-primary/5 p-2 rounded flex gap-2 items-start animate-in fade-in slide-in-from-top-1"
          >
            <UIcon name="i-ph-sparkle-bold" class="w-4 h-4 mt-0.5 flex-shrink-0" />
            <span>{{ aiRecommendation }}</span>
          </div>
        </div>

        <!-- 3.5 Recovery Rhythm (NEW) -->
        <div class="space-y-4 pt-4 border-t border-default">
          <div class="flex justify-between items-center">
            <div>
              <label class="block text-sm font-semibold">{{ t('wizard_recovery_cycle') }}</label>
              <p class="text-xs text-muted">{{ t('wizard_rest_week_question') }}</p>
            </div>
            <UBadge v-if="userAge >= 45" color="primary" variant="soft" size="xs">{{
              t('wizard_recommended_masters')
            }}</UBadge>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              class="p-3 rounded-lg border-2 text-left transition-all flex items-start gap-3"
              :aria-pressed="recoveryRhythm === 2"
              :class="
                recoveryRhythm === 2
                  ? 'border-primary bg-primary/5'
                  : 'border-default hover:border-accented'
              "
              @click="
                () => {
                  recoveryRhythm = 2
                }
              "
            >
              <div
                class="w-10 h-10 rounded bg-elevated flex items-center justify-center flex-shrink-0"
              >
                <span class="font-semibold text-lg">1:1</span>
              </div>
              <div class="flex-1 min-w-0">
                <div class="font-semibold text-sm">{{ t('wizard_rhythm_return') }}</div>
                <div class="text-2xs text-muted leading-tight mt-0.5">
                  {{ t('wizard_rhythm_return_desc') }}
                </div>
              </div>
            </button>

            <button
              class="p-3 rounded-lg border-2 text-left transition-all flex items-start gap-3"
              :aria-pressed="recoveryRhythm === 3"
              :class="
                recoveryRhythm === 3
                  ? 'border-primary bg-primary/5'
                  : 'border-default hover:border-accented'
              "
              @click="
                () => {
                  recoveryRhythm = 3
                }
              "
            >
              <div
                class="w-10 h-10 rounded bg-elevated flex items-center justify-center flex-shrink-0"
              >
                <span class="font-semibold text-lg">2:1</span>
              </div>
              <div class="flex-1 min-w-0">
                <div class="font-semibold text-sm">{{ t('wizard_rhythm_high') }}</div>
                <div class="text-2xs text-muted leading-tight mt-0.5">
                  {{ t('wizard_rhythm_high_desc') }}
                </div>
              </div>
            </button>

            <button
              class="p-3 rounded-lg border-2 text-left transition-all flex items-start gap-3"
              :aria-pressed="recoveryRhythm === 4"
              :class="
                recoveryRhythm === 4
                  ? 'border-primary bg-primary/5'
                  : 'border-default hover:border-accented'
              "
              @click="
                () => {
                  recoveryRhythm = 4
                }
              "
            >
              <div
                class="w-10 h-10 rounded bg-elevated flex items-center justify-center flex-shrink-0"
              >
                <span class="font-semibold text-lg">3:1</span>
              </div>
              <div class="flex-1 min-w-0">
                <div class="font-semibold text-sm">{{ t('wizard_rhythm_standard') }}</div>
                <div class="text-2xs text-muted leading-tight mt-0.5">
                  {{ t('wizard_rhythm_standard_desc') }}
                </div>
              </div>
            </button>

            <button
              class="p-3 rounded-lg border-2 text-left transition-all flex items-start gap-3"
              :aria-pressed="recoveryRhythm === 5"
              :class="
                recoveryRhythm === 5
                  ? 'border-primary bg-primary/5'
                  : 'border-default hover:border-accented'
              "
              @click="
                () => {
                  recoveryRhythm = 5
                }
              "
            >
              <div
                class="w-10 h-10 rounded bg-elevated flex items-center justify-center flex-shrink-0"
              >
                <span class="font-semibold text-lg">4:1</span>
              </div>
              <div class="flex-1 min-w-0">
                <div class="font-semibold text-sm">{{ t('wizard_rhythm_pro') }}</div>
                <div class="text-2xs text-muted leading-tight mt-0.5">
                  {{ t('wizard_rhythm_pro_desc') }}
                </div>
              </div>
            </button>
          </div>
        </div>

        <!-- 3.6 Starting Readiness (NEW) -->
        <div class="space-y-4 pt-4 border-t border-default">
          <div>
            <label class="block text-sm font-semibold">{{ t('wizard_starting_point') }}</label>
            <p class="text-xs text-muted">{{ t('wizard_readiness_question') }}</p>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <button
              class="p-3 rounded-lg border-2 text-left transition-all flex flex-col gap-2"
              :aria-pressed="startingPhase === 'BASE'"
              :class="
                startingPhase === 'BASE'
                  ? 'border-primary bg-primary/5'
                  : 'border-default hover:border-accented'
              "
              @click="
                () => {
                  startingPhase = 'BASE'
                }
              "
            >
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-flag-bold" class="w-5 h-5 text-muted" />
                <span class="font-semibold text-sm">{{ t('wizard_fresh_start') }}</span>
              </div>
              <div class="text-xs text-muted">
                {{ t('wizard_fresh_start_desc') }}
              </div>
            </button>

            <button
              class="p-3 rounded-lg border-2 text-left transition-all flex flex-col gap-2"
              :aria-pressed="startingPhase === 'BUILD'"
              :class="
                startingPhase === 'BUILD'
                  ? 'border-primary bg-primary/5'
                  : 'border-default hover:border-accented'
              "
              @click="
                () => {
                  startingPhase = 'BUILD'
                }
              "
            >
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-trend-up-bold" class="w-5 h-5 text-warning" />
                <span class="font-semibold text-sm">{{ t('wizard_development_ready') }}</span>
              </div>
              <div class="text-xs text-muted">
                {{ t('wizard_development_ready_desc') }}
              </div>
            </button>

            <button
              class="p-3 rounded-lg border-2 text-left transition-all flex flex-col gap-2"
              :aria-pressed="startingPhase === 'PEAK'"
              :class="
                startingPhase === 'PEAK'
                  ? 'border-primary bg-primary/5'
                  : 'border-default hover:border-accented'
              "
              @click="
                () => {
                  startingPhase = 'PEAK'
                }
              "
            >
              <div class="flex items-center gap-2">
                <UIcon name="i-ph-trophy-bold" class="w-5 h-5 text-error" />
                <span class="font-semibold text-sm">{{ t('wizard_competition_ready') }}</span>
              </div>
              <div class="text-xs text-muted">
                {{ t('wizard_competition_ready_desc') }}
              </div>
            </button>
          </div>
        </div>

        <!-- 4. Timeline -->
        <div class="bg-muted p-4 rounded-lg space-y-4">
          <div class="flex items-center justify-between">
            <label class="block text-sm font-medium">{{ t('wizard_timeline_mode') }}</label>
            <div class="flex items-center gap-2">
              <span
                class="text-xs text-muted"
                :class="{ 'text-primary font-medium': !isEventBased }"
                >{{ t('wizard_duration') }}</span
              >
              <USwitch v-model="isEventBased" :aria-label="t('wizard_event_date')" size="lg" />
              <span
                class="text-xs text-muted"
                :class="{ 'text-primary font-medium': isEventBased }"
                >{{ t('wizard_event_date') }}</span
              >
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div v-if="isEventBased">
              <label class="block text-xs font-medium text-muted mb-1">{{
                t('wizard_target_event_date')
              }}</label>
              <div class="font-semibold text-lg">
                {{
                  endDate ? formatDay(endDate, { year: 'numeric' }) : t('wizard_select_goal_event')
                }}
              </div>
              <div class="text-xs text-muted mt-1">{{ t('wizard_backwards_plan') }}</div>
            </div>

            <div v-else>
              <label class="block text-xs font-medium text-muted mb-1">{{
                t('wizard_duration')
              }}</label>
              <USelect
                v-model="durationWeeks"
                :aria-label="t('wizard_duration')"
                :items="durationOptions"
                value-key="value"
              />
            </div>

            <div>
              <label class="block text-xs font-medium text-muted mb-1">{{
                t('wizard_start_date')
              }}</label>
              <UInput v-model="startDate" :aria-label="t('wizard_start_date')" type="date" />
            </div>
          </div>
        </div>
      </div>

      <!-- Step 3: Review Timeline -->
      <div v-else-if="step === 3" class="space-y-6">
        <div class="flex items-center gap-3 mb-2">
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-ph-arrow-left-bold"
            variant="ghost"
            size="sm"
            @click="
              () => {
                step = 2
              }
            "
          />
          <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_title_timeline') }}</h3>
        </div>

        <div v-if="generatedPlan" class="space-y-6">
          <!-- AI Rationale -->
          <div
            v-if="generatedPlan.description"
            class="bg-muted p-4 rounded-lg flex items-start gap-3"
          >
            <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-primary mt-0.5 flex-shrink-0" />
            <div class="text-sm text-primary leading-relaxed">
              &ldquo;{{ generatedPlan.description }}&rdquo;
            </div>
          </div>

          <p class="text-sm text-muted">
            {{ t('wizard_based_on_start', { phase: blockTypeLabel(startingPhase) }) }}
          </p>

          <div class="space-y-4">
            <div
              v-for="block in generatedPlan.blocks"
              :key="block.id"
              class="w-full border-2 border-default rounded-lg p-4 flex flex-col sm:flex-row gap-4 items-start sm:items-center bg-default"
            >
              <div class="flex items-center gap-3 w-full">
                <div
                  class="w-6 h-6 rounded-full border-2 border-primary bg-primary flex items-center justify-center flex-shrink-0"
                >
                  <div class="w-2 h-2 rounded-full bg-white" />
                </div>
                <div class="flex-1 min-w-0">
                  <div class="flex justify-between items-center">
                    <h4 class="text-sm font-semibold text-highlighted truncate">
                      {{ block.name.split('[')[0].trim() }}
                    </h4>
                    <UBadge size="xs" color="neutral" variant="soft">{{
                      blockTypeLabel(block.type)
                    }}</UBadge>
                  </div>
                  <div class="text-xs text-muted mt-1">{{ getBlockDescription(block.type) }}</div>
                  <div class="flex items-center gap-2 mt-2">
                    <span class="text-xs font-medium px-2 py-0.5 rounded bg-elevated">
                      {{ t('wizard_block_weeks', { count: block.durationWeeks }) }}
                    </span>
                    <span class="text-xs text-muted">
                      {{ t('wizard_starts', { date: formatDay(block.startDate) }) }}
                    </span>
                  </div>

                  <!-- Events in this Block -->
                  <div
                    v-if="getEventsInBlock(block).length > 0"
                    class="mt-3 pt-3 border-t border-default divide-y divide-default"
                  >
                    <div class="text-xs font-medium text-muted">
                      {{ t('wizard_key_events') }}
                    </div>
                    <div
                      v-for="event in getEventsInBlock(block)"
                      :key="event.id"
                      class="flex items-center gap-2 py-3 first:pt-0 last:pb-0"
                    >
                      <UBadge
                        :color="event.priority === 'A' ? 'primary' : 'neutral'"
                        size="xs"
                        variant="solid"
                        class="w-5 h-5 flex items-center justify-center p-0"
                      >
                        {{ event.priority }}
                      </UBadge>
                      <div class="flex-1 min-w-0">
                        <div class="text-xs font-semibold truncate">{{ event.title }}</div>
                        <div class="text-2xs text-muted">
                          {{ formatEventDays(event, { weekday: 'short' }) }}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- Step 4: Schedule & Existing Workouts -->
      <div v-else-if="step === 4" class="space-y-6">
        <div class="flex items-center gap-3 mb-2">
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-ph-arrow-left-bold"
            variant="ghost"
            size="sm"
            @click="
              () => {
                step = 3
              }
            "
          />
          <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_title_schedule') }}</h3>
        </div>

        <div class="space-y-4">
          <div
            v-if="loadingWorkouts"
            class="flex flex-col items-center justify-center py-8 space-y-3"
          >
            <UIcon name="i-ph-circle-notch-bold" class="w-8 h-8 animate-spin text-primary" />
            <p class="text-sm text-muted">{{ t('wizard_checking_workouts') }}</p>
          </div>

          <div v-else-if="workoutsFailed" role="alert" class="bg-muted p-4 rounded-lg space-y-3">
            <p class="text-sm text-default">{{ t('wizard_workouts_failed') }}</p>
            <UButton
              color="neutral"
              variant="outline"
              icon="i-ph-arrow-clockwise-bold"
              @click="
                () => {
                  void fetchIndependentWorkouts()
                }
              "
            >
              {{ t('public_try_again') }}
            </UButton>
          </div>

          <div v-else-if="independentWorkouts.length > 0" class="space-y-4">
            <div class="bg-elevated p-4 rounded-lg text-sm text-default">
              <p>
                <template
                  v-for="(part, index) in boldParts(
                    t('wizard_found_workouts', { count: independentWorkouts.length })
                  )"
                  :key="index"
                >
                  <strong v-if="part.bold">{{ part.text }}</strong>
                  <template v-else>{{ part.text }}</template>
                </template>
              </p>
              <p class="mt-1">
                <template
                  v-for="(part, index) in boldParts(t('wizard_keep_workouts'))"
                  :key="index"
                >
                  <strong v-if="part.bold">{{ part.text }}</strong>
                  <template v-else>{{ part.text }}</template>
                </template>
              </p>
            </div>

            <div class="border border-default rounded-lg overflow-hidden">
              <div class="bg-muted p-2 border-b border-default flex justify-between items-center">
                <span class="text-xs font-medium text-muted ml-2">{{ t('wizard_workouts') }}</span>
                <UButton
                  size="xs"
                  color="neutral"
                  variant="ghost"
                  @click="
                    () => {
                      void toggleSelectAll()
                    }
                  "
                >
                  {{
                    anchorWorkoutIds.length === independentWorkouts.length
                      ? t('wizard_unselect_all')
                      : t('wizard_select_all')
                  }}
                </UButton>
              </div>
              <div class="max-h-60 overflow-y-auto p-2 space-y-1">
                <div
                  v-for="workout in independentWorkouts"
                  :key="workout.id"
                  data-mouse-shortcut
                  class="flex items-center gap-3 p-2 hover:bg-muted rounded cursor-pointer transition-colors"
                  :class="anchorWorkoutIds.includes(workout.id) ? 'bg-primary/5' : ''"
                  @click="
                    () => {
                      void toggleAnchor(workout.id)
                    }
                  "
                >
                  <UCheckbox
                    :aria-label="workout.title"
                    :model-value="anchorWorkoutIds.includes(workout.id)"
                    @update:model-value="toggleAnchor(workout.id)"
                    @click.stop
                  />
                  <div class="flex-1 min-w-0">
                    <div class="flex justify-between items-center">
                      <span
                        class="font-medium text-sm truncate"
                        :class="anchorWorkoutIds.includes(workout.id) ? 'text-primary' : ''"
                        >{{ workout.title }}</span
                      >
                      <span class="text-xs text-muted tabular-nums">{{
                        formatDay(workout.date, { year: 'numeric' })
                      }}</span>
                    </div>
                    <div class="flex items-center gap-2 mt-0.5">
                      <UIcon
                        v-if="anchorWorkoutIds.includes(workout.id)"
                        name="i-ph-lock-simple-bold"
                        class="w-3 h-3 text-primary"
                      />
                      <span class="text-xs text-muted truncate"
                        >{{ activityTypeLabel(workout.type) }} •
                        {{ Math.round((workout.durationSec || 0) / 60) }}m</span
                      >
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div
            v-else
            class="text-center py-12 bg-muted rounded-lg border border-dashed border-accented"
          >
            <UIcon name="i-ph-calendar-blank-bold" class="w-12 h-12 text-dimmed mb-3 mx-auto" />
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('wizard_no_conflicts') }}
            </h4>
            <p class="text-sm text-muted mt-1">{{ t('wizard_schedule_clear') }}</p>
          </div>
        </div>
      </div>

      <!-- Step 5: Custom Instructions -->
      <div v-else-if="step === 5" class="space-y-6">
        <div class="flex items-center gap-3 mb-2">
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-ph-arrow-left-bold"
            variant="ghost"
            size="sm"
            @click="
              () => {
                step = 4
              }
            "
          />
          <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_title_details') }}</h3>
        </div>

        <div class="space-y-4">
          <p class="text-sm text-muted">
            {{ t('wizard_details_intro') }}
          </p>

          <UFormField :label="t('wizard_custom_instructions')">
            <UTextarea
              v-model="customInstructions"
              :placeholder="t('wizard_instructions_placeholder')"
              :rows="6"
              :maxlength="5000"
              class="w-full"
            />
          </UFormField>

          <div class="bg-muted p-4 rounded-lg flex items-start gap-3">
            <UIcon name="i-ph-lightbulb-bold" class="w-5 h-5 text-primary mt-0.5" />
            <div class="text-xs text-primary leading-relaxed">
              <strong>{{ t('wizard_tip_label') }}</strong> {{ t('wizard_tip_text') }}
            </div>
          </div>
        </div>
      </div>

      <!-- Step 6: Final Review -->
      <div v-else-if="step === 6" class="space-y-6">
        <div class="flex items-center gap-3 mb-2">
          <UButton
            :aria-label="$t({ key: 'a11y_back', ns: 'common' })"
            icon="i-ph-arrow-left-bold"
            variant="ghost"
            size="sm"
            @click="
              () => {
                step = 5
              }
            "
          />
          <h3 class="text-base font-semibold text-highlighted">{{ t('wizard_title_review') }}</h3>
        </div>

        <div v-if="generatedPlan" class="space-y-6">
          <!-- AI Rationale -->
          <div
            v-if="generatedPlan.description"
            class="bg-muted p-4 rounded-lg flex items-start gap-3"
          >
            <UIcon name="i-ph-sparkle-bold" class="w-5 h-5 text-primary mt-0.5 flex-shrink-0" />
            <div class="text-sm text-primary leading-relaxed">
              &ldquo;{{ generatedPlan.description }}&rdquo;
            </div>
          </div>

          <div class="bg-elevated p-4 rounded-lg text-sm text-default">
            <template
              v-for="(part, index) in boldParts(
                t('wizard_summary', {
                  strategy: strategyLabel(generatedPlan.strategy),
                  goal: selectedGoal.title,
                  block: selectedBlock?.name.split('[')[0].trim() || '',
                  count: filteredBlocks.length
                })
              )"
              :key="index"
            >
              <strong v-if="part.bold">{{ part.text }}</strong>
              <template v-else>{{ part.text }}</template>
            </template>
          </div>

          <!-- Add a note about background generation -->
          <div class="bg-warning/5 p-4 rounded-lg text-sm text-warning flex items-start gap-2">
            <UIcon name="i-ph-info-bold" class="w-5 h-5 flex-shrink-0 mt-0.5" />
            <div>
              <strong>{{ t('wizard_note_label') }}</strong> {{ t('wizard_note_text') }}
            </div>
          </div>

          <!-- Block Timeline Visualization -->
          <div class="space-y-4">
            <div
              v-for="block in filteredBlocks"
              :key="block.order"
              class="border border-default rounded-lg p-4 flex flex-col sm:flex-row gap-4 items-start sm:items-center"
            >
              <div
                class="text-center min-w-[60px] w-full sm:w-auto flex sm:block justify-between sm:justify-center items-center"
              >
                <div class="text-xs text-muted">{{ t('wizard_weeks_heading') }}</div>
                <div class="font-semibold text-lg">{{ block.durationWeeks }}</div>
              </div>

              <div class="flex-1 w-full">
                <div
                  class="flex flex-col sm:flex-row sm:justify-between sm:items-center mb-1 gap-1"
                >
                  <h4 class="text-sm font-semibold text-highlighted">
                    {{ block.name.split('[')[0].trim() }}
                  </h4>
                  <span class="text-xs px-2 py-1 rounded bg-elevated w-fit">{{
                    formatDay(block.startDate)
                  }}</span>
                </div>
                <div class="text-sm text-muted mb-2">{{ getBlockDescription(block.type) }}</div>
                <div class="flex flex-wrap gap-2">
                  <UBadge size="xs" color="primary" variant="subtle">{{
                    t('wizard_block_focus', { focus: formatFocus(block.primaryFocus) })
                  }}</UBadge>
                  <UBadge size="xs" color="neutral" variant="subtle">{{
                    blockTypeLabel(block.type)
                  }}</UBadge>
                  <UBadge
                    v-if="block.name.includes('[Race:')"
                    size="xs"
                    color="info"
                    variant="soft"
                    icon="i-ph-flag-bold"
                  >
                    {{ block.name.match(/\[Race: (.*?)\]/)?.[1] || t('wizard_race') }}
                  </UBadge>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>

    <!-- Create Goal Modal (Nested) -->
    <UModal
      v-model:open="showCreateGoal"
      :title="t('wizard_create_goal_title')"
      :description="t('wizard_create_goal_description')"
    >
      <template #body>
        <EventGoalWizard
          :live-values="liveGoalValues"
          @created="onGoalCreated"
          @close="showCreateGoal = false"
        />
      </template>
    </UModal>

    <!-- Sticky Footer Actions -->
    <div class="pt-4 border-t mt-auto flex justify-end bg-default sticky bottom-0 z-10 gap-3">
      <template v-if="step === 1">
        <UButton
          v-if="selectedGoal"
          size="xl"
          color="primary"
          icon="i-ph-arrow-right-bold"
          @click="
            () => {
              step = 2
            }
          "
        >
          {{ t('wizard_next_strategy') }}
        </UButton>
      </template>

      <template v-else-if="step === 2">
        <UButton
          size="xl"
          color="primary"
          :loading="initializing"
          icon="i-ph-sparkle-bold"
          :disabled="selectedActivityTypes.length === 0 || (isEventBased && !endDate)"
          @click="
            () => {
              void initializePlan()
            }
          "
        >
          {{ t('wizard_generate_phases') }}
        </UButton>
      </template>

      <template v-else-if="step === 3">
        <UButton
          size="xl"
          color="primary"
          icon="i-ph-arrow-right-bold"
          @click="
            () => {
              step = 4
            }
          "
        >
          {{ t('wizard_next_schedule') }}
        </UButton>
      </template>

      <template v-else-if="step === 4">
        <UButton
          size="xl"
          color="primary"
          icon="i-ph-arrow-right-bold"
          :disabled="loadingWorkouts"
          @click="
            () => {
              step = 5
            }
          "
        >
          {{ t(workoutsFailed ? 'wizard_continue_without_workouts' : 'wizard_next_details') }}
        </UButton>
      </template>

      <template v-else-if="step === 5">
        <UButton
          size="xl"
          color="primary"
          icon="i-ph-arrow-right-bold"
          @click="
            () => {
              step = 6
            }
          "
        >
          {{ t('wizard_review_plan') }}
        </UButton>
      </template>

      <template v-else-if="step === 6">
        <UButton
          variant="ghost"
          @click="
            () => {
              step = 5
            }
          "
          >{{ t('wizard_back') }}</UButton
        >
        <UButton
          size="xl"
          color="primary"
          :loading="activating"
          icon="i-ph-check-circle-bold"
          @click="
            () => {
              void confirmPlan()
            }
          "
        >
          {{ t('wizard_start_training') }}
        </UButton>
      </template>
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useEnumLabel } from '~/composables/useEnumLabel'
  import { useTranslate } from '@tolgee/vue'
  import { eventLastDay } from '#shared/event-dates'
  import { raceTypesOfGoal, sportForRaceType } from '#shared/race-types'
  import { isPlannedNote } from '#shared/planned-note'
  import { DEFAULT_PLAN_SPORTS, PLAN_SPORTS, planSportOf } from '#shared/plan-sports'
  import EventGoalWizard from '~/components/goals/EventGoalWizard.vue'
  import { useUserStore } from '~/stores/user'
  import { TRAINING_BLOCK_FOCUSES } from '~/utils/training-constants'

  const { activityTypeLabel } = useEnumLabel()
  const { serverError } = useServerMessage()

  const { t } = useTranslate('plans')

  const emit = defineEmits(['close', 'plan-created'])
  const toast = useToast()
  const upgradeModal = useUpgradeModal()
  const { getUserLocalDate, timezone } = useFormat()
  const userStore = useUserStore()

  // State
  const step = ref(1)
  const wizardProgressRef = ref<HTMLElement | null>(null)
  const wizardStepLabels = computed(() =>
    ['goal', 'strategy', 'phases', 'schedule', 'details', 'review'].map((key) =>
      t.value(`wizard_step_${key}`)
    )
  )

  watch(step, async () => {
    await nextTick()
    wizardProgressRef.value?.scrollTo({ left: 0, behavior: 'smooth' })
  })
  const loadingGoals = ref(false)
  const showCreateGoal = ref(false)
  const goals = ref<any[]>([])
  const liveGoalValues = ref<{ weight?: number | null; ftp?: number | null } | null>(null)
  const selectedGoal = ref<any>(null)

  function handleQuotaError(
    error: any,
    featureTitle: string,
    featureDescription: string,
    operation: 'weekly_plan_generation' | 'plan_structure' = 'weekly_plan_generation'
  ) {
    if (error.statusCode === 429 || error.message?.toLowerCase().includes('quota exceeded')) {
      void (async () => {
        const { showQuotaPaywall } = useQuotaPaywall()
        await showQuotaPaywall({
          operation,
          title: t.value('wizard_quota_title'),
          featureTitle,
          reason: 'quota_exceeded'
        })
      })()
      return true
    }

    if (error.statusCode === 403 || error.message?.toLowerCase().includes('upgrade to pro')) {
      upgradeModal.show({
        title: t.value('dashboard_pro_feature'),
        featureTitle,
        featureDescription,
        recommendedTier: 'pro',
        bullets: [
          t.value('dashboard_bullet_weekly_plans'),
          t.value('dashboard_bullet_blocks'),
          t.value('dashboard_bullet_analysis')
        ]
      })
      return true
    }
    return false
  }

  // Step 2 State
  const volumeHours = ref(6) // Default 6 hours
  const strategy = ref('LINEAR')
  const recoveryRhythm = ref(4) // Default 3:1
  const startingPhase = ref('BASE')

  // Determine age-based recommendation
  // The dashboard profile carries the age, not the birth date. 0 means unknown.
  const userAge = computed(() => userStore.profile?.age || 0)

  watch(
    userAge,
    (newAge) => {
      if (newAge >= 45) {
        recoveryRhythm.value = 3 // Set 2:1 for masters
      }
    },
    { immediate: true }
  )

  // Initialize with local today
  const startDate = ref(getUserLocalDate().toISOString().split('T')[0])
  const endDate = ref('')
  const isEventBased = ref(true)
  const durationWeeks = ref(12)
  const aiRecommendation = ref('')

  const durationOptions = computed(() =>
    [4, 8, 12, 16, 24, 52].map((value) => ({
      label: t.value(`wizard_duration_${value}`),
      value
    }))
  )

  const selectedActivityTypes = ref<string[]>(['Ride'])
  let hasChosenActivityTypes = false
  const availableActivityTypes = computed(() => [
    { value: 'Ride', label: t.value('wizard_activity_cycling'), icon: getWorkoutIcon('Ride') },
    { value: 'Run', label: t.value('wizard_activity_running'), icon: getWorkoutIcon('Run') },
    {
      value: 'Swim',
      label: t.value('wizard_activity_swimming'),
      icon: getWorkoutIcon('Swim')
    },
    { value: 'Gym', label: t.value('wizard_activity_strength'), icon: getWorkoutIcon('Gym') },
    ...PLAN_SPORTS.filter((type) => !DEFAULT_PLAN_SPORTS.includes(type)).map((type) => ({
      value: type,
      label: activityTypeLabel(type),
      icon: getWorkoutIcon(type)
    }))
  ])

  // Step 3 State (NEW)
  const selectedBlock = computed(() => {
    if (!generatedPlan.value?.blocks) return null
    return generatedPlan.value.blocks[0]
  })

  const filteredBlocks = computed(() => {
    if (!generatedPlan.value?.blocks) return []
    return generatedPlan.value.blocks
  })

  // Step 4 State
  const customInstructions = ref('')
  const initializing = ref(false)
  const anchorWorkoutIds = ref<string[]>([])
  const independentWorkouts = ref<any[]>([])
  const loadingWorkouts = ref(false)

  const workoutsFailed = ref(false)
  const excludedWorkoutIds = new Set<string>()
  let workoutsRequest = 0

  async function fetchIndependentWorkouts() {
    const request = ++workoutsRequest
    // The list is loaded again on every visit of this step, so keep what was left out.
    for (const { id } of independentWorkouts.value) {
      if (anchorWorkoutIds.value.includes(id)) excludedWorkoutIds.delete(id)
      else excludedWorkoutIds.add(id)
    }
    loadingWorkouts.value = true
    workoutsFailed.value = false
    try {
      // Use selected block start date or plan start date
      const startD = selectedBlock.value?.startDate || startDate.value
      if (!startD) return

      const start = new Date(startD)
      // The last day of the last week, which can lie after the event
      const end = new Date(start)
      end.setUTCDate(end.getUTCDate() + totalWeeks.value * 7 - 1)

      const workouts: any[] = await ($fetch as any)('/api/planned-workouts', {
        query: {
          startDate: start.toISOString(),
          endDate: end.toISOString(),
          withoutStructure: true
        }
      })
      if (request !== workoutsRequest) return
      // A note or a skipped workout is no session to plan around, and what the running plan generated goes
      // when the new one takes its place.
      const openWorkouts = workouts.filter(
        (w) =>
          !isPlannedNote(w) &&
          w.completionStatus !== 'SKIPPED' &&
          (!w.trainingWeekId || w.managedBy === 'USER' || w.completed)
      )
      independentWorkouts.value = openWorkouts
      anchorWorkoutIds.value = openWorkouts
        .map((w) => w.id)
        .filter((id) => !excludedWorkoutIds.has(id))
    } catch (e) {
      console.error('Failed to fetch independent workouts', e)
      if (request !== workoutsRequest) return
      independentWorkouts.value = []
      anchorWorkoutIds.value = []
      workoutsFailed.value = true
    } finally {
      if (request === workoutsRequest) loadingWorkouts.value = false
    }
  }

  // Watch step to fetch workouts when entering Step 4
  watch(step, (newStep) => {
    if (newStep === 4) {
      fetchIndependentWorkouts()
    }
  })

  // Step 6 State
  const generatedPlan = ref<any>(null)
  const activating = ref(false)
  const shouldAbandonDraftOnUnmount = ref(true)

  const strategyOptions = computed(() =>
    ['LINEAR', 'POLARIZED', 'BLOCK', 'UNDULATING', 'REVERSE', 'MAINTENANCE'].map((value) => ({
      value,
      label: t.value(`wizard_strategy_${value.toLowerCase()}`),
      description: t.value(`wizard_strategy_${value.toLowerCase()}_desc`)
    }))
  )

  const totalWeeks = computed(() => {
    if (!filteredBlocks.value) return 0
    return filteredBlocks.value.reduce((acc: number, b: any) => acc + b.durationWeeks, 0)
  })

  // Methods
  const goalsFailed = ref(false)
  let createdGoalId: string | undefined
  let goalsRequest = 0

  async function fetchGoals() {
    const request = ++goalsRequest
    loadingGoals.value = true
    goalsFailed.value = false
    try {
      const data: any = await $fetch<any, string & {}>('/api/goals')
      if (request !== goalsRequest) return
      goals.value = data.goals || []
      liveGoalValues.value = data.liveValues
      // Once the athlete has moved on, the goal they chose stays.
      const created =
        step.value === 1 && createdGoalId && goals.value.find((goal) => goal.id === createdGoalId)
      if (created) selectGoal(created)
    } catch (error) {
      console.error('Error fetching goals', error)
      if (request === goalsRequest) goalsFailed.value = true
    } finally {
      if (request === goalsRequest) loadingGoals.value = false
    }
  }

  function selectGoal(goal: any) {
    createdGoalId = undefined
    if (selectedGoal.value?.id !== goal.id) cancelInitialization()
    selectedGoal.value = goal
    if (!hasChosenActivityTypes) selectedActivityTypes.value = activityTypesForGoal(goal)
    const targetDate = goal.eventDate || goal.targetDate
    if (targetDate) {
      const day = formatStoredDay(targetDate, timezone.value, 'yyyy-MM-dd')
      const event = goal.events?.find((e: any) => String(e.date).slice(0, 10) === day)
      endDate.value = event ? eventLastDay(event) : day
    } else {
      const lastDay = (goal.events ?? []).map(eventLastDay).sort().at(-1) ?? ''
      // No plan can lead to races that are all over.
      endDate.value = lastDay >= getUserLocalDate().toISOString().slice(0, 10) ? lastDay : ''
    }
    isEventBased.value = Boolean(endDate.value)
  }

  function onGoalCreated(goal?: { id: string }) {
    showCreateGoal.value = false
    createdGoalId = goal?.id
    fetchGoals() // Refresh list
    toast.add({ title: t.value('wizard_goal_created'), color: 'success' })
  }

  function getPriorityColor(p: string) {
    if (p === 'HIGH') return 'error'
    if (p === 'MEDIUM') return 'warning'
    return 'success'
  }

  function getBlockDescription(type: string) {
    const known = ['BASE', 'BUILD', 'PEAK', 'RACE', 'TRANSITION']
    return known.includes(type)
      ? t.value(`wizard_block_desc_${type.toLowerCase()}`)
      : t.value('wizard_block_desc_default')
  }

  function blockTypeLabel(type: string) {
    const known = ['PREP', 'BASE', 'BUILD', 'PEAK', 'RACE', 'TRANSITION']
    return known.includes(type) ? t.value(`wizard_block_type_${type.toLowerCase()}`) : type
  }

  function strategyLabel(value: string) {
    return strategyOptions.value.find((option) => option.value === value)?.label || value
  }

  function priorityLabel(priority: string) {
    return ['HIGH', 'MEDIUM', 'LOW'].includes(priority)
      ? t.value(`wizard_priority_${priority.toLowerCase()}`)
      : priority
  }

  // Text between ** markers in a translation is shown in bold
  function boldParts(text: string) {
    return text.split('**').map((part, index) => ({ text: part, bold: index % 2 === 1 }))
  }

  const { formatLocalizedDate, formatLocalizedDateRange } = useLocalizedDate()

  // Plan days are stored at UTC midnight
  function formatEventDays(event: any, options: Intl.DateTimeFormatOptions = {}) {
    return formatLocalizedDateRange(event.date, event.endDate, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
      ...options
    })
  }

  function formatDay(date: string | Date, options: Intl.DateTimeFormatOptions = {}) {
    return formatLocalizedDate(date, {
      month: 'short',
      day: 'numeric',
      timeZone: 'UTC',
      ...options
    })
  }

  function formatGoalDate(date: string) {
    const isUtcMidnight = new Date(date).getTime() % (24 * 60 * 60 * 1000) === 0
    return formatLocalizedDate(date, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      timeZone: isUtcMidnight ? 'UTC' : timezone.value
    })
  }

  function formatFocus(focus: string) {
    if (TRAINING_BLOCK_FOCUSES.some((option) => option.value === focus)) {
      return t.value(`dashboard_focus_option_${focus.toLowerCase()}`)
    }
    return focus
      .split('_')
      .map((w) => w.charAt(0) + w.slice(1).toLowerCase())
      .join(' ')
  }

  /** The sports the goal is about. A goal that names none gets cycling. */
  function activityTypesForGoal(goal: any) {
    const sports = [
      ...(goal.events ?? []).map(
        (event: any) => planSportOf(event.type) || sportForRaceType(event.subType) || event.type
      ),
      ...raceTypesOfGoal(goal).map(sportForRaceType),
      /\bpace\b/i.test(goal.metric ?? '') ? 'Run' : undefined
    ]
    const types = availableActivityTypes.value
      .map(({ value }) => value)
      .filter(
        (type) =>
          sports.includes(type) ||
          (['Ride', 'Run', 'Swim'].includes(type) && sports.includes('Triathlon'))
      )
    return types.length > 0 ? types : ['Ride']
  }

  function toggleActivityType(type: string) {
    hasChosenActivityTypes = true
    if (selectedActivityTypes.value.includes(type)) {
      // Prevent deselecting the last one
      if (selectedActivityTypes.value.length > 1) {
        selectedActivityTypes.value = selectedActivityTypes.value.filter((t) => t !== type)
      }
    } else {
      selectedActivityTypes.value.push(type)
    }
  }

  function toggleAnchor(id: string) {
    if (anchorWorkoutIds.value.includes(id)) {
      anchorWorkoutIds.value = anchorWorkoutIds.value.filter((i) => i !== id)
    } else {
      anchorWorkoutIds.value.push(id)
    }
  }

  function toggleSelectAll() {
    if (anchorWorkoutIds.value.length === independentWorkouts.value.length) {
      anchorWorkoutIds.value = []
    } else {
      anchorWorkoutIds.value = independentWorkouts.value.map((w) => w.id)
    }
  }

  function getEventsInBlock(block: any) {
    if (!selectedGoal.value?.events) return []

    const blockStart = new Date(block.startDate).getTime()
    const blockEnd = blockStart + block.durationWeeks * 7 * 24 * 60 * 60 * 1000

    return selectedGoal.value.events
      .filter((e: any) => {
        const eDate = new Date(e.date).getTime()
        return eDate >= blockStart && eDate < blockEnd
      })
      .sort((a: any, b: any) => new Date(a.date).getTime() - new Date(b.date).getTime())
  }

  function recommendStrategy() {
    // Simple logic for now, could be LLM powered later
    if (volumeHours.value > 10) {
      aiRecommendation.value = t.value('wizard_rec_high_volume')
      strategy.value = 'POLARIZED'
    } else if (isEventBased.value && endDate.value) {
      // Check time to event. A goal linked to an event has no date of its own, `endDate` has it.
      const from = startDate.value ? new Date(startDate.value) : getUserLocalDate()
      const weeks = (new Date(endDate.value).getTime() - from.getTime()) / (1000 * 60 * 60 * 24 * 7)
      if (weeks < 8) {
        aiRecommendation.value = t.value('wizard_rec_block')
        strategy.value = 'BLOCK'
      } else {
        aiRecommendation.value = t.value('wizard_rec_linear_event')
        strategy.value = 'LINEAR'
      }
    } else {
      aiRecommendation.value = t.value('wizard_rec_linear')
      strategy.value = 'LINEAR'
    }
  }

  let initialization = 0

  /** Drops the answer still to come: its plan would be for answers that have changed since. */
  function cancelInitialization() {
    initialization++
    initializing.value = false
  }

  watch(
    [
      volumeHours,
      strategy,
      recoveryRhythm,
      startingPhase,
      startDate,
      endDate,
      isEventBased,
      durationWeeks,
      selectedActivityTypes
    ],
    cancelInitialization,
    // Sync, so that it can't drop a request made right after the change
    { deep: true, flush: 'sync' }
  )

  function abandonDraft(planId: string) {
    void $fetch<any, string & {}>(`/api/plans/${planId}/abandon`, {
      method: 'POST',
      // The activation may have succeeded without its response arriving: the server decides.
      body: { draftOnly: true }
    }).catch((error: unknown) => {
      console.error('[PlanWizard] Failed to abandon draft plan:', error)
    })
  }

  async function initializePlan() {
    const request = ++initialization
    initializing.value = true

    if (!startDate.value) {
      toast.add({ title: t.value('wizard_select_start_date'), color: 'error' })
      initializing.value = false
      return
    }

    // Calculate end date if duration mode
    let finalEndDate = endDate.value
    if (!isEventBased.value) {
      const d = new Date(startDate.value)
      d.setUTCDate(d.getUTCDate() + durationWeeks.value * 7)
      finalEndDate = d.toISOString()
    } else if (finalEndDate) {
      // Event days are stored as UTC days, so the browser's time zone must not shift them.
      finalEndDate = finalEndDate.split('T')[0] + 'T00:00:00.000Z'
    }

    // Map volume hours to bucket for backend (temporary until backend supports direct hours)
    let volumeBucket = 'MID'
    if (volumeHours.value <= 5) volumeBucket = 'LOW'
    else if (volumeHours.value >= 10) volumeBucket = 'HIGH'

    try {
      const response: any = await $fetch<any, string & {}>('/api/plans/initialize', {
        method: 'POST',
        body: {
          goalId: selectedGoal.value.id,
          startDate: startDate.value,
          endDate: finalEndDate ? new Date(finalEndDate).toISOString() : undefined,
          durationWeeks: isEventBased.value ? undefined : durationWeeks.value,
          volumePreference: volumeBucket,
          volumeHours: volumeHours.value,
          strategy: strategy.value,
          preferredActivityTypes: selectedActivityTypes.value,
          customInstructions: customInstructions.value,
          recoveryRhythm: recoveryRhythm.value,
          startingPhase: startingPhase.value
        }
      })

      if (request !== initialization) {
        abandonDraft(response.plan.id)
        return
      }
      generatedPlan.value = response.plan
      step.value = 3
    } catch (error: any) {
      if (request !== initialization) return
      console.error('[PlanWizard] Failed to initialize plan:', error)

      if (
        handleQuotaError(
          error,
          t.value('wizard_plan_initialization'),
          t.value('wizard_initialization_upgrade'),
          'plan_structure'
        )
      ) {
        return
      }

      toast.add({
        title: t.value('wizard_generate_failed'),
        description: serverError(error) || t.value('wizard_unknown_error'),
        color: 'error'
      })
    } finally {
      if (request === initialization) initializing.value = false
    }
  }

  async function confirmPlan() {
    if (activating.value) return
    activating.value = true
    const isListed = !loadingWorkouts.value && !workoutsFailed.value
    const leftOutWorkoutIds = independentWorkouts.value
      .map((w) => w.id)
      .filter((id) => isListed && !anchorWorkoutIds.value.includes(id))
    try {
      // Activate the plan (archives others, triggers generation)
      const answer = await $fetch<any, string & {}>(
        `/api/plans/${generatedPlan.value.id}/activate`,
        {
          method: 'POST',
          body: {
            startDate: generatedPlan.value.startDate,
            // Without the list on screen the athlete has left nothing out.
            anchorWorkoutIds: isListed ? anchorWorkoutIds.value : undefined,
            // A session added since the list was shown is not among them, so it is kept.
            leftOutWorkoutIds: isListed ? leftOutWorkoutIds : undefined,
            customInstructions: customInstructions.value
          }
        }
      )

      shouldAbandonDraftOnUnmount.value = false
      emit('plan-created', generatedPlan.value, {
        blockJobs: answer?.blockJobs ?? [],
        anchorWorkoutIds: anchorWorkoutIds.value,
        ...(leftOutWorkoutIds.length > 0 && { leftOutWorkoutIds })
      })
      emit('close')
    } catch (error: any) {
      console.error('[PlanWizard] Failed to activate plan:', error)

      if (
        handleQuotaError(
          error,
          t.value('wizard_plan_activation'),
          t.value('wizard_activation_upgrade')
        )
      ) {
        return
      }

      toast.add({
        title: t.value('wizard_activation_failed'),
        description: serverError(error) || t.value('wizard_activation_failed_desc'),
        color: 'error'
      })
    } finally {
      activating.value = false
    }
  }

  onMounted(() => {
    fetchGoals()
  })

  onBeforeUnmount(() => {
    cancelInitialization()
    // An activation still under way is what the athlete asked for, so it keeps its draft.
    if (!shouldAbandonDraftOnUnmount.value || activating.value || !generatedPlan.value?.id) return

    abandonDraft(generatedPlan.value.id)
  })
</script>
