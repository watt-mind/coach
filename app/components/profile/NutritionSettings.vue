<template>
  <div class="space-y-6">
    <UCard :ui="profileSettingsCardUi">
      <div class="flex items-center justify-between">
        <div class="flex items-center gap-3">
          <div>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_header_enable') }}
            </h2>
            <p class="text-sm text-muted">
              {{ t('nutrition_desc_enable') }}
            </p>
          </div>
        </div>
        <USwitch
          v-model="localSettings.nutritionTrackingEnabled"
          :aria-label="t('nutrition_header_enable')"
          size="lg"
          @update:model-value="saveSettings"
        />
      </div>
    </UCard>

    <UAlert
      v-if="isProfileDataMissing"
      icon="i-ph-warning-bold"
      color="warning"
      variant="soft"
      :title="t('nutrition_alert_missing_data_title')"
      :description="t('nutrition_alert_missing_data_desc')"
      :actions="[
        {
          label: t('nutrition_alert_missing_data_action'),
          color: 'warning',
          variant: 'solid',
          onClick: () => $emit('navigate', 'basic')
        }
      ]"
    />

    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center justify-between">
          <div>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_header_metabolic') }}
            </h2>
            <p class="mt-1 text-sm text-muted">
              {{ t('nutrition_desc_metabolic') }}
            </p>
          </div>
        </div>
      </template>

      <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
        <UFormField
          :label="t('nutrition_form_weight')"
          name="weight"
          :help="t('nutrition_help_weight')"
        >
          <UInput :model-value="displayWeight" type="number" disabled class="w-full">
            <template #trailing>
              <span class="text-muted text-xs">{{
                props.profile?.weightUnits === 'Pounds' ? 'lbs' : 'kg'
              }}</span>
            </template>
          </UInput>
        </UFormField>

        <UFormField :label="t('nutrition_form_bmr')" name="bmr" :help="t('nutrition_help_bmr')">
          <div class="flex flex-wrap gap-2">
            <UInput
              v-model.number="localSettings.bmr"
              type="number"
              :min="500"
              :max="5000"
              placeholder="1600"
              class="min-w-36 flex-1"
            >
              <template #trailing>
                <span class="text-muted text-xs">{{ t('nutrition_unit_kcal_day') }}</span>
              </template>
            </UInput>
            <UButton
              icon="i-ph-calculator-bold"
              color="neutral"
              variant="outline"
              @click="
                () => {
                  void calculateBMR()
                }
              "
            >
              {{ t('nutrition_button_set_bmr') }}
            </UButton>
          </div>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_activity_level')"
          name="activityLevel"
          :help="t('nutrition_help_activity_level')"
        >
          <USelectMenu
            v-model="localSettings.activityLevel"
            :items="activityLevels"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField
          :label="t('nutrition_form_calories_mode')"
          name="baseCaloriesMode"
          :help="t('nutrition_help_calories_mode')"
        >
          <USelectMenu
            v-model="localSettings.baseCaloriesMode"
            :items="baseCaloriesModes"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          />
        </UFormField>

        <UFormField
          v-if="localSettings.baseCaloriesMode === 'MANUAL_NON_EXERCISE'"
          :label="t('nutrition_form_manual_calories')"
          name="nonExerciseBaseCalories"
          :help="t('nutrition_help_manual_calories')"
        >
          <UInput
            v-model.number="localSettings.nonExerciseBaseCalories"
            type="number"
            :min="800"
            :max="6000"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_kcal_day') }}</span>
            </template>
          </UInput>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_tdee')"
          name="tdee"
          :help="
            localSettings.baseCaloriesMode === 'MANUAL_NON_EXERCISE'
              ? t('nutrition_help_tdee_manual')
              : t('nutrition_help_tdee_auto')
          "
        >
          <UInput
            :model-value="tdee"
            type="number"
            disabled
            class="w-full"
            :ui="{ base: 'bg-muted' }"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_kcal_day') }}</span>
            </template>
          </UInput>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_metabolic_floor')"
          name="metabolicFloor"
          :help="t('nutrition_help_metabolic_floor')"
        >
          <UInput
            v-model.number="metabolicFloorPercent"
            type="number"
            :step="5"
            :min="10"
            :max="95"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">%</span>
            </template>
          </UInput>
        </UFormField>

        <div class="sm:col-span-2 space-y-4">
          <UFormField
            :label="t('nutrition_form_goal_profile')"
            name="goalProfile"
            :help="t('nutrition_help_goal_profile')"
          >
            <USelectMenu
              v-model="localSettings.goalProfile"
              :items="goalProfiles"
              value-key="value"
              class="w-full"
              :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
            />
          </UFormField>

          <div v-if="localSettings.goalProfile !== 'MAINTAIN'">
            <div class="flex justify-between mb-2">
              <label class="text-sm font-medium text-default">
                {{
                  t('nutrition_label_aggressiveness', {
                    pct: `${localSettings.targetAdjustmentPercent > 0 ? '+' : ''}${localSettings.targetAdjustmentPercent}`
                  })
                }}
              </label>
              <span class="text-xs text-muted">
                {{
                  localSettings.goalProfile === 'LOSE'
                    ? t('nutrition_badge_deficit')
                    : t('nutrition_badge_surplus')
                }}
              </span>
            </div>
            <USlider
              v-model.number="localSettings.targetAdjustmentPercent"
              :aria-label="
                t('nutrition_label_aggressiveness', {
                  pct: `${localSettings.targetAdjustmentPercent > 0 ? '+' : ''}${localSettings.targetAdjustmentPercent}`
                })
              "
              :min="adjustmentRange.min"
              :max="adjustmentRange.max"
              :step="adjustmentRange.step"
              :color="localSettings.goalProfile === 'LOSE' ? 'warning' : 'success'"
            />
            <p class="text-xs text-muted mt-2">
              {{
                localSettings.goalProfile === 'LOSE'
                  ? t('nutrition_help_deficit_desc')
                  : t('nutrition_help_surplus_desc')
              }}
            </p>
          </div>
        </div>

        <UFormField
          :label="t('nutrition_form_target_calories')"
          name="targetCalories"
          :help="t('nutrition_help_target_calories')"
        >
          <UInput
            :model-value="targetCalories"
            type="number"
            disabled
            class="w-full"
            :ui="{ base: 'font-semibold text-primary' }"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_kcal_day') }}</span>
            </template>
          </UInput>
        </UFormField>
      </div>
    </UCard>

    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <div class="min-w-0 flex-1 basis-56">
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('nutrition_header_meal_schedule') }}
            </h2>
            <p class="mt-1 text-sm text-muted">
              {{ t('nutrition_desc_meal_schedule') }}
            </p>
          </div>
          <UButton
            icon="i-ph-plus-bold"
            size="xs"
            color="neutral"
            variant="outline"
            :label="t('nutrition_button_add_meal')"
            @click="
              () => {
                void addMeal()
              }
            "
          />
        </div>
      </template>

      <div class="space-y-4">
        <div
          v-for="(meal, index) in localSettings.mealPattern"
          :key="mealKey(meal)"
          class="flex items-center gap-4"
        >
          <UInput
            v-model="meal.name"
            :aria-label="`${Number(index) + 1}. ${t('nutrition_placeholder_meal_name')}`"
            :placeholder="t('nutrition_placeholder_meal_name')"
            class="flex-1"
          />
          <UInput
            v-model="meal.time"
            :aria-label="
              $t({ key: 'meal_time', ns: 'a11y', params: { name: meal.name || Number(index) + 1 } })
            "
            type="time"
            class="w-32"
          />
          <UButton
            :aria-label="$t({ key: 'a11y_delete', ns: 'common' })"
            icon="i-ph-trash-bold"
            color="error"
            variant="ghost"
            size="sm"
            @click="
              () => {
                void removeMeal(index)
              }
            "
          />
        </div>
        <p v-if="!localSettings.mealPattern?.length" role="alert" class="text-sm text-error">
          {{ t('nutrition_meal_required') }}
        </p>
      </div>
    </UCard>

    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('nutrition_header_constraints') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('nutrition_desc_constraints') }}
        </p>
        <p class="mt-1 text-xs text-muted">
          {{ t('nutrition_constraints_english_only') }}
        </p>
      </template>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <UFormField
          :label="t('nutrition_form_dietary_profile')"
          name="dietaryProfile"
          :help="t('nutrition_help_dietary_profile')"
        >
          <USelectMenu
            v-model="localSettings.dietaryProfile"
            :items="dietaryOptions"
            multiple
            value-key="value"
            :placeholder="t('nutrition_placeholder_select_patterns')"
            class="w-full"
            size="lg"
          >
            <template #leading>
              <UIcon name="i-ph-user-circle-bold" class="w-4 h-4 text-muted" />
            </template>
          </USelectMenu>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_food_allergies')"
          name="foodAllergies"
          :help="t('nutrition_help_food_allergies')"
        >
          <USelectMenu
            v-model="localSettings.foodAllergies"
            :items="allergyOptions"
            multiple
            value-key="value"
            :placeholder="t('nutrition_placeholder_select_allergies')"
            class="w-full"
            size="lg"
          >
            <template #leading>
              <UIcon name="i-ph-warning-circle-bold" class="w-4 h-4 text-error" />
            </template>
          </USelectMenu>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_food_intolerances')"
          name="foodIntolerances"
          :help="t('nutrition_help_food_intolerances')"
        >
          <USelectMenu
            v-model="localSettings.foodIntolerances"
            :items="intoleranceOptions"
            multiple
            value-key="value"
            :placeholder="t('nutrition_placeholder_select_intolerances')"
            class="w-full"
            size="lg"
          >
            <template #leading>
              <UIcon name="i-ph-prohibit-bold" class="w-4 h-4 text-muted" />
            </template>
          </USelectMenu>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_lifestyle_exclusions')"
          name="lifestyleExclusions"
          :help="t('nutrition_help_lifestyle_exclusions')"
        >
          <USelectMenu
            v-model="localSettings.lifestyleExclusions"
            :items="lifestyleOptions"
            multiple
            value-key="value"
            :placeholder="t('nutrition_placeholder_select_exclusions')"
            class="w-full"
            size="lg"
          >
            <template #leading>
              <UIcon name="i-ph-shield-warning-bold" class="w-4 h-4 text-muted" />
            </template>
          </USelectMenu>
        </UFormField>
      </div>
    </UCard>

    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center justify-between">
          <div>
            <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
              {{ t('nutrition_header_fuel_calibration') }}
              <UBadge size="xs" color="primary" variant="subtle">{{
                t('nutrition_badge_pro')
              }}</UBadge>
            </h2>
            <p class="mt-1 text-sm text-muted">
              {{ t('nutrition_desc_fuel_calibration') }}
            </p>
          </div>
        </div>
      </template>

      <div class="space-y-8">
        <div class="bg-muted p-4 rounded-lg">
          <div class="flex justify-between items-center mb-2">
            <label class="text-sm font-semibold text-primary">
              {{
                t('nutrition_label_fueling_sensitivity', {
                  pct: Math.round(localSettings.fuelingSensitivity * 100)
                })
              }}
            </label>
            <span class="text-xs text-primary font-medium">
              {{
                localSettings.fuelingSensitivity < 1
                  ? t('nutrition_badge_fat_adapted')
                  : localSettings.fuelingSensitivity > 1
                    ? t('nutrition_badge_sugar_burner')
                    : t('nutrition_badge_standard')
              }}
            </span>
          </div>
          <USlider
            v-model="localSettings.fuelingSensitivity"
            :aria-label="
              t('nutrition_label_fueling_sensitivity', {
                pct: Math.round(localSettings.fuelingSensitivity * 100)
              })
            "
            :min="0.8"
            :max="1.2"
            :step="0.05"
            color="primary"
          />
          <p class="text-xs text-muted mt-2">
            {{ t('nutrition_help_fueling_sensitivity') }}
          </p>
        </div>

        <div class="grid grid-cols-1 gap-6">
          <!-- State 1 -->
          <div>
            <div class="flex items-center gap-2 mb-4">
              <div
                class="w-8 h-8 rounded-full bg-success/10 flex items-center justify-center text-success font-semibold text-sm"
              >
                1
              </div>
              <div>
                <h3 class="text-sm font-semibold text-highlighted">
                  {{ t('nutrition_state1_title') }}
                </h3>
                <p class="text-xs text-muted">{{ t('nutrition_state1_desc') }}</p>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <UFormField :label="t('nutrition_form_trigger_if_lt')" name="fuelState1Trigger">
                <UInput
                  v-model.number="fuelState1TriggerPercent"
                  type="number"
                  :step="5"
                  :min="0"
                  :max="100"
                  class="w-full"
                >
                  <template #trailing>
                    <span class="text-muted text-xs">%</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField :label="t('nutrition_form_min_carbs_gkg')" name="fuelState1Min">
                <UInput
                  v-model.number="localSettings.fuelState1Min"
                  type="number"
                  :step="0.1"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('nutrition_form_max_carbs_gkg')" name="fuelState1Max">
                <UInput
                  v-model.number="localSettings.fuelState1Max"
                  type="number"
                  :step="0.1"
                  class="w-full"
                />
              </UFormField>
            </div>
          </div>

          <!-- State 2 -->
          <div>
            <div class="flex items-center gap-2 mb-4">
              <div
                class="w-8 h-8 rounded-full bg-elevated flex items-center justify-center text-default font-semibold text-sm"
              >
                2
              </div>
              <div>
                <h3 class="text-sm font-semibold text-highlighted">
                  {{ t('nutrition_state2_title') }}
                </h3>
                <p class="text-xs text-muted">{{ t('nutrition_state2_desc') }}</p>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <UFormField :label="t('nutrition_form_trigger_if_lt')" name="fuelState2Trigger">
                <UInput
                  v-model.number="fuelState2TriggerPercent"
                  type="number"
                  :step="5"
                  :min="0"
                  :max="100"
                  class="w-full"
                >
                  <template #trailing>
                    <span class="text-muted text-xs">%</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField :label="t('nutrition_form_min_carbs_gkg')" name="fuelState2Min">
                <UInput
                  v-model.number="localSettings.fuelState2Min"
                  type="number"
                  :step="0.1"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('nutrition_form_max_carbs_gkg')" name="fuelState2Max">
                <UInput
                  v-model.number="localSettings.fuelState2Max"
                  type="number"
                  :step="0.1"
                  class="w-full"
                />
              </UFormField>
            </div>
          </div>

          <!-- State 3 -->
          <div>
            <div class="flex items-center gap-2 mb-4">
              <div
                class="w-8 h-8 rounded-full bg-warning/10 flex items-center justify-center text-warning font-semibold text-sm"
              >
                3
              </div>
              <div>
                <h3 class="text-sm font-semibold text-highlighted">
                  {{ t('nutrition_state3_title') }}
                </h3>
                <p class="text-xs text-muted">{{ t('nutrition_state3_desc') }}</p>
              </div>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <UFormField
                :label="t('nutrition_form_trigger_if_gt')"
                name="fuelState2Trigger_repeat"
              >
                <UInput
                  :model-value="fuelState2TriggerPercent"
                  disabled
                  type="number"
                  class="w-full"
                >
                  <template #trailing>
                    <span class="text-muted text-xs">%</span>
                  </template>
                </UInput>
              </UFormField>
              <UFormField :label="t('nutrition_form_min_carbs_gkg')" name="fuelState3Min">
                <UInput
                  v-model.number="localSettings.fuelState3Min"
                  type="number"
                  :step="0.1"
                  class="w-full"
                />
              </UFormField>
              <UFormField :label="t('nutrition_form_max_carbs_gkg')" name="fuelState3Max">
                <UInput
                  v-model.number="localSettings.fuelState3Max"
                  type="number"
                  :step="0.1"
                  class="w-full"
                />
              </UFormField>
            </div>
          </div>
        </div>
      </div>
    </UCard>

    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <div class="flex items-center justify-between">
          <div>
            <h2 class="text-base font-semibold text-highlighted flex items-center gap-2">
              {{ t('nutrition_header_adaptive_engine') }}
              <UBadge size="xs" color="primary" variant="subtle">{{
                t('nutrition_badge_pro')
              }}</UBadge>
            </h2>
            <p class="mt-1 text-sm text-muted">
              {{ t('nutrition_desc_adaptive_engine') }}
            </p>
          </div>
        </div>
      </template>

      <div class="mb-8">
        <UFormField
          :label="t('nutrition_form_training_phase')"
          name="trainingPhase"
          :help="t('nutrition_help_training_phase')"
        >
          <USelectMenu
            v-model="selectedPhase"
            :items="trainingPhases"
            value-key="value"
            class="w-full"
            :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
          >
            <template #leading>
              <UIcon
                :name="
                  selectedPhase === 'RACE'
                    ? 'i-ph-trophy-bold'
                    : selectedPhase === 'BUILD'
                      ? 'i-ph-trend-up-bold'
                      : 'i-ph-calendar-blank-bold'
                "
                class="w-4 h-4 text-primary"
              />
            </template>
          </USelectMenu>
        </UFormField>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <UFormField
          :label="t('nutrition_form_carb_limit')"
          name="currentCarbMax"
          :help="t('nutrition_help_carb_limit')"
        >
          <UInput
            v-model.number="localSettings.currentCarbMax"
            type="number"
            :min="0"
            :max="150"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_grams_per_hour') }}</span>
            </template>
          </UInput>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_carb_goal')"
          name="ultimateCarbGoal"
          :help="t('nutrition_help_carb_goal')"
        >
          <UInput
            v-model.number="localSettings.ultimateCarbGoal"
            type="number"
            :min="0"
            :max="150"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_grams_per_hour') }}</span>
            </template>
          </UInput>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_carb_slope')"
          name="carbScalingFactor"
          :help="t('nutrition_help_carb_slope')"
        >
          <UInput
            v-model.number="localSettings.carbScalingFactor"
            type="number"
            :step="0.05"
            :min="0.5"
            :max="2.0"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_multiplier') }}</span>
            </template>
          </UInput>
        </UFormField>

        <div class="md:col-span-1 space-y-4">
          <UFormField
            :label="t('nutrition_form_supplements')"
            name="enabledSupplements"
            :help="t('nutrition_help_supplements')"
          >
            <USelectMenu
              v-model="localSettings.enabledSupplements"
              :items="supplementOptions"
              multiple
              value-key="value"
              :placeholder="t('nutrition_placeholder_select_supplements')"
              class="w-full"
              size="lg"
            >
              <template #leading>
                <UIcon name="i-ph-flask-bold" class="w-4 h-4 text-muted" />
              </template>
            </USelectMenu>
          </UFormField>
        </div>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6 pt-6 border-t border-default">
        <UFormField
          :label="t('nutrition_form_protein')"
          name="baseProteinPerKg"
          :help="t('nutrition_help_protein')"
        >
          <UInput
            v-model.number="localSettings.baseProteinPerKg"
            type="number"
            :step="0.1"
            :min="1.0"
            :max="3.0"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_grams_per_kg') }}</span>
            </template>
          </UInput>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_fat')"
          name="baseFatPerKg"
          :help="t('nutrition_help_fat')"
        >
          <UInput
            v-model.number="localSettings.baseFatPerKg"
            type="number"
            :step="0.1"
            :min="0.5"
            :max="2.0"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_grams_per_kg') }}</span>
            </template>
          </UInput>
        </UFormField>
      </div>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6 mt-6">
        <UFormField
          :label="t('nutrition_form_pre_window')"
          name="preWorkoutWindow"
          :help="t('nutrition_help_pre_window')"
        >
          <UInput
            v-model.number="localSettings.preWorkoutWindow"
            type="number"
            :step="15"
            :min="30"
            :max="180"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_minutes') }}</span>
            </template>
          </UInput>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_post_window')"
          name="postWorkoutWindow"
          :help="t('nutrition_help_post_window')"
        >
          <UInput
            v-model.number="localSettings.postWorkoutWindow"
            type="number"
            :step="15"
            :min="30"
            :max="240"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_minutes') }}</span>
            </template>
          </UInput>
        </UFormField>
      </div>
    </UCard>

    <UCard :ui="profileSettingsCardUi">
      <template #header>
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('nutrition_header_hydration') }}
        </h2>
        <p class="mt-1 text-sm text-muted">
          {{ t('nutrition_desc_hydration') }}
        </p>
      </template>

      <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
        <UFormField
          :label="t('nutrition_form_sweat_rate')"
          name="sweatRate"
          :help="t('nutrition_help_sweat_rate')"
        >
          <UInput
            v-model.number="localSettings.sweatRate"
            type="number"
            :step="0.1"
            :min="0.1"
            :max="5.0"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_liters_per_hour') }}</span>
            </template>
          </UInput>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_quick_add_volumes')"
          name="quickAddVolumes"
          :help="t('nutrition_help_quick_add_volumes')"
        >
          <div class="grid grid-cols-3 gap-3">
            <UInput
              v-for="(volume, index) in localSettings.quickAddVolumes"
              :key="`quick-add-${index}`"
              v-model.number="localSettings.quickAddVolumes[index]"
              type="number"
              :min="50"
              :max="2000"
              class="w-full"
            >
              <template #trailing>
                <span class="text-muted text-xs">ml</span>
              </template>
            </UInput>
          </div>
        </UFormField>

        <UFormField
          :label="t('nutrition_form_sodium')"
          name="sodiumTarget"
          :help="t('nutrition_help_sodium')"
        >
          <UInput
            v-model.number="localSettings.sodiumTarget"
            type="number"
            :step="50"
            :min="0"
            :max="2000"
            class="w-full"
          >
            <template #trailing>
              <span class="text-muted text-xs">{{ t('nutrition_unit_mg_per_liter') }}</span>
            </template>
          </UInput>
        </UFormField>
      </div>
    </UCard>

    <UAlert
      v-if="recalculationFailed"
      icon="i-ph-warning-bold"
      color="warning"
      variant="soft"
      data-testid="recalculation-failed"
      :title="t('nutrition_recalc_failed')"
      :actions="[
        {
          label: tCommon('retry'),
          color: 'neutral',
          variant: 'outline',
          loading: retrying,
          onClick: retryRecalculation
        }
      ]"
    />

    <div class="flex justify-end pt-4">
      <UButton
        :loading="loading"
        :label="t('nutrition_button_save')"
        color="primary"
        @click="
          () => {
            void saveSettings()
          }
        "
      />
    </div>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'
  import { ftInToCm, cmToFtIn, LBS_TO_KG } from '~/utils/metrics'
  import { ageOn } from '~~/shared/age'

  const { errorText } = useServerMessage()
  const { getUserLocalDate } = useFormat()
  const { t: tCommon } = useTranslate('common')

  const { t } = useTranslate('profile')

  const props = defineProps<{
    settings?: any
    profile?: any
  }>()

  const emit = defineEmits(['update:settings', 'navigate', 'saved'])
  const tr = (key: string, fallback: string, params?: Record<string, any>) =>
    typeof t.value === 'function' ? t.value(key, params) : fallback

  const localSettings = ref({
    nutritionTrackingEnabled: props.profile?.nutritionTrackingEnabled ?? true,
    bmr: 1600,
    activityLevel: 'MODERATELY_ACTIVE',
    baseCaloriesMode: 'AUTO',
    nonExerciseBaseCalories: null as number | null,
    currentCarbMax: 60,
    ultimateCarbGoal: 90,
    sweatRate: 0.8,
    sodiumTarget: 750,
    quickAddVolumes: [250, 500, 750],
    carbScalingFactor: 1.0,
    fuelingSensitivity: 1.0,
    fuelState1Trigger: 0.6,
    fuelState1Min: 3.0,
    fuelState1Max: 4.5,
    fuelState2Trigger: 0.85,
    fuelState2Min: 5.0,
    fuelState2Max: 7.5,
    fuelState3Min: 8.0,
    fuelState3Max: 12.0,
    metabolicFloor: 0.6,
    enabledSupplements: [],
    baseProteinPerKg: 1.6,
    baseFatPerKg: 1.0,
    preWorkoutWindow: 120,
    postWorkoutWindow: 60,
    goalProfile: 'MAINTAIN',
    targetAdjustmentPercent: 0.0,
    mealPattern: [
      { name: tr('nutrition_meal_breakfast', 'Breakfast'), time: '07:00' },
      { name: tr('nutrition_meal_lunch', 'Lunch'), time: '12:00' },
      { name: tr('nutrition_meal_dinner', 'Dinner'), time: '18:00' },
      { name: tr('nutrition_meal_snack', 'Snack'), time: '15:00' }
    ],
    dietaryProfile: [],
    foodAllergies: [],
    foodIntolerances: [],
    lifestyleExclusions: [],
    // A copy, because the lists in it are edited in place
    ...JSON.parse(JSON.stringify(props.settings ?? {}))
  })

  const loading = ref(false)
  const toast = useToast()

  /** Shares of the glycogen tank are stored as 0 to 1 and edited in percent. */
  function inPercent(key: 'metabolicFloor' | 'fuelState1Trigger' | 'fuelState2Trigger') {
    return computed({
      get: () => Math.round(localSettings.value[key] * 100),
      set: (value: number | string) => {
        if (typeof value === 'number') localSettings.value[key] = value / 100
      }
    })
  }
  const metabolicFloorPercent = inPercent('metabolicFloor')
  const fuelState1TriggerPercent = inPercent('fuelState1Trigger')
  const fuelState2TriggerPercent = inPercent('fuelState2Trigger')

  const activityLevels = computed(() => [
    { label: tr('nutrition_activity_sedentary', 'Sedentary'), value: 'SEDENTARY' },
    { label: tr('nutrition_activity_lightly_active', 'Lightly Active'), value: 'LIGHTLY_ACTIVE' },
    { label: tr('nutrition_activity_active', 'Active'), value: 'ACTIVE' },
    {
      label: tr('nutrition_activity_moderately_active', 'Moderately Active'),
      value: 'MODERATELY_ACTIVE'
    },
    { label: tr('nutrition_activity_very_active', 'Very Active'), value: 'VERY_ACTIVE' },
    { label: tr('nutrition_activity_extra_active', 'Extra Active'), value: 'EXTRA_ACTIVE' }
  ])

  const baseCaloriesModes = computed(() => [
    { label: tr('nutrition_mode_auto', 'Auto (BMR × Activity)'), value: 'AUTO' },
    {
      label: tr('nutrition_mode_manual', 'Manual (No Exercise Baseline)'),
      value: 'MANUAL_NON_EXERCISE'
    }
  ])

  const goalProfiles = computed(() => [
    { label: tr('nutrition_goal_lose', 'Lose Weight (-300 to -500 kcal)'), value: 'LOSE' },
    { label: tr('nutrition_goal_maintain', 'Maintain (Energy Balance)'), value: 'MAINTAIN' },
    { label: tr('nutrition_goal_gain', 'Gain Muscle (+200 to +500 kcal)'), value: 'GAIN' }
  ])

  const dietaryOptions = computed(() => [
    { label: tr('nutrition_diet_vegan', 'Vegan'), value: 'VEGAN' },
    { label: tr('nutrition_diet_vegetarian', 'Vegetarian'), value: 'VEGETARIAN' },
    { label: tr('nutrition_diet_gluten_free', 'Gluten-Free'), value: 'GLUTEN_FREE' },
    { label: tr('nutrition_diet_dairy_free', 'Dairy-Free'), value: 'DAIRY_FREE' },
    { label: tr('nutrition_diet_low_fodmap', 'Low-FODMAP'), value: 'LOW_FODMAP' },
    { label: tr('nutrition_diet_keto', 'Keto'), value: 'KETO' },
    { label: tr('nutrition_diet_paleo', 'Paleo'), value: 'PALEO' },
    { label: tr('nutrition_diet_mediterranean', 'Mediterranean'), value: 'MEDITERRANEAN' },
    { label: tr('nutrition_diet_halal', 'Halal'), value: 'HALAL' },
    { label: tr('nutrition_diet_kosher', 'Kosher'), value: 'KOSHER' }
  ])

  const lifestyleOptions = computed(() => [
    { label: tr('nutrition_lifestyle_no_alcohol', 'No Alcohol'), value: 'NO_ALCOHOL' },
    { label: tr('nutrition_lifestyle_no_caffeine', 'No Caffeine'), value: 'NO_CAFFEINE' },
    {
      label: tr('nutrition_lifestyle_no_refined_sugar', 'No Refined Sugar'),
      value: 'NO_REFINED_SUGAR'
    },
    { label: tr('nutrition_lifestyle_no_seed_oils', 'No Seed Oils'), value: 'NO_SEED_OILS' },
    {
      label: tr('nutrition_lifestyle_no_processed_foods', 'No Processed Foods'),
      value: 'NO_PROCESSED_FOODS'
    },
    {
      label: tr('nutrition_lifestyle_no_sweeteners', 'No Artificial Sweeteners'),
      value: 'NO_SWEETENERS'
    },
    { label: tr('nutrition_lifestyle_no_soda', 'No Carbonated Drinks'), value: 'NO_SODA' },
    { label: tr('nutrition_lifestyle_no_pork', 'No Pork'), value: 'NO_PORK' },
    { label: tr('nutrition_lifestyle_no_red_meat', 'No Red Meat'), value: 'NO_RED_MEAT' }
  ])

  const allergyOptions = computed(() => [
    { label: tr('nutrition_allergy_peanuts', 'Peanuts'), value: 'PEANUTS' },
    {
      label: tr('nutrition_allergy_tree_nuts', 'Tree Nuts (Almonds, Walnuts, etc.)'),
      value: 'TREE_NUTS'
    },
    { label: tr('nutrition_allergy_milk', 'Milk / Dairy'), value: 'MILK' },
    { label: tr('nutrition_allergy_eggs', 'Eggs'), value: 'EGGS' },
    { label: tr('nutrition_allergy_wheat', 'Wheat'), value: 'WHEAT' },
    { label: tr('nutrition_allergy_soy', 'Soy'), value: 'SOY' },
    { label: tr('nutrition_allergy_fish', 'Fish'), value: 'FISH' },
    { label: tr('nutrition_allergy_shellfish', 'Shellfish'), value: 'SHELLFISH' },
    { label: tr('nutrition_allergy_sesame', 'Sesame'), value: 'SESAME' },
    { label: tr('nutrition_allergy_mustard', 'Mustard'), value: 'MUSTARD' },
    { label: tr('nutrition_allergy_celery', 'Celery'), value: 'CELERY' }
  ])

  const intoleranceOptions = computed(() => [
    { label: tr('nutrition_intolerance_lactose', 'Lactose'), value: 'LACTOSE' },
    { label: tr('nutrition_intolerance_fructose', 'Fructose'), value: 'FRUCTOSE' },
    { label: tr('nutrition_intolerance_histamine', 'Histamine'), value: 'HISTAMINE' },
    {
      label: tr('nutrition_intolerance_nightshades', 'Nightshades (Tomatoes, Peppers, etc.)'),
      value: 'NIGHTSHADES'
    },
    { label: tr('nutrition_intolerance_sulfites', 'Sulfites'), value: 'SULFITES' },
    { label: tr('nutrition_intolerance_yeast', 'Yeast'), value: 'YEAST' },
    { label: tr('nutrition_intolerance_legumes', 'Legumes / Beans'), value: 'LEGUMES' },
    {
      label: tr('nutrition_intolerance_sweeteners', 'Artificial Sweeteners'),
      value: 'SWEETENERS'
    }
  ])

  const supplementOptions = computed(() => [
    {
      label: tr('nutrition_supp_caffeine', 'Caffeine'),
      value: 'caffeine',
      description: tr(
        'nutrition_supp_caffeine_desc',
        'Pre-workout stimulant for focus and fatigue reduction'
      )
    },
    {
      label: tr('nutrition_supp_nitrates', 'Nitrates / Beetroot'),
      value: 'nitrates',
      description: tr('nutrition_supp_nitrates_desc', 'Improves blood flow and oxygen delivery')
    },
    {
      label: tr('nutrition_supp_beta_alanine', 'Beta-Alanine'),
      value: 'beta_alanine',
      description: tr(
        'nutrition_supp_beta_alanine_desc',
        'Buffers muscle acidity during high intensity'
      )
    },
    {
      label: tr('nutrition_supp_creatine', 'Creatine'),
      value: 'creatine',
      description: tr('nutrition_supp_creatine_desc', 'Increases power output and recovery')
    },
    {
      label: tr('nutrition_supp_bicarb', 'Sodium Bicarbonate'),
      value: 'sodium_bicarbonate',
      description: tr(
        'nutrition_supp_bicarb_desc',
        'Intracellular buffer for high-intensity efforts'
      )
    },
    {
      label: tr('nutrition_supp_glycerol', 'Glycerol'),
      value: 'glycerol',
      description: tr('nutrition_supp_glycerol_desc', 'Hyperhydration agent for hot conditions')
    },
    {
      label: tr('nutrition_supp_electrolytes', 'Electrolytes'),
      value: 'electrolytes',
      description: tr(
        'nutrition_supp_electrolytes_desc',
        'Crucial for fluid balance and nerve function'
      )
    },
    {
      label: tr('nutrition_supp_omega3', 'Omega-3'),
      value: 'omega_3',
      description: tr('nutrition_supp_omega3_desc', 'Supports heart and joint health')
    },
    {
      label: tr('nutrition_supp_vitamin_d', 'Vitamin D'),
      value: 'vitamin_d',
      description: tr(
        'nutrition_supp_vitamin_d_desc',
        'Essential for bone health and immune function'
      )
    },
    {
      label: tr('nutrition_supp_iron', 'Iron'),
      value: 'iron',
      description: tr('nutrition_supp_iron_desc', 'Oxygen transport (crucial for endurance)')
    },
    {
      label: tr('nutrition_supp_magnesium', 'Magnesium'),
      value: 'magnesium',
      description: tr('nutrition_supp_magnesium_desc', 'Nerve function and muscle relaxation')
    },
    {
      label: tr('nutrition_supp_tart_cherry', 'Tart Cherry'),
      value: 'tart_cherry',
      description: tr('nutrition_supp_tart_cherry_desc', 'Potent antioxidant for muscle recovery')
    },
    {
      label: tr('nutrition_supp_collagen', 'Collagen'),
      value: 'collagen',
      description: tr('nutrition_supp_collagen_desc', 'Supports tendon and ligament integrity')
    },
    {
      label: tr('nutrition_supp_probiotics', 'Probiotics'),
      value: 'probiotics',
      description: tr(
        'nutrition_supp_probiotics_desc',
        'Optimizes gut health and nutrient absorption'
      )
    },
    {
      label: tr('nutrition_supp_coq10', 'CoQ10'),
      value: 'coq10',
      description: tr('nutrition_supp_coq10_desc', 'Supports mitochondrial energy production')
    }
  ])

  const trainingPhases = computed(() => [
    { label: tr('nutrition_phase_base', 'Base Phase (Fat Adapted / Recovery)'), value: 'BASE' },
    { label: tr('nutrition_phase_build', 'Build Phase (High Performance)'), value: 'BUILD' },
    { label: tr('nutrition_phase_race', 'Taper / Race Week (High Carb Loading)'), value: 'RACE' },
    { label: tr('nutrition_phase_custom', 'Custom'), value: 'CUSTOM' }
  ])

  const phasePresets: Record<string, any> = {
    BASE: { baseProteinPerKg: 1.8, baseFatPerKg: 1.2, carbScalingFactor: 0.8 },
    BUILD: { baseProteinPerKg: 1.6, baseFatPerKg: 0.9, carbScalingFactor: 1.1 },
    RACE: { baseProteinPerKg: 1.4, baseFatPerKg: 0.6, carbScalingFactor: 1.4 }
  }

  const selectedPhase = ref('CUSTOM')

  watch(selectedPhase, (newPhase) => {
    if (newPhase && phasePresets[newPhase]) {
      const preset = phasePresets[newPhase]
      localSettings.value.baseProteinPerKg = preset.baseProteinPerKg
      localSettings.value.baseFatPerKg = preset.baseFatPerKg
      localSettings.value.carbScalingFactor = preset.carbScalingFactor
    }
  })

  // The same values as in server/utils/nutrition-domain/energy.ts.
  const palMultipliers: Record<string, number> = {
    SEDENTARY: 1.2,
    LIGHTLY_ACTIVE: 1.375,
    ACTIVE: 1.55,
    MODERATELY_ACTIVE: 1.725,
    VERY_ACTIVE: 1.9,
    EXTRA_ACTIVE: 2.1
  }

  /** In kilograms. A measured weight comes before the one typed in the profile. */
  const effectiveWeight = computed(() => props.profile?.effectiveWeight ?? props.profile?.weight)

  const isProfileDataMissing = computed(() => {
    const p = props.profile
    return !effectiveWeight.value || !p?.height || !p?.dob || !p?.sex
  })

  const displayWeight = computed(() => {
    const weightKg = effectiveWeight.value
    if (weightKg === undefined || weightKg === null) return undefined
    if (props.profile?.weightUnits === 'Pounds') {
      return Number((weightKg / LBS_TO_KG).toFixed(1))
    }
    return weightKg
  })

  const tdee = computed(() => {
    if (localSettings.value.baseCaloriesMode === 'MANUAL_NON_EXERCISE') {
      return Math.round(localSettings.value.nonExerciseBaseCalories || 0)
    }
    const pal = palMultipliers[localSettings.value.activityLevel] || 1.2
    return Math.round(localSettings.value.bmr * pal)
  })

  const targetCalories = computed(() => {
    const adjustment = localSettings.value.targetAdjustmentPercent || 0
    return Math.round(tdee.value * (1 + adjustment / 100))
  })

  const adjustmentRange = computed(() => {
    switch (localSettings.value.goalProfile) {
      case 'LOSE':
        return { min: -30, max: -5, step: 1 }
      case 'GAIN':
        return { min: 5, max: 20, step: 1 }
      default:
        return { min: 0, max: 0, step: 0 } // MAINTAIN
    }
  })

  function normalizeQuickAddVolumes(values: unknown) {
    const fallback = [250, 500, 750]
    if (!Array.isArray(values)) return fallback

    const normalized = values
      .map((value) => Math.round(Number(value)))
      .filter((value) => Number.isFinite(value) && value >= 50 && value <= 2000)
      .slice(0, 3)
      .sort((a, b) => a - b)

    while (normalized.length < 3) {
      normalized.push(fallback[normalized.length] ?? fallback[fallback.length - 1] ?? 250)
    }

    return normalized
  }

  // Reset adjustment when the athlete changes the profile. One from the server has its own.
  watch(
    () => localSettings.value.goalProfile,
    (newProfile) => {
      if (newProfile === goalProfileFromServer) {
        goalProfileFromServer = null
        return
      }
      if (newProfile === 'MAINTAIN') {
        localSettings.value.targetAdjustmentPercent = 0
      } else if (newProfile === 'LOSE') {
        localSettings.value.targetAdjustmentPercent = -15
      } else if (newProfile === 'GAIN') {
        localSettings.value.targetAdjustmentPercent = 10
      }
    }
  )

  watch(
    () => localSettings.value.baseCaloriesMode,
    (mode) => {
      if (mode === 'MANUAL_NON_EXERCISE' && !localSettings.value.nonExerciseBaseCalories) {
        const pal = palMultipliers[localSettings.value.activityLevel] || 1.2
        localSettings.value.nonExerciseBaseCalories = Math.round(localSettings.value.bmr * pal)
      }
    }
  )

  const mealKeys = new WeakMap<object, string>()
  let nextMealKey = 0

  function mealKey(meal: object) {
    const raw = toRaw(meal)
    let key = mealKeys.get(raw)
    if (!key) {
      key = `meal-${++nextMealKey}`
      mealKeys.set(raw, key)
    }
    return key
  }

  function addMeal() {
    if (!localSettings.value.mealPattern) {
      localSettings.value.mealPattern = []
    }
    localSettings.value.mealPattern.push({
      name: tr('nutrition_meal_new', 'New Meal'),
      time: '08:00'
    })
  }

  function removeMeal(index: number | string) {
    const idx = typeof index === 'string' ? parseInt(index, 10) : index
    if (Array.isArray(localSettings.value.mealPattern)) {
      localSettings.value.mealPattern.splice(idx, 1)
    }
  }

  function calculateBMR() {
    if (isProfileDataMissing.value) {
      toast.add({
        title: t.value('nutrition_toast_missing_data_title'),
        description: t.value('nutrition_toast_missing_data_desc'),
        color: 'warning'
      })
      return
    }

    const p = props.profile
    const weightKg = effectiveWeight.value

    // Height is already in cm in the profile (as per heightUnits="cm" default)
    const heightCm = p.height

    const age = ageOn(p.dob, getUserLocalDate())!

    // Mifflin-St Jeor
    let bmr = 10 * weightKg + 6.25 * heightCm - 5 * age
    if (p.sex?.toLowerCase() === 'male' || p.sex === 'M') {
      bmr += 5
    } else {
      bmr -= 161
    }

    localSettings.value.bmr = Math.round(bmr)

    toast.add({
      title: t.value('nutrition_toast_bmr_calc_title'),
      description: t.value('nutrition_toast_bmr_calc_desc', { bmr: localSettings.value.bmr }),
      color: 'success'
    })
  }

  // Per setting, the value last taken from or sent to the server: the form differs from it
  // where the athlete has changed something since.
  const serverValues: Record<string, string> = {}
  let goalProfileFromServer: string | null = null
  // Sent in a save whose answer never came: the server may hold either value
  const unconfirmed = new Set<string>()

  function applyServerSettings(values: Record<string, any>) {
    const local = localSettings.value as Record<string, any>
    for (const key of Object.keys(values)) {
      const incoming = JSON.stringify(values[key])
      const current = JSON.stringify(local[key])
      if (incoming !== current) {
        if (key in serverValues && current !== serverValues[key]) continue
        // Set back to the last known value, while the server may hold the one that was sent
        if (unconfirmed.has(key)) continue
        local[key] = JSON.parse(incoming)
        if (key === 'goalProfile') goalProfileFromServer = local[key]
      }
      if (key === 'quickAddVolumes') local[key] = normalizeQuickAddVolumes(local[key])
      // A value the list does not know counts as `ACTIVE` on the server.
      if (key === 'activityLevel' && !(local[key] in palMultipliers)) local[key] = 'ACTIVE'
      serverValues[key] = JSON.stringify(local[key])
    }
  }

  watch(
    () => props.profile?.nutritionTrackingEnabled,
    (nutritionTrackingEnabled) => {
      if (nutritionTrackingEnabled !== undefined) applyServerSettings({ nutritionTrackingEnabled })
    },
    { immediate: true }
  )

  watch(
    () => props.settings,
    (newVal) => {
      if (newVal) applyServerSettings(newVal)
      localSettings.value.quickAddVolumes = normalizeQuickAddVolumes(
        localSettings.value.quickAddVolumes
      )
    },
    { deep: true, immediate: true }
  )

  // What the form calls the settings, to name the one the server refused
  const fieldLabels: Record<string, string> = {
    bmr: 'nutrition_form_bmr',
    activityLevel: 'nutrition_form_activity_level',
    baseCaloriesMode: 'nutrition_form_calories_mode',
    nonExerciseBaseCalories: 'nutrition_form_manual_calories',
    metabolicFloor: 'nutrition_form_metabolic_floor',
    goalProfile: 'nutrition_form_goal_profile',
    fuelState1Trigger: 'nutrition_form_trigger_if_lt',
    fuelState1Min: 'nutrition_form_min_carbs_gkg',
    fuelState1Max: 'nutrition_form_max_carbs_gkg',
    fuelState2Trigger: 'nutrition_form_trigger_if_lt',
    fuelState2Min: 'nutrition_form_min_carbs_gkg',
    fuelState2Max: 'nutrition_form_max_carbs_gkg',
    fuelState3Min: 'nutrition_form_min_carbs_gkg',
    fuelState3Max: 'nutrition_form_max_carbs_gkg',
    currentCarbMax: 'nutrition_form_carb_limit',
    ultimateCarbGoal: 'nutrition_form_carb_goal',
    carbScalingFactor: 'nutrition_form_carb_slope',
    baseProteinPerKg: 'nutrition_form_protein',
    baseFatPerKg: 'nutrition_form_fat',
    preWorkoutWindow: 'nutrition_form_pre_window',
    postWorkoutWindow: 'nutrition_form_post_window',
    sweatRate: 'nutrition_form_sweat_rate',
    quickAddVolumes: 'nutrition_form_quick_add_volumes',
    sodiumTarget: 'nutrition_form_sodium'
  }

  /** Set while the settings are saved but the plans could not be recalculated. */
  const recalculationFailed = ref(false)
  const retrying = ref(false)

  async function retryRecalculation() {
    retrying.value = true
    try {
      const response = (await ($fetch as any)('/api/profile/nutrition', {
        method: 'POST',
        // Sends no settings: another tab may have saved newer ones since.
        body: { recalculateOnly: true }
      })) as { settings?: Record<string, any> | null; recalculationFailed?: boolean }

      if (response?.settings) {
        applyServerSettings(response.settings)
        emit('update:settings', response.settings)
      }

      if (response?.recalculationFailed) {
        toast.add({ title: t.value('nutrition_recalc_failed'), color: 'warning' })
        return
      }
      recalculationFailed.value = false
      toast.add({ title: t.value('nutrition_recalc_done'), color: 'success' })
    } catch (err: any) {
      toast.add({
        title: t.value('nutrition_recalc_failed'),
        description: errorText(err) || tCommon.value('please_try_again'),
        color: 'error'
      })
    } finally {
      retrying.value = false
    }
  }

  async function saveSettings() {
    // Sizes out of range would be replaced by the usual ones without a word
    const volumes = localSettings.value.quickAddVolumes
    if (volumes.some((volume: number) => !(Number(volume) >= 50 && Number(volume) <= 2000))) {
      toast.add({
        title: t.value('nutrition_toast_save_failed_title'),
        description: t.value('nutrition_toast_quick_add_range'),
        color: 'error'
      })
      return
    }

    // A list that is stored empty must not keep the athlete from changing anything else
    const { mealPattern } = localSettings.value
    const mealsChanged = JSON.stringify(mealPattern) !== serverValues.mealPattern
    if (!mealPattern?.length && mealsChanged) {
      toast.add({
        title: t.value('nutrition_toast_save_failed_title'),
        description: t.value('nutrition_meal_required'),
        color: 'error'
      })
      return
    }

    loading.value = true
    let changed = new Set<string>()
    try {
      const sent = JSON.parse(JSON.stringify(localSettings.value))
      const values: Record<string, any> = {
        ...sent,
        quickAddVolumes: normalizeQuickAddVolumes(sent.quickAddVolumes),
        mealPattern: sent.mealPattern?.length ? sent.mealPattern : undefined
      }
      // Only what was changed here: another device may have saved the rest since
      changed = new Set(
        Object.keys(sent).filter(
          (key) => unconfirmed.has(key) || JSON.stringify(sent[key]) !== serverValues[key]
        )
      )
      // The adjustment belongs to its goal
      if (changed.has('goalProfile') || changed.has('targetAdjustmentPercent')) {
        changed.add('goalProfile').add('targetAdjustmentPercent')
      }
      const payload = Object.fromEntries([...changed].map((key) => [key, values[key]]))
      const response = (await ($fetch as any)('/api/profile/nutrition', {
        method: 'POST',
        body: payload
      })) as { settings?: Record<string, any>; recalculationFailed?: boolean }

      for (const key in sent) serverValues[key] = JSON.stringify(sent[key])
      unconfirmed.clear()
      applyServerSettings(response?.settings ?? { quickAddVolumes: values.quickAddVolumes })

      recalculationFailed.value = Boolean(response?.recalculationFailed)

      toast.add({
        title: t.value('nutrition_toast_saved_title'),
        description: t.value(
          recalculationFailed.value ? 'nutrition_recalc_failed' : 'nutrition_toast_saved_desc'
        ),
        color: recalculationFailed.value ? 'warning' : 'success'
      })

      emit('update:settings', response?.settings || sent)
      emit('saved', sent.nutritionTrackingEnabled)
    } catch (err: any) {
      // A refusal stored nothing; anything else may have
      if (!(err?.statusCode >= 400 && err.statusCode < 500)) {
        for (const key of changed) unconfirmed.add(key)
      }
      const label = fieldLabels[err?.data?.data?.[0]?.path?.[0]]
      const reason = errorText(err) || tCommon.value('please_try_again')
      toast.add({
        title: t.value('nutrition_toast_save_failed_title'),
        description: label ? `${t.value(label)}: ${reason}` : reason,
        color: 'error'
      })
    } finally {
      loading.value = false
    }
  }
</script>
