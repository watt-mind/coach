<template>
  <div class="space-y-6 animate-fade-in">
    <UCard :ui="{ ...profileSettingsCardUi, header: 'pb-4 sm:pb-4', body: 'p-0 sm:p-0' }">
      <template #header>
        <div class="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 class="text-base font-semibold text-highlighted">
              {{ t('sports_header') }}
            </h2>
            <p class="mt-1 text-sm text-muted">
              {{ t('sports_description') }}
            </p>
          </div>
          <div class="flex flex-wrap gap-2 lg:shrink-0">
            <UButton
              icon="i-ph-arrows-clockwise-bold"
              size="sm"
              variant="outline"
              color="neutral"
              :loading="autodetecting"
              :label="t('sports_autodetect')"
              class="flex-auto sm:flex-none justify-center"
              @click="
                () => {
                  void autodetectProfile()
                }
              "
            />
            <UButton
              icon="i-ph-plus-bold"
              size="sm"
              variant="outline"
              color="neutral"
              :label="t('sports_add_sport')"
              class="flex-auto sm:flex-none justify-center"
              @click="
                () => {
                  void openAddModal()
                }
              "
            />
          </div>
        </div>
      </template>

      <!-- Empty State -->
      <div
        v-if="!settings || settings.length === 0"
        class="text-center py-12 bg-muted rounded-b-lg border-t border-default"
      >
        <div
          class="inline-flex items-center justify-center w-16 h-16 rounded-full bg-elevated mb-4"
        >
          <UIcon name="i-ph-medal-bold" class="w-8 h-8 text-dimmed" />
        </div>
        <h2 class="text-base font-semibold text-highlighted">
          {{ t('sports_empty_title') }}
        </h2>
        <p class="text-muted mt-2 max-w-sm mx-auto mb-6">
          {{ t('sports_empty_desc') }}
        </p>
        <UButton
          icon="i-ph-plus-bold"
          size="md"
          color="primary"
          @click="
            () => {
              void openAddModal()
            }
          "
        >
          {{ t('sports_empty_button') }}
        </UButton>
      </div>

      <!-- Sport List -->
      <div v-else>
        <UAccordion
          v-model="openItems"
          :items="accordionItems"
          multiple
          :ui="{ trigger: 'px-4 sm:px-6' }"
        >
          <template #sport-item="{ item, index }">
            <div class="p-4 space-y-8">
              <UAlert
                v-if="editingIndex !== index && isImplausibleThresholdPace(item.content)"
                color="warning"
                variant="subtle"
                icon="i-ph-warning-bold"
                :title="t('sports_pace_warning_title')"
                :description="t('sports_pace_warning_desc')"
                :actions="[
                  {
                    label: t('sports_pace_warning_button'),
                    color: 'warning',
                    variant: 'solid',
                    onClick: () => editThresholdPace(index, item.content)
                  }
                ]"
              />

              <!-- Header Actions -->
              <div
                class="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6"
              >
                <div v-if="editingIndex === index" class="w-full sm:flex-1">
                  <UFormField :label="t('sports_form_profile_name')" name="name">
                    <UInput
                      v-model="editForm.name"
                      :placeholder="t('sports_form_profile_name_placeholder')"
                      size="xs"
                      class="w-full"
                      :disabled="item.content.isDefault"
                    />
                  </UFormField>
                </div>
                <div v-else class="flex-1">
                  <h3
                    v-if="item.content.name"
                    class="text-sm font-semibold text-highlighted flex items-center gap-2"
                  >
                    {{ profileLabel(item.content) }}
                    <UBadge
                      v-if="item.content.isDefault"
                      color="primary"
                      variant="subtle"
                      size="xs"
                      >{{ t('sports_badge_default') }}</UBadge
                    >
                  </h3>
                </div>
                <div class="flex flex-wrap justify-end gap-2 self-end sm:shrink-0 sm:self-auto">
                  <template v-if="editingIndex !== index">
                    <UButton
                      v-if="!item.content.isDefault"
                      icon="i-ph-trash-bold"
                      size="xs"
                      variant="ghost"
                      color="error"
                      @click="
                        () => {
                          void deleteSport(index)
                        }
                      "
                    >
                      {{ t('sports_button_delete') }}
                    </UButton>

                    <UDropdownMenu
                      v-if="settings.length > 1"
                      :items="getCopyOptions(index)"
                      :content="{ align: 'end' }"
                    >
                      <UButton icon="i-ph-copy-bold" size="xs" variant="ghost" color="neutral">
                        {{ t('sports_button_copy') }}
                      </UButton>
                    </UDropdownMenu>

                    <UButton
                      v-if="item.content.id"
                      icon="i-ph-pulse-bold"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      :loading="detectingSportId === item.content.id"
                      @click="
                        () => {
                          void detectFromWorkouts(item.content)
                        }
                      "
                    >
                      {{ t('sports_detect_button') }}
                    </UButton>

                    <UButton
                      icon="i-ph-pencil-simple-bold"
                      size="xs"
                      variant="ghost"
                      color="primary"
                      @click="
                        () => {
                          void startEdit(index, item.content)
                        }
                      "
                    >
                      {{ t('sports_button_edit') }}
                    </UButton>
                  </template>
                  <div v-else class="flex gap-2">
                    <UButton
                      icon="i-ph-x-bold"
                      size="xs"
                      variant="ghost"
                      color="neutral"
                      @click="
                        () => {
                          void cancelEdit()
                        }
                      "
                    >
                      {{ t('sports_cancel') }}
                    </UButton>
                    <UButton
                      icon="i-ph-check-bold"
                      size="xs"
                      variant="solid"
                      color="primary"
                      @click="
                        () => {
                          void saveEdit(index)
                        }
                      "
                    >
                      {{ t('sports_button_save') }}
                    </UButton>
                  </div>
                </div>
              </div>

              <!-- Activity Types (Edit mode only) -->
              <section v-if="editingIndex === index && !item.content.isDefault" class="space-y-4">
                <UFormField :label="t('sports_form_assign_types')" name="types" required>
                  <USelectMenu
                    v-model="editForm.types"
                    :items="sportOptions"
                    value-key="value"
                    multiple
                    :placeholder="t('sports_form_assign_types_placeholder')"
                    class="w-full"
                    :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
                  />
                </UFormField>
              </section>

              <!-- General Settings -->
              <section class="space-y-4">
                <h3 class="text-sm font-semibold text-highlighted border-b pb-2">
                  {{ t('sports_section_general') }}
                </h3>
                <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <!-- Warmup -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_warmup')"
                        :help="t('sports_form_warmup_help')"
                        :error="editErrors.warmupTime"
                      >
                        <UInput
                          v-model.number="editForm.warmupTime"
                          type="number"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_warmup') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.warmupTime || '-' }}
                        <span v-if="item.content.warmupTime" class="text-xs text-muted">min</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_warmup_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- Cooldown -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_cooldown')"
                        :help="t('sports_form_cooldown_help')"
                        :error="editErrors.cooldownTime"
                      >
                        <UInput
                          v-model.number="editForm.cooldownTime"
                          type="number"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_cooldown') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.cooldownTime || '-' }}
                        <span v-if="item.content.cooldownTime" class="text-xs text-muted">min</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_cooldown_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- Load Priority -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_load_priority')"
                        :help="t('sports_form_load_priority_help')"
                      >
                        <USelectMenu
                          v-model="editForm.loadPreference"
                          :items="loadPreferenceItems"
                          value-key="value"
                          size="xs"
                          class="w-full"
                          @update:model-value="syncTargetingPolicy(editForm, 'loadPreference')"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_load_priority') }}
                      </div>
                      <div class="text-sm font-medium h-7 flex items-center">
                        {{ formatLoadPreference(item.content.loadPreference) }}
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_load_priority_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- Target Policy -->
                  <div class="md:col-span-3">
                    <template v-if="editingIndex === index">
                      <div class="space-y-3">
                        <UFormField
                          :label="t('sports_targeting_policy')"
                          :help="t('sports_targeting_policy_help')"
                        >
                          <USelectMenu
                            v-model="editForm.targetPolicy.primaryMetric"
                            :items="targetMetricItems"
                            value-key="value"
                            size="xs"
                            class="w-full"
                            @update:model-value="syncTargetingPolicy(editForm, 'primaryMetric')"
                          />
                        </UFormField>
                        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <UFormField
                            :label="t('sports_default_target_style')"
                            :help="t('sports_default_target_style_help')"
                          >
                            <USelectMenu
                              v-model="editForm.targetPolicy.defaultTargetStyle"
                              :items="targetStyleItems"
                              value-key="value"
                              size="xs"
                              class="w-full"
                            />
                          </UFormField>
                          <UFormField
                            :label="t('sports_prefer_ranges')"
                            :help="t('sports_prefer_ranges_help')"
                          >
                            <div class="h-8 flex items-center">
                              <USwitch v-model="editForm.targetPolicy.preferRangesForSteady" />
                            </div>
                          </UFormField>
                          <UFormField
                            :label="t('sports_strict_primary')"
                            :help="t('sports_strict_primary_help')"
                          >
                            <div class="h-8 flex items-center">
                              <USwitch v-model="editForm.targetPolicy.strictPrimary" />
                            </div>
                          </UFormField>
                          <UFormField
                            :label="t('sports_mixed_targets')"
                            :help="t('sports_mixed_targets_help')"
                          >
                            <div class="h-8 flex items-center">
                              <USwitch v-model="editForm.targetPolicy.allowMixedTargetsPerStep" />
                            </div>
                          </UFormField>
                          <UFormField
                            :label="t('sports_hr_format')"
                            :help="t('sports_hr_format_help')"
                          >
                            <USelectMenu
                              v-model="editForm.targetFormatPolicy.heartRate.mode"
                              :items="hrFormatItems"
                              value-key="value"
                              size="xs"
                              class="w-full"
                            />
                          </UFormField>
                          <UFormField
                            :label="t('sports_power_format')"
                            :help="t('sports_power_format_help')"
                          >
                            <USelectMenu
                              v-model="editForm.targetFormatPolicy.power.mode"
                              :items="powerFormatItems"
                              value-key="value"
                              size="xs"
                              class="w-full"
                            />
                          </UFormField>
                          <UFormField
                            :label="t('sports_pace_format')"
                            :help="t('sports_pace_format_help')"
                          >
                            <USelectMenu
                              v-model="editForm.targetFormatPolicy.pace.mode"
                              :items="paceFormatItems"
                              value-key="value"
                              size="xs"
                              class="w-full"
                            />
                          </UFormField>
                          <UFormField
                            :label="t('sports_cadence_format')"
                            :help="t('sports_cadence_format_help')"
                          >
                            <USelectMenu
                              v-model="editForm.targetFormatPolicy.cadence.mode"
                              :items="cadenceFormatItems"
                              value-key="value"
                              size="xs"
                              class="w-full"
                            />
                          </UFormField>
                        </div>
                      </div>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_targeting_policy') }}
                      </div>
                      <div class="space-y-2 text-xs text-toned">
                        <div class="grid grid-cols-[120px_1fr] gap-x-2 items-center">
                          <div class="text-muted">{{ t('sports_primary') }}</div>
                          <div class="font-semibold">
                            {{ formatMetricTarget(item.content.targetPolicy?.primaryMetric) }}
                          </div>
                        </div>
                        <div class="grid grid-cols-[120px_1fr] gap-x-2 items-center">
                          <div class="text-muted">{{ t('sports_style') }}</div>
                          <div class="font-semibold">
                            {{ formatTargetStyle(item.content.targetPolicy?.defaultTargetStyle) }}
                          </div>
                        </div>
                        <div class="grid grid-cols-[120px_1fr] gap-x-2 items-center">
                          <div class="text-muted">{{ t('sports_strict_primary_short') }}</div>
                          <div class="font-semibold">
                            {{
                              item.content.targetPolicy?.strictPrimary
                                ? t('sports_yes')
                                : t('sports_no')
                            }}
                          </div>
                        </div>
                        <div class="grid grid-cols-[120px_1fr] gap-x-2 items-center">
                          <div class="text-muted">{{ t('sports_mixed_short') }}</div>
                          <div class="font-semibold">
                            {{
                              item.content.targetPolicy?.allowMixedTargetsPerStep
                                ? t('sports_allowed')
                                : t('sports_single_metric')
                            }}
                          </div>
                        </div>
                        <div class="grid grid-cols-[120px_1fr] gap-x-2 items-start">
                          <div class="text-muted pt-0.5">{{ t('sports_formats') }}</div>
                          <div class="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                            <div class="rounded bg-default px-2 py-1 border border-default">
                              <span class="text-muted">{{ t('sports_label_hr') }}</span>
                              <span class="font-semibold ml-1">{{
                                formatTargetFormat(
                                  'hr',
                                  item.content.targetFormatPolicy?.heartRate?.mode || 'percentLthr'
                                )
                              }}</span>
                            </div>
                            <div class="rounded bg-default px-2 py-1 border border-default">
                              <span class="text-muted">{{ t('sports_label_power') }}</span>
                              <span class="font-semibold ml-1">{{
                                formatTargetFormat(
                                  'power',
                                  item.content.targetFormatPolicy?.power?.mode || 'percentFtp'
                                )
                              }}</span>
                            </div>
                            <div class="rounded bg-default px-2 py-1 border border-default">
                              <span class="text-muted">{{ t('sports_label_pace') }}</span>
                              <span class="font-semibold ml-1">{{
                                formatTargetFormat(
                                  'pace',
                                  item.content.targetFormatPolicy?.pace?.mode || 'percentPace'
                                )
                              }}</span>
                            </div>
                            <div class="rounded bg-default px-2 py-1 border border-default">
                              <span class="text-muted">{{ t('sports_label_cadence') }}</span>
                              <span class="font-semibold ml-1">{{
                                formatTargetFormat(
                                  'cadence',
                                  item.content.targetFormatPolicy?.cadence?.mode || 'rpm'
                                )
                              }}</span>
                            </div>
                          </div>
                        </div>
                      </div>
                    </template>
                  </div>
                </div>
              </section>

              <!-- Power Settings -->
              <section
                :id="sectionDomId('sport-power', index)"
                class="space-y-4"
                :class="sectionHighlightClass('sport-power')"
              >
                <h3
                  class="text-sm font-semibold text-highlighted border-b pb-2 flex items-center gap-2"
                >
                  <UIcon name="i-ph-lightning-bold" class="w-4 h-4 text-primary" />
                  {{ t('sports_section_power') }}
                </h3>
                <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <!-- FTP -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_ftp')"
                        :help="t('sports_form_ftp_help')"
                        :error="editErrors.ftp"
                      >
                        <UInput
                          v-model.number="editForm.ftp"
                          type="number"
                          size="xs"
                          class="w-full"
                          @update:model-value="handleThresholdChange('power', 'edit')"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_ftp') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.ftp || '-' }}
                        <span v-if="item.content.ftp" class="text-xs text-muted">W</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_ftp_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- eFTP -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_eftp')"
                        :help="t('sports_form_eftp_help')"
                        :error="editErrors.eFtp"
                      >
                        <UInput
                          v-model.number="editForm.eFtp"
                          type="number"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_eftp') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.eFtp || '-' }}
                        <span v-if="item.content.eFtp" class="text-xs text-muted">W</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_eftp_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- Indoor FTP -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_indoor_ftp')"
                        :help="t('sports_form_indoor_ftp_help')"
                        :error="editErrors.indoorFtp"
                      >
                        <UInput
                          v-model.number="editForm.indoorFtp"
                          type="number"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_indoor_ftp') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.indoorFtp || '-' }}
                        <span v-if="item.content.indoorFtp" class="text-xs text-muted">W</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_indoor_ftp_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- W' -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_wprime')"
                        :help="t('sports_form_wprime_help')"
                        :error="editErrors.wPrime"
                      >
                        <UInput
                          v-model.number="editForm.wPrime"
                          type="number"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">W'</div>
                      <div class="text-xl font-semibold h-7">
                        {{
                          item.content.wPrime ? formatNumber(item.content.wPrime / 1000, 1) : '-'
                        }}
                        <span v-if="item.content.wPrime" class="text-xs text-muted">kJ</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_wprime_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- Pmax -->
                  <div v-if="editingIndex === index || item.content.pMax">
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_pmax')"
                        :help="t('sports_form_pmax_help')"
                        :error="editErrors.pMax"
                      >
                        <UInput
                          v-model.number="editForm.pMax"
                          type="number"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_pmax') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.pMax || '-' }}
                        <span v-if="item.content.pMax" class="text-xs text-muted">W</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_pmax_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- Power Spikes -->
                  <div v-if="editingIndex === index || item.content.powerSpikeThreshold">
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_spikes')"
                        :help="t('sports_form_spikes_help')"
                        :error="editErrors.powerSpikeThreshold"
                      >
                        <UInput
                          v-model.number="editForm.powerSpikeThreshold"
                          type="number"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_spikes') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.powerSpikeThreshold || '-' }}
                        <span v-if="item.content.powerSpikeThreshold" class="text-xs text-muted"
                          >%</span
                        >
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_spikes_help') }}
                      </div>
                    </template>
                  </div>
                </div>

                <!-- Power Zones Editor -->
                <div v-if="editingIndex === index" class="mt-4">
                  <ProfileZoneEditor
                    v-model="editForm.powerZones"
                    :title="t('zones_title_power')"
                    units="W"
                    icon="i-ph-lightning-bold"
                    icon-color="text-data-amber"
                  >
                    <template #actions>
                      <UButton
                        color="neutral"
                        size="xs"
                        variant="outline"
                        @click="
                          () => {
                            void recalculateZones('power', 'edit')
                          }
                        "
                        >{{ t('sports_calculate_default') }}</UButton
                      >
                    </template>
                  </ProfileZoneEditor>
                </div>
                <div v-else-if="item.content.powerZones?.length">
                  <div class="text-xs font-medium text-muted mb-3">
                    {{ t('zones_title_power') }}
                  </div>
                  <div class="divide-y divide-default">
                    <div
                      v-for="(zone, zIdx) in item.content.powerZones"
                      :key="zIdx"
                      class="text-xs flex justify-between py-3 first:pt-0 last:pb-0"
                    >
                      <span class="text-muted truncate mr-1">{{ zone.name }}</span>
                      <span class="tabular-nums font-semibold"
                        >{{ zone.min }}-{{ zone.max
                        }}<span class="text-2xs ml-0.5 text-muted">W</span></span
                      >
                    </div>
                  </div>
                </div>
              </section>

              <!-- Heart Rate Settings -->
              <section
                :id="sectionDomId('sport-hr', index)"
                class="space-y-4"
                :class="sectionHighlightClass('sport-hr')"
              >
                <h3
                  class="text-sm font-semibold text-highlighted border-b pb-2 flex items-center gap-2"
                >
                  <UIcon name="i-ph-heart-bold" class="w-4 h-4 text-primary" />
                  {{ t('sports_section_hr') }}
                </h3>
                <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <!-- LTHR -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_lthr')"
                        :help="t('sports_form_lthr_help')"
                        :error="editErrors.lthr"
                      >
                        <UInput
                          v-model.number="editForm.lthr"
                          type="number"
                          size="xs"
                          class="w-full"
                          @update:model-value="handleThresholdChange('hr', 'edit')"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_lthr') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.lthr || '-' }}
                        <span v-if="item.content.lthr" class="text-xs text-muted">bpm</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_lthr_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- Max HR -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_max_hr')"
                        :help="t('sports_form_max_hr_help')"
                        :error="editErrors.maxHr"
                      >
                        <UInput
                          v-model.number="editForm.maxHr"
                          type="number"
                          size="xs"
                          class="w-full"
                          @update:model-value="handleThresholdChange('hr', 'edit')"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_max_hr') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.maxHr || '-' }}
                        <span v-if="item.content.maxHr" class="text-xs text-muted">bpm</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_max_hr_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- Resting HR -->
                  <div v-if="editingIndex === index || item.content.restingHr">
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_resting_hr')"
                        :help="t('sports_form_resting_hr_help')"
                        :error="editErrors.restingHr"
                      >
                        <UInput
                          v-model.number="editForm.restingHr"
                          type="number"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_resting_hr') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ item.content.restingHr || '-' }}
                        <span v-if="item.content.restingHr" class="text-xs text-muted">bpm</span>
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_resting_hr_help') }}
                      </div>
                    </template>
                  </div>

                  <!-- HR Load Type -->
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_hr_load_type')"
                        :help="t('sports_form_hr_load_type_help')"
                      >
                        <USelectMenu
                          v-model="editForm.hrLoadType"
                          :items="['HRSS', 'AVG_HR', 'HR_ZONES']"
                          size="xs"
                          class="w-full"
                        />
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_hr_load_type') }}
                      </div>
                      <div class="text-sm font-medium h-7 flex items-center">
                        {{ item.content.hrLoadType || '-' }}
                      </div>
                      <div class="text-2xs text-muted mt-1">
                        {{ t('sports_form_hr_load_type_help') }}
                      </div>
                    </template>
                  </div>
                </div>

                <!-- HR Zones Editor -->
                <div
                  :id="sectionDomId('sport-zones', index)"
                  class="mt-4"
                  :class="sectionHighlightClass('sport-zones')"
                >
                  <ProfileZoneEditor
                    v-if="editingIndex === index"
                    v-model="editForm.hrZones"
                    :title="t('zones_title_hr')"
                    units="bpm"
                    icon="i-ph-heart-bold"
                    icon-color="text-data-red"
                  >
                    <template #actions>
                      <UButton
                        color="neutral"
                        size="xs"
                        variant="outline"
                        @click="
                          () => {
                            void recalculateZones('hr', 'edit')
                          }
                        "
                        >{{ t('sports_button_recalculate') }}</UButton
                      >
                    </template>
                  </ProfileZoneEditor>
                  <div v-else-if="item.content.hrZones?.length">
                    <div class="text-xs font-medium text-muted mb-3">
                      {{ t('zones_title_hr') }}
                    </div>
                    <div class="divide-y divide-default">
                      <div
                        v-for="(zone, zIdx) in item.content.hrZones"
                        :key="zIdx"
                        class="text-xs flex justify-between py-3 first:pt-0 last:pb-0"
                      >
                        <span class="text-muted truncate mr-1">{{ zone.name }}</span>
                        <span class="tabular-nums font-semibold"
                          >{{ zone.min }}-{{ zone.max
                          }}<span class="text-2xs ml-0.5 text-muted">bpm</span></span
                        >
                      </div>
                    </div>
                  </div>
                  <div v-else class="text-sm text-muted">
                    {{ t('zones_empty') }}
                  </div>
                </div>
              </section>

              <!-- Pace Settings -->
              <section :id="sectionDomId('sport-pace', index)" class="space-y-4">
                <h3 class="text-sm font-semibold text-highlighted border-b pb-2">
                  {{ t('sports_form_threshold_pace') }}
                </h3>
                <div class="grid grid-cols-2 md:grid-cols-4 gap-4">
                  <div>
                    <template v-if="editingIndex === index">
                      <UFormField
                        :label="t('sports_form_threshold_pace')"
                        :help="t('sports_form_threshold_pace_help_hint')"
                        :error="editThresholdPaceError"
                      >
                        <div class="flex gap-2">
                          <UInput
                            :model-value="editThresholdPaceInput"
                            :placeholder="t('sports_example', { value: '4:10' })"
                            size="xs"
                            class="w-full"
                            @update:model-value="
                              onThresholdPaceInputChange('edit', $event as string)
                            "
                          />
                          <USelectMenu
                            :model-value="getPaceUnitForForm(editForm)"
                            :items="[...PACE_DISPLAY_UNITS]"
                            value-key="value"
                            label-key="label"
                            size="xs"
                            class="w-28"
                            @update:model-value="
                              (val) => onThresholdPaceUnitChange('edit', val as PaceDisplayUnit)
                            "
                          />
                        </div>
                      </UFormField>
                    </template>
                    <template v-else>
                      <div class="text-xs text-muted mb-1">
                        {{ t('sports_form_threshold_pace') }}
                      </div>
                      <div class="text-xl font-semibold h-7">
                        {{ formatThresholdPaceDisplay(item.content) }}
                      </div>
                    </template>
                  </div>
                </div>
                <div v-if="editingIndex === index" class="mt-4">
                  <ProfileZoneEditor
                    v-model="editForm.paceZones"
                    :title="t('sports_pace_zones')"
                    units="m/s"
                    :display-units="formatPaceUnitSuffix(getPaceUnitForForm(editForm))"
                    icon="i-ph-gauge-bold"
                    icon-color="text-data-green"
                    :format-value="
                      (value) => formatThresholdPaceForInput(value, getPaceUnitForForm(editForm))
                    "
                    :parse-value="(value) => parsePaceZoneText(value, editForm)"
                  >
                    <template #actions>
                      <USelectMenu
                        :aria-label="$t({ key: 'pace_unit', ns: 'a11y' })"
                        :model-value="getPaceUnitForForm(editForm)"
                        :items="[...PACE_DISPLAY_UNITS]"
                        value-key="value"
                        label-key="label"
                        size="xs"
                        class="w-28"
                        @update:model-value="
                          (val) => onThresholdPaceUnitChange('edit', val as PaceDisplayUnit)
                        "
                      />
                      <UButton
                        color="neutral"
                        size="xs"
                        variant="outline"
                        @click="
                          () => {
                            void recalculateZones('pace', 'edit')
                          }
                        "
                      >
                        {{ t('sports_button_recalculate') }}
                      </UButton>
                    </template>
                  </ProfileZoneEditor>
                </div>
                <div v-else-if="item.content.paceZones?.length">
                  <div class="text-xs font-medium text-muted mb-3">
                    {{ t('sports_pace_zones') }}
                    <span class="normal-case tracking-normal">
                      ({{ formatPaceUnitSuffix(getPaceUnitForForm(item.content)) }})
                    </span>
                  </div>
                  <div class="divide-y divide-default">
                    <div
                      v-for="(zone, zIdx) in item.content.paceZones"
                      :key="zIdx"
                      class="text-xs flex justify-between py-3 first:pt-0 last:pb-0"
                    >
                      <span class="text-muted truncate mr-1">{{ zone.name }}</span>
                      <span class="tabular-nums font-semibold">{{
                        formatPaceZoneRangeDisplay(item.content, zone)
                      }}</span>
                    </div>
                  </div>
                </div>
              </section>
            </div>
          </template>
        </UAccordion>
      </div>
    </UCard>

    <!-- Autodetect Confirmation Modal -->
    <UModal
      v-model:open="showConfirmModal"
      :title="t('sports_modal_autodetect_title')"
      :description="t('sports_modal_autodetect_desc')"
    >
      <template #body>
        <div class="border border-default rounded-md overflow-hidden">
          <ul class="divide-y divide-default">
            <li
              v-for="(sport, idx) in pendingDiffs.sportSettings"
              :key="idx"
              class="p-3 text-sm hover:bg-muted"
            >
              <div class="flex items-center gap-2 mb-2">
                <UIcon :name="getIconForTypes(sport.types)" class="w-4 h-4 text-primary" />
                <span class="font-semibold text-highlighted">{{ profileLabel(sport) }}</span>
                <UBadge v-if="!sport.id" color="success" variant="subtle" size="xs" class="ml-auto">
                  {{ t('sports_badge_new_profile') }}
                </UBadge>
                <UBadge v-else color="warning" variant="subtle" size="xs" class="ml-auto">
                  {{ t('sports_badge_updated') }}
                </UBadge>
              </div>

              <div class="grid grid-cols-2 gap-2 text-xs text-toned pl-6">
                <div v-if="sport.ftp" class="flex justify-between">
                  <span>FTP:</span>
                  <span class="tabular-nums font-medium text-highlighted">{{ sport.ftp }} W</span>
                </div>
                <div v-if="sport.lthr" class="flex justify-between">
                  <span>LTHR:</span>
                  <span class="tabular-nums font-medium text-highlighted"
                    >{{ sport.lthr }} bpm</span
                  >
                </div>
                <div v-if="sport.maxHr" class="flex justify-between">
                  <span>{{ t('sports_max_hr_label') }}</span>
                  <span class="tabular-nums font-medium text-highlighted"
                    >{{ sport.maxHr }} bpm</span
                  >
                </div>
                <div v-if="sport.powerZones" class="flex justify-between col-span-2">
                  <span>{{ t('sports_power_zones_label') }}</span>
                  <span class="font-medium text-primary">{{
                    t('sports_zones_detected', { count: sport.powerZones.length })
                  }}</span>
                </div>
                <div v-if="sport.hrZones" class="flex justify-between col-span-2">
                  <span>{{ t('sports_hr_zones_label') }}</span>
                  <span class="font-medium text-primary">{{
                    t('sports_zones_detected', { count: sport.hrZones.length })
                  }}</span>
                </div>
              </div>
            </li>
          </ul>
        </div>
      </template>

      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                showConfirmModal = false
              }
            "
            >{{ t('sports_cancel') }}</UButton
          >
          <UButton
            color="primary"
            @click="
              () => {
                void confirmAutodetect()
              }
            "
            >{{ t('sports_apply_changes') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <UModal
      v-model:open="showWorkoutDetectModal"
      :title="t('sports_detect_button')"
      :description="t('sports_detect_description')"
    >
      <template #body>
        <div v-if="workoutDetectionResult" class="space-y-4">
          <div class="text-xs text-muted">
            {{
              t('sports_analyzed', {
                workouts: workoutDetectionResult.workoutsAnalyzed,
                days: workoutDetectionResult.lookbackDays
              })
            }}
          </div>

          <div class="space-y-3">
            <div class="border rounded-lg p-3 border-default">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <div class="text-sm font-medium">FTP</div>
                  <div class="text-xs text-muted">
                    {{ formatDetectedDelta('ftp') }}
                  </div>
                </div>
                <UCheckbox
                  v-model="workoutDetectApply.ftp"
                  aria-label="FTP"
                  :disabled="!canApplyDetection('ftp')"
                />
              </div>
            </div>

            <div class="border rounded-lg p-3 border-default">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <div class="text-sm font-medium">LTHR</div>
                  <div class="text-xs text-muted">
                    {{ formatDetectedDelta('lthr') }}
                  </div>
                </div>
                <UCheckbox
                  v-model="workoutDetectApply.lthr"
                  aria-label="LTHR"
                  :disabled="!canApplyDetection('lthr')"
                />
              </div>
            </div>

            <div class="border rounded-lg p-3 border-default">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <div class="text-sm font-medium">{{ t('sports_max_hr') }}</div>
                  <div class="text-xs text-muted">
                    {{ formatDetectedDelta('maxHr') }}
                  </div>
                </div>
                <UCheckbox
                  v-model="workoutDetectApply.maxHr"
                  :aria-label="t('sports_max_hr')"
                  :disabled="!canApplyDetection('maxHr')"
                />
              </div>
            </div>

            <div class="border rounded-lg p-3 border-default">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <div class="text-sm font-medium">{{ t('sports_threshold_pace') }}</div>
                  <div class="text-xs text-muted">
                    {{ formatDetectedDelta('thresholdPace') }}
                  </div>
                </div>
                <UCheckbox
                  v-model="workoutDetectApply.thresholdPace"
                  :aria-label="t('sports_threshold_pace')"
                  :disabled="!canApplyDetection('thresholdPace')"
                />
              </div>
            </div>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3 border-t pt-3">
            <UCheckbox
              v-model="workoutDetectApply.recalculatePowerZones"
              :label="t('sports_recalculate_power')"
            />
            <UCheckbox
              v-model="workoutDetectApply.recalculateHrZones"
              :label="t('sports_recalculate_hr')"
            />
          </div>
        </div>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2">
          <UButton
            color="neutral"
            variant="outline"
            @click="
              () => {
                showWorkoutDetectModal = false
              }
            "
          >
            {{ t('sports_cancel') }}
          </UButton>
          <UButton
            color="primary"
            @click="
              () => {
                void applyWorkoutDetection()
              }
            "
            >{{ t('sports_apply_selected') }}</UButton
          >
        </div>
      </template>
    </UModal>

    <!-- Add Sport Slideover -->
    <USlideover
      v-model:open="showAddModal"
      :title="t('sports_button_create')"
      :description="t('sports_description')"
    >
      <template #body>
        <UForm :id="addFormId" :state="addForm" class="space-y-8" @submit="addSport">
          <!-- Activity Types -->
          <section class="space-y-4">
            <h3 class="text-sm font-semibold text-highlighted border-b pb-2">
              {{ t('sports_section_general') }}
            </h3>
            <UFormField
              :label="t('sports_form_profile_name')"
              name="name"
              :help="t('sports_form_profile_name_placeholder')"
            >
              <UInput
                v-model="addForm.name"
                :placeholder="t('sports_form_profile_name_placeholder')"
              />
            </UFormField>
            <UFormField
              :label="t('sports_form_assign_types')"
              name="types"
              required
              :help="t('sports_form_assign_types')"
            >
              <USelectMenu
                v-model="addForm.types"
                :items="sportOptions"
                value-key="value"
                multiple
                :placeholder="t('sports_form_assign_types_placeholder')"
                class="w-full"
                :ui="{ content: 'w-full min-w-[var(--reka-popper-anchor-width)]' }"
              />
            </UFormField>
          </section>

          <!-- Power Settings -->
          <section class="space-y-4">
            <div class="flex items-center justify-between border-b pb-2">
              <h3 class="text-sm font-semibold text-highlighted flex items-center gap-2">
                <UIcon name="i-ph-lightning-bold" class="w-4 h-4 text-primary" />
                {{ t('sports_section_power') }}
              </h3>
            </div>
            <div class="grid grid-cols-2 gap-4">
              <UFormField
                :label="t('sports_form_ftp')"
                name="ftp"
                :help="t('sports_form_ftp_help')"
                :error="addErrors.ftp"
              >
                <UInput
                  v-model.number="addForm.ftp"
                  type="number"
                  :placeholder="t('sports_example', { value: '229' })"
                  @update:model-value="handleThresholdChange('power', 'add')"
                />
              </UFormField>
              <UFormField
                :label="t('sports_form_indoor_ftp')"
                name="indoorFtp"
                :help="t('sports_form_indoor_ftp_help')"
                :error="addErrors.indoorFtp"
              >
                <UInput v-model.number="addForm.indoorFtp" type="number" />
              </UFormField>
            </div>

            <!-- Power Zones (Calculated) -->
            <div class="mt-4">
              <ProfileZoneEditor
                v-model="addForm.powerZones"
                :title="t('zones_title_power')"
                units="W"
                icon="i-ph-lightning-bold"
                icon-color="text-data-amber"
              >
                <template #actions>
                  <UButton
                    color="neutral"
                    size="xs"
                    variant="outline"
                    @click="
                      () => {
                        void recalculateZones('power', 'add')
                      }
                    "
                    >{{ t('sports_button_recalculate') }}</UButton
                  >
                </template>
              </ProfileZoneEditor>
            </div>
          </section>

          <!-- Heart Rate Settings -->
          <section class="space-y-4">
            <div class="flex items-center justify-between border-b pb-2">
              <h3 class="text-sm font-semibold text-highlighted flex items-center gap-2">
                <UIcon name="i-ph-heart-bold" class="w-4 h-4 text-primary" />
                {{ t('sports_section_hr') }}
              </h3>
            </div>
            <div class="grid grid-cols-2 gap-4">
              <UFormField
                :label="t('sports_form_lthr')"
                name="lthr"
                :help="t('sports_form_lthr_help')"
                :error="addErrors.lthr"
              >
                <UInput
                  v-model.number="addForm.lthr"
                  type="number"
                  :placeholder="t('sports_example', { value: '168' })"
                  @update:model-value="handleThresholdChange('hr', 'add')"
                />
              </UFormField>
              <UFormField
                :label="t('sports_form_max_hr')"
                name="maxHr"
                :help="t('sports_form_max_hr_help')"
                :error="addErrors.maxHr"
              >
                <UInput
                  v-model.number="addForm.maxHr"
                  type="number"
                  :placeholder="t('sports_example', { value: '185' })"
                  @update:model-value="handleThresholdChange('hr', 'add')"
                />
              </UFormField>
            </div>

            <!-- HR Zones (Calculated) -->
            <div class="mt-4">
              <ProfileZoneEditor
                v-model="addForm.hrZones"
                :title="t('zones_title_hr')"
                units="bpm"
                icon="i-ph-heart-bold"
                icon-color="text-data-red"
              >
                <template #actions>
                  <UButton
                    color="neutral"
                    size="xs"
                    variant="outline"
                    @click="
                      () => {
                        void recalculateZones('hr', 'add')
                      }
                    "
                    >{{ t('sports_button_recalculate') }}</UButton
                  >
                </template>
              </ProfileZoneEditor>
            </div>
          </section>

          <!-- Advanced Metrics (Collapsible) -->
          <UAccordion
            :items="[
              {
                label: t('sports_section_advanced'),
                slot: 'advanced',
                icon: 'i-ph-sliders-horizontal-bold'
              }
            ]"
            size="sm"
          >
            <template #advanced>
              <div class="pt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-6 text-xs">
                <UFormField
                  :label="t('sports_form_eftp')"
                  name="eFtp"
                  :help="t('sports_form_eftp_help')"
                  :error="addErrors.eFtp"
                >
                  <UInput v-model.number="addForm.eFtp" type="number" />
                </UFormField>
                <UFormField
                  :label="t('sports_form_pmax')"
                  name="pMax"
                  :help="t('sports_form_pmax_help')"
                  :error="addErrors.pMax"
                >
                  <UInput v-model.number="addForm.pMax" type="number" />
                </UFormField>
                <UFormField
                  :label="t('sports_form_wprime')"
                  name="wPrime"
                  :help="t('sports_form_wprime_help')"
                  :error="addErrors.wPrime"
                >
                  <UInput v-model.number="addForm.wPrime" type="number" />
                </UFormField>
                <UFormField
                  :label="t('sports_form_spikes')"
                  name="powerSpikeThreshold"
                  :help="t('sports_form_spikes_help')"
                  :error="addErrors.powerSpikeThreshold"
                >
                  <UInput
                    v-model.number="addForm.powerSpikeThreshold"
                    type="number"
                    placeholder="30"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_form_resting_hr')"
                  name="restingHr"
                  :help="t('sports_form_resting_hr_help')"
                  :error="addErrors.restingHr"
                >
                  <UInput v-model.number="addForm.restingHr" type="number" />
                </UFormField>
                <UFormField
                  :label="t('sports_form_hr_load_type')"
                  name="hrLoadType"
                  :help="t('sports_form_hr_load_type_help')"
                >
                  <USelectMenu
                    v-model="addForm.hrLoadType"
                    :items="['HRSS', 'AVG_HR', 'HR_ZONES']"
                    class="w-full"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_form_threshold_pace')"
                  name="thresholdPace"
                  :help="t('sports_form_threshold_pace_help')"
                  :error="addThresholdPaceError"
                >
                  <div class="flex gap-2">
                    <UInput
                      :model-value="addThresholdPaceInput"
                      :placeholder="t('sports_example', { value: '4:10' })"
                      @update:model-value="onThresholdPaceInputChange('add', $event as string)"
                    />
                    <USelectMenu
                      :model-value="getPaceUnitForForm(addForm)"
                      :items="[...PACE_DISPLAY_UNITS]"
                      value-key="value"
                      label-key="label"
                      class="w-28"
                      @update:model-value="
                        (val) => onThresholdPaceUnitChange('add', val as PaceDisplayUnit)
                      "
                    />
                  </div>
                </UFormField>
                <UFormField
                  :label="t('sports_primary_metric')"
                  name="targetPolicy.primaryMetric"
                  :help="t('sports_primary_metric_help')"
                >
                  <USelectMenu
                    v-model="addForm.targetPolicy.primaryMetric"
                    :items="targetMetricItems"
                    value-key="value"
                    class="w-full"
                    @update:model-value="syncTargetingPolicy(addForm, 'primaryMetric')"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_default_target_style')"
                  name="targetPolicy.defaultTargetStyle"
                  :help="t('sports_default_target_style_help')"
                >
                  <USelectMenu
                    v-model="addForm.targetPolicy.defaultTargetStyle"
                    :items="targetStyleItems"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_strict_primary')"
                  name="targetPolicy.strictPrimary"
                  :help="t('sports_strict_primary_help')"
                >
                  <div class="h-10 flex items-center">
                    <USwitch v-model="addForm.targetPolicy.strictPrimary" />
                  </div>
                </UFormField>
                <UFormField
                  :label="t('sports_mixed_targets')"
                  name="targetPolicy.allowMixedTargetsPerStep"
                  :help="t('sports_mixed_targets_help')"
                >
                  <div class="h-10 flex items-center">
                    <USwitch v-model="addForm.targetPolicy.allowMixedTargetsPerStep" />
                  </div>
                </UFormField>
                <UFormField
                  :label="t('sports_prefer_ranges')"
                  name="targetPolicy.preferRangesForSteady"
                  :help="t('sports_prefer_ranges_help')"
                >
                  <div class="h-10 flex items-center">
                    <USwitch v-model="addForm.targetPolicy.preferRangesForSteady" />
                  </div>
                </UFormField>
                <UFormField
                  :label="t('sports_hr_format')"
                  name="targetFormatPolicy.heartRate.mode"
                  :help="t('sports_hr_format_help')"
                >
                  <USelectMenu
                    v-model="addForm.targetFormatPolicy.heartRate.mode"
                    :items="hrFormatItems"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_power_format')"
                  name="targetFormatPolicy.power.mode"
                  :help="t('sports_power_format_help')"
                >
                  <USelectMenu
                    v-model="addForm.targetFormatPolicy.power.mode"
                    :items="powerFormatItems"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_pace_format')"
                  name="targetFormatPolicy.pace.mode"
                  :help="t('sports_pace_format_help')"
                >
                  <USelectMenu
                    v-model="addForm.targetFormatPolicy.pace.mode"
                    :items="paceFormatItems"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_cadence_format')"
                  name="targetFormatPolicy.cadence.mode"
                  :help="t('sports_cadence_format_help')"
                >
                  <USelectMenu
                    v-model="addForm.targetFormatPolicy.cadence.mode"
                    :items="cadenceFormatItems"
                    value-key="value"
                    class="w-full"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_form_load_priority')"
                  name="loadPreference"
                  :help="t('sports_form_load_priority_help')"
                >
                  <USelectMenu
                    v-model="addForm.loadPreference"
                    :items="loadPreferenceItems"
                    value-key="value"
                    class="w-full"
                    @update:model-value="syncTargetingPolicy(addForm, 'loadPreference')"
                  />
                </UFormField>
                <UFormField
                  :label="t('sports_form_warmup')"
                  name="warmupTime"
                  :help="t('sports_form_warmup_help')"
                  :error="addErrors.warmupTime"
                >
                  <UInput v-model.number="addForm.warmupTime" type="number" />
                </UFormField>
                <UFormField
                  :label="t('sports_form_cooldown')"
                  name="cooldownTime"
                  :help="t('sports_form_cooldown_help')"
                  :error="addErrors.cooldownTime"
                >
                  <UInput v-model.number="addForm.cooldownTime" type="number" />
                </UFormField>
              </div>
              <div class="pt-4">
                <ProfileZoneEditor
                  v-model="addForm.paceZones"
                  :title="t('sports_pace_zones')"
                  units="m/s"
                  :display-units="formatPaceUnitSuffix(getPaceUnitForForm(addForm))"
                  icon="i-ph-gauge-bold"
                  icon-color="text-data-green"
                  :format-value="
                    (value) => formatThresholdPaceForInput(value, getPaceUnitForForm(addForm))
                  "
                  :parse-value="(value) => parsePaceZoneText(value, addForm)"
                >
                  <template #actions>
                    <USelectMenu
                      :aria-label="$t({ key: 'pace_unit', ns: 'a11y' })"
                      :model-value="getPaceUnitForForm(addForm)"
                      :items="[...PACE_DISPLAY_UNITS]"
                      value-key="value"
                      label-key="label"
                      size="xs"
                      class="w-28"
                      @update:model-value="
                        (val) => onThresholdPaceUnitChange('add', val as PaceDisplayUnit)
                      "
                    />
                    <UButton
                      color="neutral"
                      size="xs"
                      variant="outline"
                      @click="
                        () => {
                          void recalculateZones('pace', 'add')
                        }
                      "
                    >
                      {{ t('sports_button_recalculate') }}
                    </UButton>
                  </template>
                </ProfileZoneEditor>
              </div>
            </template>
          </UAccordion>
        </UForm>
      </template>
      <template #footer>
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              showAddModal = false
            }
          "
          >{{ t('sports_cancel') }}</UButton
        >
        <UButton type="submit" :form="addFormId" color="primary">{{
          t('sports_button_create')
        }}</UButton>
      </template>
    </USlideover>
  </div>
</template>

<script setup lang="ts">
  import {
    isImplausibleThresholdPace,
    maxThresholdPaceMps,
    MIN_THRESHOLD_PACE_MPS
  } from '#shared/threshold-pace-plausibility'
  import {
    openPaceZoneEnd,
    paceRangeText,
    parsePaceText,
    paceUnitDistanceMeters,
    type PaceDisplayUnit
  } from '~/utils/pace-input'
  import {
    buildHrZonesFromThreshold,
    buildPaceZonesFromThreshold,
    buildPowerZonesFromFtp
  } from '#shared/sport-zones'
  import { namedWorkoutSport } from '#shared/workout-support-matrix'
  import {
    impossibleSportSettings,
    isLthrAboveMaxHr,
    SPORT_SETTING_RANGES,
    type SportSettingField
  } from '#shared/sport-setting-ranges'
  import { useTranslate } from '@tolgee/vue'
  import { profileSettingsCardUi } from '~/utils/mobile-surface-ui'
  import { changedFields } from '~/utils/sportSettings'
  import { getWorkoutIcon, WORKOUT_ICONS } from '~/utils/activity-types'

  const { t } = useTranslate('profile')
  const { t: tServer } = useTranslate('server-errors')
  const { activityTypeLabel } = useEnumLabel()

  const props = defineProps<{
    settings: any[]
    profile?: any
    highlightSections?: string[]
    focusSection?: string | null
    focusRequestId?: number
  }>()

  const emit = defineEmits(['update:settings', 'autodetect'])

  const toast = useToast()
  const editingIndex = ref<number | null>(null)
  const editForm = ref<any>({})
  /** The form as it was opened, with its defaults filled in. */
  let openedForm: any = {}
  const editThresholdPaceInput = ref('')

  const addFormId = useId()
  const showAddModal = ref(false)
  const openItems = ref<string[]>(['0']) // Open the first item (Default) by default
  const addThresholdPaceInput = ref('')
  const addForm = ref<any>({
    name: '',
    types: [],
    ftp: null,
    eFtp: null,
    indoorFtp: null,
    wPrime: null,
    eWPrime: null,
    pMax: null,
    ePMax: null,
    powerSpikeThreshold: 30,
    eftpMinDuration: 300,
    lthr: null,
    maxHr: null,
    restingHr: null,
    hrLoadType: 'HRSS',
    thresholdPace: null,
    paceZones: [],
    zoneConfiguration: {},
    warmupTime: 10,
    cooldownTime: 10,
    loadPreference: 'HR_PACE_POWER',
    targetPolicy: {
      primaryMetric: 'heartRate',
      strictPrimary: true,
      allowMixedTargetsPerStep: false,
      defaultTargetStyle: 'range',
      preferRangesForSteady: true
    },
    targetFormatPolicy: {
      heartRate: { mode: 'percentLthr', preferRange: true },
      power: { mode: 'percentFtp', preferRange: true },
      pace: { mode: 'percentPace', preferRange: true },
      cadence: { mode: 'rpm' }
    },
    powerZones: [],
    hrZones: []
  })

  // The FTP that the form starts with is the one for cycling, which fits no other sport
  const isOtherSport = (types: string[]) =>
    types.length > 0 && types.every((type) => !['ride', null].includes(namedWorkoutSport(type)))
  watch(
    () => addForm.value.types,
    (types: string[]) => {
      const { ftp } = addForm.value
      if (!ftp || ftp !== props.profile?.ftp || !isOtherSport(types)) return
      addForm.value.ftp = null
      addForm.value.powerZones = []
    }
  )

  // Auto-detect State
  const autodetecting = ref(false)
  const showConfirmModal = ref(false)
  const pendingDiffs = ref<any>({})
  const pendingDetectedProfile = ref<any>({})
  const detectingSportId = ref<string | null>(null)
  const showWorkoutDetectModal = ref(false)
  const workoutDetectionResult = ref<any | null>(null)
  const workoutDetectApply = ref({
    ftp: false,
    lthr: false,
    maxHr: false,
    thresholdPace: false,
    recalculatePowerZones: true,
    recalculateHrZones: true
  })

  const sportOptions = computed(() =>
    Object.keys(WORKOUT_ICONS)
      .sort()
      .map((value) => ({ value, label: activityTypeLabel(value) }))
  )

  /** Profiles without a name of their own are stored as their sport types. */
  function profileLabel(sport: any) {
    if (sport.isDefault) return t.value('sports_default_profile')
    const types: string[] = sport.types || []
    if (sport.name && sport.name !== types.join(', ')) return sport.name
    return types.map(activityTypeLabel).join(', ')
  }

  const accordionItems = computed(() => {
    // Sort: Default first, then others
    const sorted = [...props.settings].sort((a, b) => {
      if (a.isDefault) return -1
      if (b.isDefault) return 1
      return 0
    })

    return sorted.map((s, i) => ({
      label: profileLabel(s),
      icon: isImplausibleThresholdPace(s)
        ? 'i-ph-warning-bold'
        : s.isDefault
          ? 'i-ph-globe-bold'
          : getIconForTypes(s.types),
      content: s,
      value: String(i),
      slot: 'sport-item'
    }))
  })

  function sectionHighlightClass(sectionId: string) {
    return props.highlightSections?.includes(sectionId)
      ? 'ring-2 ring-warning/25 ring-offset-2 ring-offset-white dark:ring-offset-gray-950 rounded-xl transition-shadow'
      : ''
  }

  function sectionDomId(sectionId: string, profileIndex: number) {
    return `${sectionId}-${profileIndex}`
  }

  function getDefaultProfileIndex() {
    const index = accordionItems.value.findIndex((item) => item.content.isDefault)
    return index >= 0 ? index : 0
  }

  function scrollToSection(sectionId: string, profileIndex: number) {
    nextTick(() => {
      document
        .getElementById(sectionDomId(sectionId, profileIndex))
        ?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    })
  }

  const generatedFtp = new WeakMap<object, number>()
  // The pace the pace zones of a form were calculated from, while its field is empty too
  const generatedPace = new WeakMap<object, number>()
  const generatedZones = new WeakMap<object, string>()

  // While typing, the threshold can be empty for a moment. Only discard its calculated
  // zones on save, and only if the athlete has not edited them since the calculation.
  function zonesForSave(form: any, original?: any) {
    const saved = { ...form }
    for (const key of ['hrZones', 'paceZones'] as const) {
      const threshold = key === 'hrZones' ? form.lthr || form.maxHr : form.thresholdPace
      if (!threshold && generatedZones.get(form[key]) === JSON.stringify(form[key])) {
        saved[key] = original?.[key] ?? []
      }
    }
    return saved
  }

  function focusSportSection(sectionId: string) {
    if (!props.settings?.length) return

    const index = getDefaultProfileIndex()
    const item = accordionItems.value[index]
    if (!item) return

    const openValues = [item.value]
    if (editingIndex.value !== null && editingIndex.value !== index) {
      const editingItem = accordionItems.value[editingIndex.value]
      if (editingItem) openValues.push(editingItem.value)
    }
    openItems.value = [...new Set(openValues)]

    if (editingIndex.value === null) {
      startEdit(index, item.content)
    }

    scrollToSection(sectionId, index)
  }

  const defaultPaceUnit = computed<PaceDisplayUnit>(() =>
    props.profile?.distanceUnits === 'Miles' ? 'PER_MILE' : 'PER_KM'
  )

  // Methodology Constants from user request
  const LOAD_PREFERENCES = [
    'HR_PACE_POWER',
    'HR_POWER_PACE',
    'PACE_HR_POWER',
    'PACE_POWER_HR',
    'POWER_HR_PACE',
    'POWER_PACE_HR'
  ]
  const TARGET_METRICS = ['heartRate', 'power', 'pace', 'rpe']
  const TARGET_STYLES = ['range', 'value']
  const HR_TARGET_FORMATS = ['percentLthr', 'percentMaxHr', 'zone', 'bpm']
  const POWER_TARGET_FORMATS = ['percentFtp', 'zone', 'watts']
  const PACE_TARGET_FORMATS = ['percentPace', 'zone', 'absolutePace']
  const CADENCE_TARGET_FORMATS = ['none', 'rpm', 'rpmRange']
  const PACE_DISPLAY_UNITS = [
    { label: 'min/km', value: 'PER_KM' },
    { label: 'min/mi', value: 'PER_MILE' },
    { label: 'min/500m', value: 'PER_500M' },
    { label: 'min/250m', value: 'PER_250M' }
  ] as const

  function openAddModal() {
    showAddModal.value = true

    // Pre-fill with user profile defaults if available
    if (props.profile) {
      if (props.profile.ftp && !isOtherSport(addForm.value.types)) {
        addForm.value.ftp = props.profile.ftp
      }
      if (props.profile.lthr) addForm.value.lthr = props.profile.lthr
      if (props.profile.maxHr) addForm.value.maxHr = props.profile.maxHr
      if (props.profile.restingHr) addForm.value.restingHr = props.profile.restingHr

      // Auto-calculate zones if we have the base metrics
      if (addForm.value.ftp) {
        recalculateZones('power', 'add')
      }
      if (addForm.value.lthr || addForm.value.maxHr) {
        recalculateZones('hr', 'add')
      }
    }
    ensurePaceConfig(addForm.value)
    addThresholdPaceInput.value = formatThresholdPaceForInput(
      addForm.value.thresholdPace,
      getPaceUnitForForm(addForm.value)
    )
  }

  function editThresholdPace(index: number, content: any) {
    startEdit(index, content)
    scrollToSection('sport-pace', index)
  }

  function startEdit(index: number, content: any) {
    editingIndex.value = index
    // Clone content to editForm to avoid direct mutation
    editForm.value = JSON.parse(JSON.stringify(content))
    if (content.ftp) generatedFtp.set(editForm.value, content.ftp)

    // Ensure zones exist
    if (!editForm.value.powerZones) editForm.value.powerZones = []
    if (!editForm.value.hrZones) editForm.value.hrZones = []
    if (!editForm.value.paceZones) editForm.value.paceZones = []
    ensurePaceConfig(editForm.value)
    if (!editForm.value.targetPolicy || typeof editForm.value.targetPolicy !== 'object') {
      editForm.value.targetPolicy = {}
    }
    if (
      !editForm.value.targetFormatPolicy ||
      typeof editForm.value.targetFormatPolicy !== 'object'
    ) {
      editForm.value.targetFormatPolicy = {}
    }
    if (!editForm.value.targetPolicy.primaryMetric) {
      editForm.value.targetPolicy.primaryMetric = derivePrimaryMetric(editForm.value.loadPreference)
    }
    if (!editForm.value.targetPolicy.defaultTargetStyle) {
      editForm.value.targetPolicy.defaultTargetStyle = 'range'
    }
    if (typeof editForm.value.targetPolicy.strictPrimary !== 'boolean') {
      editForm.value.targetPolicy.strictPrimary = true
    }
    if (typeof editForm.value.targetPolicy.allowMixedTargetsPerStep !== 'boolean') {
      editForm.value.targetPolicy.allowMixedTargetsPerStep = false
    }
    if (typeof editForm.value.targetPolicy.preferRangesForSteady !== 'boolean') {
      editForm.value.targetPolicy.preferRangesForSteady = true
    }
    if (
      !editForm.value.targetFormatPolicy.heartRate ||
      typeof editForm.value.targetFormatPolicy.heartRate !== 'object'
    ) {
      editForm.value.targetFormatPolicy.heartRate = {}
    }
    if (
      !editForm.value.targetFormatPolicy.power ||
      typeof editForm.value.targetFormatPolicy.power !== 'object'
    ) {
      editForm.value.targetFormatPolicy.power = {}
    }
    if (
      !editForm.value.targetFormatPolicy.pace ||
      typeof editForm.value.targetFormatPolicy.pace !== 'object'
    ) {
      editForm.value.targetFormatPolicy.pace = {}
    }
    if (
      !editForm.value.targetFormatPolicy.cadence ||
      typeof editForm.value.targetFormatPolicy.cadence !== 'object'
    ) {
      editForm.value.targetFormatPolicy.cadence = {}
    }
    if (!editForm.value.targetFormatPolicy.heartRate.mode)
      editForm.value.targetFormatPolicy.heartRate.mode = 'percentLthr'
    if (typeof editForm.value.targetFormatPolicy.heartRate.preferRange !== 'boolean')
      editForm.value.targetFormatPolicy.heartRate.preferRange = true
    if (!editForm.value.targetFormatPolicy.power.mode)
      editForm.value.targetFormatPolicy.power.mode = 'percentFtp'
    if (typeof editForm.value.targetFormatPolicy.power.preferRange !== 'boolean')
      editForm.value.targetFormatPolicy.power.preferRange = true
    if (!editForm.value.targetFormatPolicy.pace.mode)
      editForm.value.targetFormatPolicy.pace.mode = 'percentPace'
    if (typeof editForm.value.targetFormatPolicy.pace.preferRange !== 'boolean')
      editForm.value.targetFormatPolicy.pace.preferRange = true
    if (!editForm.value.targetFormatPolicy.cadence.mode)
      editForm.value.targetFormatPolicy.cadence.mode = 'rpm'
    // Ensure name exists
    if (!editForm.value.name)
      editForm.value.name = content.isDefault
        ? t.value('sports_default_profile')
        : content.types?.join(', ') || t.value('sports_sport_profile')

    editThresholdPaceInput.value = formatThresholdPaceForInput(
      editForm.value.thresholdPace,
      getPaceUnitForForm(editForm.value)
    )
    openedForm = JSON.parse(JSON.stringify(editForm.value))
    showEditErrors.value = false
  }

  function cancelEdit() {
    editingIndex.value = null
    editForm.value = {}
  }

  // The last form that was closed by saving, for when the page does not save it after all
  let submitted:
    | { mode: 'edit'; profile: any; form: any; opened: any; pace: string }
    | { mode: 'add'; form: any; pace: string }
    | null = null

  function reopenDraft() {
    const draft = submitted
    if (!draft) return
    if (draft.mode === 'add') {
      addForm.value = draft.form
      addThresholdPaceInput.value = draft.pace
      showAddModal.value = true
      return
    }
    const index = accordionItems.value.findIndex(
      ({ content }) =>
        (content.id && content.id === draft.profile.id) ||
        (content.externalId && content.externalId === draft.profile.externalId)
    )
    if (index < 0) return
    editingIndex.value = index
    editForm.value = draft.form
    openedForm = draft.opened
    editThresholdPaceInput.value = draft.pace
  }

  defineExpose({ reopenDraft })

  function saveEdit(index: number) {
    const item = accordionItems.value[index]
    if (!item) return

    if (editThresholdPaceError.value) {
      toast.add({ title: editThresholdPaceError.value, color: 'error' })
      return
    }

    showEditErrors.value = true
    if (announceErrors(editErrors.value)) return

    // Find the original item in props.settings to update
    const modifiedItem = item.content
    const changes = changedFields(openedForm, zonesForSave(editForm.value, openedForm))
    // Map back to original array
    const newSettings = props.settings.map((s) => {
      // Match by ID if exists, or reference equality if simple object
      if (
        s === modifiedItem ||
        (s.id && s.id === modifiedItem.id) ||
        (s.externalId && s.externalId === modifiedItem.externalId)
      ) {
        return { ...s, ...changes }
      }
      return s
    })

    submitted = {
      mode: 'edit',
      profile: modifiedItem,
      form: editForm.value,
      opened: openedForm,
      pace: editThresholdPaceInput.value
    }
    emit('update:settings', newSettings)
    cancelEdit()
  }

  function deleteSport(index: number) {
    const item = accordionItems.value[index]
    if (!item) return

    const itemToDelete = item.content
    if (itemToDelete.isDefault) {
      alert(t.value('sports_error_delete_default'))
      return
    }

    if (confirm(t.value('sports_confirm_delete'))) {
      const newSettings = props.settings.filter(
        (s) =>
          s !== itemToDelete &&
          (!s.id || s.id !== itemToDelete.id) &&
          (!s.externalId || s.externalId !== itemToDelete.externalId)
      )
      submitted = null
      emit('update:settings', newSettings, itemToDelete.id)
    }
  }

  /**
   * The server keeps zones that went away with their threshold, and brings them back in the
   * athlete's own model when it is entered again. New ones from here would replace them.
   */
  function bringsBackZones(key: 'powerZones' | 'hrZones') {
    return (
      !openedForm[key]?.length &&
      !editForm.value[key]?.length &&
      Boolean(openedForm.zoneConfiguration?.clearedZones?.[key])
    )
  }

  function handleThresholdChange(type: 'power' | 'hr' | 'pace', mode: 'add' | 'edit') {
    if (mode === 'edit') {
      if (restoreOpenedZones(type)) return
      if (type !== 'pace' && bringsBackZones(type === 'hr' ? 'hrZones' : 'powerZones')) return
    }
    recalculateZones(type, mode)
  }

  /** Puts the zones back as they were once the thresholds are the ones the form was opened with. */
  function restoreOpenedZones(type: 'power' | 'hr' | 'pace') {
    const [zones, thresholds] = {
      power: ['powerZones', ['ftp']],
      hr: ['hrZones', ['lthr', 'maxHr']],
      pace: ['paceZones', ['thresholdPace']]
    }[type] as [string, string[]]
    const form = editForm.value
    if (!openedForm[zones]?.length) return false
    if (thresholds.some((key) => (form[key] || null) !== (openedForm[key] || null))) return false
    form[zones] = JSON.parse(JSON.stringify(openedForm[zones]))
    if (type === 'power' && form.ftp) generatedFtp.set(form, form.ftp)
    return true
  }

  function copySettings(targetIndex: number, sourceProfile: any) {
    const item = accordionItems.value[targetIndex]
    if (!item) return

    const targetProfile = item.content

    const copy = { ...targetProfile }

    // List of fields to copy (everything except identity and ID)
    const fieldsToCopy = [
      'ftp',
      'eFtp',
      'indoorFtp',
      'wPrime',
      'eWPrime',
      'pMax',
      'ePMax',
      'powerSpikeThreshold',
      'eftpMinDuration',
      'lthr',
      'maxHr',
      'restingHr',
      'hrLoadType',
      'thresholdPace',
      'paceZones',
      'warmupTime',
      'cooldownTime',
      'loadPreference',
      'targetPolicy',
      'targetFormatPolicy',
      'powerZones',
      'hrZones'
    ]

    fieldsToCopy.forEach((field) => {
      if (sourceProfile[field] !== undefined) {
        copy[field] = sourceProfile[field]
      }
    })
    startEdit(targetIndex, copy)
    openedForm = JSON.parse(JSON.stringify(targetProfile))

    toast.add({
      title: t.value('sports_toast_settings_copied_title'),
      description: t.value('sports_toast_settings_copied_desc', {
        name: profileLabel(sourceProfile) || t.value('sports_another_profile')
      }),
      color: 'primary'
    })
  }

  const getCopyOptions = (index: number) => {
    const item = accordionItems.value[index]
    if (!item) return []
    const currentItem = item.content
    const otherSports = props.settings.filter(
      (s) => s !== currentItem && (s.id !== currentItem.id || !s.id)
    )

    if (otherSports.length === 0) return []

    return [
      otherSports.map((s) => ({
        label: profileLabel(s),
        icon: isImplausibleThresholdPace(s)
          ? 'i-ph-warning-bold'
          : s.isDefault
            ? 'i-ph-globe-bold'
            : getIconForTypes(s.types),
        onSelect: () => copySettings(index, s)
      }))
    ]
  }

  function ensurePaceConfig(form: any) {
    if (!form.zoneConfiguration || typeof form.zoneConfiguration !== 'object') {
      form.zoneConfiguration = {}
    }
  }

  /** Until a unit is chosen for the sport, its paces follow the athlete's distance unit. */
  function getPaceUnitForForm(form: any): PaceDisplayUnit {
    return form?.zoneConfiguration?.paceDisplayUnit || defaultPaceUnit.value
  }

  // The zone columns are headed /km or /mi, so a bare 4.5 may be meant as minutes: only min:sec is
  // read here. Zones reach above and below the threshold, so they get more room than it does.
  function parsePaceZoneText(value: string, form: any): number | null {
    const speed = value.includes(':') ? parsePaceText(value, getPaceUnitForForm(form)) : null
    const max = maxThresholdPaceMps(form) * 1.5
    if (speed !== null && speed >= MIN_THRESHOLD_PACE_MPS / 2 && speed <= max) return speed

    if (value.trim()) toast.add({ title: t.value('sports_pace_zone_error'), color: 'error' })
    return null
  }

  function paceTextError(value: string, form: any): string | undefined {
    if (!value.trim()) return undefined
    const speed = parsePaceText(value, getPaceUnitForForm(form))
    if (speed === null) return t.value('sports_pace_error_format')
    const max = maxThresholdPaceMps(form)
    if (speed < MIN_THRESHOLD_PACE_MPS || speed > max) {
      if (value.includes(':')) {
        const unit = getPaceUnitForForm(form)
        return t.value('sports_pace_error_range_pace', {
          ...paceRangeText(MIN_THRESHOLD_PACE_MPS, max, unit),
          unit: formatPaceUnitSuffix(unit)
        })
      }
      return t.value('sports_pace_error_range', {
        min: formatNumber(MIN_THRESHOLD_PACE_MPS, 2, { trimZeros: true }),
        max: formatNumber(max, 2, { trimZeros: true })
      })
    }
    return undefined
  }

  // A value that was loaded and not retyped is left to the profile warning.
  function thresholdPaceError(input: string, form: any) {
    if (input === formatThresholdPaceForInput(form?.thresholdPace, getPaceUnitForForm(form))) {
      return undefined
    }
    return paceTextError(input, form)
  }

  const editThresholdPaceError = computed(() =>
    editingIndex.value === null
      ? undefined
      : thresholdPaceError(editThresholdPaceInput.value, editForm.value)
  )
  const addThresholdPaceError = computed(() =>
    thresholdPaceError(addThresholdPaceInput.value, addForm.value)
  )

  // Shown from the first attempt to save. A stored value that was not touched never stops the rest.
  const showEditErrors = ref(false)
  const showAddErrors = ref(false)
  type FieldErrors = Partial<Record<SportSettingField, string>>

  function rangeErrors(form: any, stored?: any): FieldErrors {
    const errors: FieldErrors = Object.fromEntries(
      impossibleSportSettings(form, stored).map((field) => {
        const { min, max, unit } = SPORT_SETTING_RANGES[field]
        const limits = { min: `${formatNumber(min)} ${unit}`, max: `${formatNumber(max)} ${unit}` }
        return [field, t.value('basic_error_range', limits)]
      })
    )
    if (isLthrAboveMaxHr(form, stored)) errors.lthr ??= tServer.value('lthr_above_max_hr')
    return errors
  }

  const editErrors = computed(() =>
    showEditErrors.value ? rangeErrors(editForm.value, openedForm) : {}
  )
  const addErrors = computed(() => (showAddErrors.value ? rangeErrors(addForm.value) : {}))

  function announceErrors(errors: FieldErrors) {
    const count = Object.keys(errors).length
    if (count > 0) toast.add({ title: t.value('sports_error_values'), color: 'error' })
    return count > 0
  }

  function formatSecondsAsPace(totalSeconds: number) {
    if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return '-'
    const mins = Math.floor(totalSeconds / 60)
    const secs = Math.round(totalSeconds % 60)
    const normalizedMins = secs === 60 ? mins + 1 : mins
    const normalizedSecs = secs === 60 ? 0 : secs
    return `${normalizedMins}:${String(normalizedSecs).padStart(2, '0')}`
  }

  function formatThresholdPaceForInput(
    metersPerSecond: number | null | undefined,
    unit: PaceDisplayUnit
  ) {
    if (!metersPerSecond || metersPerSecond <= 0) return ''
    const totalSeconds = paceUnitDistanceMeters(unit) / metersPerSecond
    return formatSecondsAsPace(totalSeconds)
  }

  function formatThresholdPaceDisplay(sport: any) {
    const mps = Number(sport?.thresholdPace || 0)
    if (!mps) return '-'

    const unit = getPaceUnitForForm(sport)
    return `${formatThresholdPaceForInput(mps, unit)}${formatPaceUnitSuffix(unit)}`
  }

  function formatPaceUnitSuffix(unit: PaceDisplayUnit) {
    const suffixMap: Record<PaceDisplayUnit, string> = {
      PER_KM: '/km',
      PER_MILE: '/mi',
      PER_500M: '/500m',
      PER_250M: '/250m'
    }

    return suffixMap[unit] || '/km'
  }

  function formatPaceZoneRangeDisplay(sport: any, zone: any) {
    const unit = getPaceUnitForForm(sport)
    const open = openPaceZoneEnd(zone)
    if (open) {
      const pace = `${formatThresholdPaceForInput(open.mps, unit)}${formatPaceUnitSuffix(unit)}`
      return t.value(`sports_pace_zone_${open.side}`, { pace })
    }

    const minMps = Number(zone?.min || 0)
    const maxMps = Number(zone?.max || 0)
    if (!minMps || !maxMps) return '-'

    const start = formatThresholdPaceForInput(minMps, unit)
    const end = formatThresholdPaceForInput(maxMps, unit)
    return `${start}-${end}${formatPaceUnitSuffix(unit)}`
  }

  function onThresholdPaceInputChange(mode: 'add' | 'edit', value: string) {
    const form = mode === 'add' ? addForm.value : editForm.value
    const text = String(value ?? '')

    if (mode === 'add') addThresholdPaceInput.value = text
    else editThresholdPaceInput.value = text

    // Only an emptied field clears the threshold; text that is rejected keeps the last value.
    const previous = form.thresholdPace
    if (!text.trim()) form.thresholdPace = null
    else if (!paceTextError(text, form)) {
      form.thresholdPace = Number(parsePaceText(text, getPaceUnitForForm(form))!.toFixed(3))
    }
    followThresholdPace(form, previous)
  }

  /** Zones calculated here follow a corrected pace; those the athlete changed stay. */
  function followThresholdPace(form: any, previous: number | null | undefined) {
    const from = generatedPace.get(form) ?? previous
    if (!from || !form.thresholdPace || form.thresholdPace === from) return
    const old = buildPaceZonesFromThreshold(from)
    const isCalculated =
      form.paceZones?.length === old.length &&
      old.every(
        (zone, i) => zone.min === form.paceZones[i].min && zone.max === form.paceZones[i].max
      )
    if (!isCalculated) return
    generatedPace.set(form, form.thresholdPace)
    form.paceZones = buildPaceZonesFromThreshold(form.thresholdPace).map((zone, i) => ({
      ...zone,
      name: form.paceZones[i].name
    }))
    generatedZones.set(form.paceZones, JSON.stringify(form.paceZones))
  }

  function onThresholdPaceUnitChange(mode: 'add' | 'edit', unit: PaceDisplayUnit) {
    const form = mode === 'add' ? addForm.value : editForm.value
    ensurePaceConfig(form)
    form.zoneConfiguration.paceDisplayUnit = unit

    const formatted = formatThresholdPaceForInput(form.thresholdPace, unit)
    if (mode === 'add') addThresholdPaceInput.value = formatted
    else editThresholdPaceInput.value = formatted
  }

  function recalculateZones(type: 'power' | 'hr' | 'pace', mode: 'add' | 'edit') {
    const form = mode === 'add' ? addForm.value : editForm.value

    if (type === 'power') {
      if (form.ftp) {
        generatedFtp.set(form, form.ftp)
        form.powerZones = buildPowerZonesFromFtp(form.ftp)
      } else {
        const previous = generatedFtp.get(form)
        if (previous) {
          const calculated = buildPowerZonesFromFtp(previous)
          if (
            form.powerZones?.length === calculated.length &&
            calculated.every(
              (zone, i) =>
                zone.min === form.powerZones[i].min && zone.max === form.powerZones[i].max
            )
          )
            form.powerZones = []
        }
      }
    }

    if (type === 'hr' && (form.lthr || form.maxHr)) {
      form.hrZones = buildHrZonesFromThreshold(form.lthr, form.maxHr)
      generatedZones.set(form.hrZones, JSON.stringify(form.hrZones))
    }

    if (type === 'pace' && form.thresholdPace) {
      generatedPace.set(form, form.thresholdPace)
      form.paceZones = buildPaceZonesFromThreshold(form.thresholdPace)
      generatedZones.set(form.paceZones, JSON.stringify(form.paceZones))
    }
  }

  function addSport() {
    if (!addForm.value.types.length) return

    if (addThresholdPaceError.value) {
      toast.add({ title: addThresholdPaceError.value, color: 'error' })
      return
    }

    showAddErrors.value = true
    if (announceErrors(addErrors.value)) return
    showAddErrors.value = false

    const newSport = {
      ...zonesForSave(addForm.value),
      name: addForm.value.name || addForm.value.types.join(', '),
      externalId: `manual_${Date.now()}`,
      source: 'manual'
    }

    const newSettings = [...props.settings, newSport]
    submitted = { mode: 'add', form: addForm.value, pace: addThresholdPaceInput.value }
    emit('update:settings', newSettings)

    // Reset
    showAddModal.value = false
    addForm.value = {
      name: '',
      types: [],
      ftp: null,
      eFtp: null,
      indoorFtp: null,
      wPrime: null,
      eWPrime: null,
      pMax: null,
      ePMax: null,
      powerSpikeThreshold: 30,
      eftpMinDuration: 300,
      lthr: null,
      maxHr: null,
      restingHr: null,
      hrLoadType: 'HRSS',
      thresholdPace: null,
      paceZones: [],
      zoneConfiguration: {},
      warmupTime: 10,
      cooldownTime: 10,
      loadPreference: 'HR_PACE_POWER',
      targetPolicy: {
        primaryMetric: 'heartRate',
        strictPrimary: true,
        allowMixedTargetsPerStep: false,
        defaultTargetStyle: 'range',
        preferRangesForSteady: true
      },
      targetFormatPolicy: {
        heartRate: { mode: 'percentLthr', preferRange: true },
        power: { mode: 'percentFtp', preferRange: true },
        pace: { mode: 'percentPace', preferRange: true },
        cadence: { mode: 'rpm' }
      },
      powerZones: [],
      hrZones: []
    }
  }

  function getIconForTypes(types: string[]) {
    return types[0] ? getWorkoutIcon(types[0]) : 'i-ph-sliders-horizontal-bold'
  }

  function derivePrimaryMetric(loadPreference?: string): string {
    if (!loadPreference) return 'heartRate'
    const first = loadPreference.split('_')[0]?.toUpperCase()
    if (first === 'HR') return 'heartRate'
    if (first === 'PACE') return 'pace'
    if (first === 'RPE') return 'rpe'
    if (first === 'POWER') return 'power'
    return 'heartRate'
  }

  function metricToLoadPreferenceToken(metric?: string): string {
    if (metric === 'heartRate') return 'HR'
    if (metric === 'pace') return 'PACE'
    if (metric === 'rpe') return 'RPE'
    return 'POWER'
  }

  function movePrimaryMetricToFront(
    loadPreference: string | undefined,
    primaryMetric?: string
  ): string {
    const preferred = metricToLoadPreferenceToken(primaryMetric)
    const tokens = String(loadPreference || 'HR_PACE_POWER')
      .split('_')
      .map((token) => token.trim().toUpperCase())
      .filter((token) => ['POWER', 'HR', 'PACE', 'RPE'].includes(token))

    const ordered: string[] = [preferred]
    for (const token of tokens) {
      if (!ordered.includes(token)) ordered.push(token)
    }
    for (const token of ['HR', 'PACE', 'POWER']) {
      if (!ordered.includes(token)) ordered.push(token)
    }

    return ordered.join('_')
  }

  function syncTargetingPolicy(form: any, changed: 'loadPreference' | 'primaryMetric') {
    if (!form) return
    if (!form.targetPolicy || typeof form.targetPolicy !== 'object') {
      form.targetPolicy = {}
    }

    if (changed === 'loadPreference') {
      form.targetPolicy.primaryMetric = derivePrimaryMetric(form.loadPreference)
      // The server takes the stored order over the preference, so the order changes with it
      const chosen = String(form.loadPreference).split('_').map(derivePrimaryMetric)
      form.targetPolicy.fallbackOrder = [
        ...new Set([...chosen, 'heartRate', 'pace', 'power', 'rpe'])
      ]
      return
    }

    form.loadPreference = movePrimaryMetricToFront(
      form.loadPreference,
      form.targetPolicy.primaryMetric
    )
  }

  function formatMetricTarget(metric?: string): string {
    if (metric === 'heartRate') return t.value('sports_metric_heart_rate')
    if (metric === 'power') return t.value('sports_metric_power')
    if (metric === 'pace') return t.value('sports_metric_pace')
    if (metric === 'rpe') return 'RPE'
    return t.value('sports_metric_power')
  }

  function formatLoadPreference(preference?: string): string {
    if (!preference) return '-'
    const metrics: Record<string, string> = { HR: 'heartRate', PACE: 'pace', POWER: 'power' }
    return preference
      .split('_')
      .map((code) => formatMetricTarget(metrics[code]))
      .join(', ')
  }

  function formatTargetStyle(style?: string): string {
    return style === 'value' ? t.value('sports_style_value') : t.value('sports_style_range')
  }

  function formatTargetFormat(kind: 'hr' | 'power' | 'pace' | 'cadence', mode?: string): string {
    if (kind === 'hr') {
      if (mode === 'percentMaxHr') return t.value('sports_format_max_hr')
      if (mode === 'zone') return t.value('sports_format_zone')
      if (mode === 'bpm') return 'bpm'
      return '% LTHR'
    }
    if (kind === 'power') {
      if (mode === 'zone') return t.value('sports_format_zone')
      if (mode === 'watts') return t.value('sports_format_watts')
      return '% FTP'
    }
    if (kind === 'pace') {
      if (mode === 'zone') return t.value('sports_format_zone')
      if (mode === 'absolutePace') return t.value('sports_format_absolute_pace')
      return t.value('sports_format_pace_pct')
    }
    if (mode === 'none') return t.value('sports_format_none')
    if (mode === 'rpmRange') return t.value('sports_format_rpm_range')
    return 'rpm'
  }

  const labelled = (values: string[], label: (value: string) => string) =>
    values.map((value) => ({ value, label: label(value) }))
  const loadPreferenceItems = computed(() => labelled(LOAD_PREFERENCES, formatLoadPreference))
  const targetMetricItems = computed(() => labelled(TARGET_METRICS, formatMetricTarget))
  const targetStyleItems = computed(() => labelled(TARGET_STYLES, formatTargetStyle))
  const hrFormatItems = computed(() =>
    labelled(HR_TARGET_FORMATS, (mode) => formatTargetFormat('hr', mode))
  )
  const powerFormatItems = computed(() =>
    labelled(POWER_TARGET_FORMATS, (mode) => formatTargetFormat('power', mode))
  )
  const paceFormatItems = computed(() =>
    labelled(PACE_TARGET_FORMATS, (mode) => formatTargetFormat('pace', mode))
  )
  const cadenceFormatItems = computed(() =>
    labelled(CADENCE_TARGET_FORMATS, (mode) => formatTargetFormat('cadence', mode))
  )

  function formatDetectedMetricValue(metric: string, value: number | null | undefined) {
    if (value === null || value === undefined) return '-'
    if (metric === 'ftp') return `${formatNumber(value)} W`
    if (metric === 'lthr' || metric === 'maxHr') return `${Math.round(value)} bpm`
    if (metric === 'thresholdPace') {
      const detectUnit =
        (workoutDetectionResult.value?.sportSetting?.paceDisplayUnit as PaceDisplayUnit) ||
        defaultPaceUnit.value
      const suffixMap: Record<PaceDisplayUnit, string> = {
        PER_KM: '/km',
        PER_MILE: '/mi',
        PER_500M: '/500m',
        PER_250M: '/250m'
      }
      return `${formatThresholdPaceForInput(value, detectUnit)}${suffixMap[detectUnit] || '/km'}`
    }
    return String(value)
  }

  function canApplyDetection(metric: 'ftp' | 'lthr' | 'maxHr' | 'thresholdPace') {
    return Boolean(workoutDetectionResult.value?.detections?.[metric]?.detected)
  }

  function formatDetectedDelta(metric: 'ftp' | 'lthr' | 'maxHr' | 'thresholdPace') {
    const d = workoutDetectionResult.value?.detections?.[metric]
    if (!d) return t.value('sports_detect_no_data')

    if (!d.available) return d.reason || t.value('sports_detect_not_found')

    const oldText = formatDetectedMetricValue(metric, d.oldValue)
    const newText = formatDetectedMetricValue(metric, d.newValue)
    const confidence =
      typeof d.confidence === 'number'
        ? ` ${t.value('sports_detect_confidence', { percent: Math.round(d.confidence * 100) })}`
        : ''

    if (!d.detected) {
      if (d.reason) return d.reason
      return `${t.value('sports_detect_no_improvement', { oldValue: oldText, newValue: newText })}${confidence}`
    }

    return `${oldText} -> ${newText}${confidence}`
  }

  async function detectFromWorkouts(sport: any) {
    if (!sport?.id) {
      toast.add({
        title: t.value('sports_toast_save_first_title'),
        description: t.value('sports_toast_save_first_desc'),
        color: 'warning'
      })
      return
    }

    detectingSportId.value = sport.id
    try {
      const result: any = await $fetch<any, string & {}>(
        `/api/profile/sport-settings/${sport.id}/detect-from-workouts`,
        {
          method: 'POST'
        }
      )

      workoutDetectionResult.value = result
      workoutDetectApply.value = {
        ftp: Boolean(result?.detections?.ftp?.detected),
        lthr: Boolean(result?.detections?.lthr?.detected),
        maxHr: Boolean(result?.detections?.maxHr?.detected),
        thresholdPace: Boolean(result?.detections?.thresholdPace?.detected),
        recalculatePowerZones: true,
        recalculateHrZones: true
      }
      showWorkoutDetectModal.value = true

      if (!result?.detectedAny) {
        toast.add({
          title: t.value('sports_toast_no_updates_title'),
          description: t.value('sports_toast_no_updates_desc'),
          color: 'neutral'
        })
      }
    } catch (error: any) {
      toast.add({
        title: t.value('sports_toast_detect_failed_title'),
        description: error.message || t.value('sports_toast_detect_failed_desc'),
        color: 'error'
      })
    } finally {
      detectingSportId.value = null
    }
  }

  function applyWorkoutDetection() {
    const result = workoutDetectionResult.value
    if (!result?.sportSetting?.id) return

    const detections = result.detections || {}
    let appliedAny = false

    const newSettings = props.settings.map((setting) => {
      if (setting.id !== result.sportSetting.id) return setting

      const updated = { ...setting }

      if (workoutDetectApply.value.ftp && detections.ftp?.detected && detections.ftp?.newValue) {
        updated.ftp = detections.ftp.newValue
        appliedAny = true
      }
      if (workoutDetectApply.value.lthr && detections.lthr?.detected && detections.lthr?.newValue) {
        updated.lthr = detections.lthr.newValue
        appliedAny = true
      }
      if (
        workoutDetectApply.value.maxHr &&
        detections.maxHr?.detected &&
        detections.maxHr?.newValue
      ) {
        updated.maxHr = detections.maxHr.newValue
        appliedAny = true
      }
      if (
        workoutDetectApply.value.thresholdPace &&
        detections.thresholdPace?.detected &&
        detections.thresholdPace?.newValue
      ) {
        updated.thresholdPace = detections.thresholdPace.newValue
        appliedAny = true
      }

      if (workoutDetectApply.value.recalculatePowerZones && updated.ftp) {
        updated.powerZones = buildPowerZonesFromFtp(updated.ftp)
      }
      if (workoutDetectApply.value.recalculateHrZones && (updated.lthr || updated.maxHr)) {
        updated.hrZones = buildHrZonesFromThreshold(updated.lthr, updated.maxHr)
      }

      return updated
    })

    if (!appliedAny) {
      toast.add({
        title: t.value('sports_toast_nothing_title'),
        description: t.value('sports_toast_nothing_desc'),
        color: 'warning'
      })
      return
    }

    submitted = null
    emit('update:settings', newSettings)
    showWorkoutDetectModal.value = false
    toast.add({
      title: t.value('sports_toast_applied_title'),
      description: t.value('sports_toast_applied_desc'),
      color: 'success'
    })
  }

  async function autodetectProfile() {
    autodetecting.value = true
    try {
      const response: any = await $fetch<any, string & {}>('/api/profile/autodetect', {
        method: 'POST',
        query: { weightUnit: 'kg' }
      })

      if (
        response.success &&
        response.diff &&
        response.diff.sportSettings &&
        response.diff.sportSettings.length > 0
      ) {
        pendingDiffs.value = response.diff
        pendingDetectedProfile.value = response.detected
        showConfirmModal.value = true
      } else if (response.success && Object.keys(response.diff).length > 0) {
        // Detected changes in basic settings but not sport settings
        // Notify user to check Basic Settings tab
        toast.add({
          title: t.value('sports_toast_autodetect_basic_title'),
          description: t.value('sports_toast_autodetect_basic_desc'),
          color: 'primary',
          actions: [
            {
              label: t.value('sports_toast_autodetect_basic_action'),
              onClick: () => emit('autodetect', null) // Signal parent to maybe switch tab? Or just let user do it
            }
          ]
        })
      } else {
        toast.add({
          title: t.value('sports_toast_autodetect_none_title'),
          description: response.message || t.value('sports_toast_autodetect_none_desc'),
          color: 'neutral'
        })
      }
    } catch (error: any) {
      toast.add({
        title: t.value('sports_toast_autodetect_failed_title'),
        description: t.value('sports_toast_autodetect_failed_desc'),
        color: 'error'
      })
    } finally {
      autodetecting.value = false
    }
  }

  function confirmAutodetect() {
    if (pendingDetectedProfile.value.sportSettings) {
      // Merge detected sport settings into current settings
      // We need to be careful: are we replacing or merging?
      // The logic in autodetect.post.ts returns the *changes*.
      // But typically we might just want to replace the list or update specific items.

      // Actually, autodetect logic on parent 'handleAutodetect' does:
      // if (updatedProfile.sportSettings) sportSettings.value = updatedProfile.sportSettings
      // So we should emit the FULL detected profile if possible, OR just the changes.
      // Parent handleAutodetect expects 'updatedProfile' object.

      // We emit 'autodetect' event which parent listens to
      // Only the sports: the confirmation shows nothing else of what was detected
      emit('autodetect', { sportSettings: pendingDetectedProfile.value.sportSettings })
    }

    showConfirmModal.value = false
  }

  // Last, because it opens the form at once, which reads the state above
  watch(
    () => [props.settings?.length, props.focusSection, props.focusRequestId] as const,
    ([length, section]) => {
      if (!section || !section.startsWith('sport-') || !length) return
      focusSportSection(section)
    },
    { immediate: true }
  )
</script>

<style scoped>
  .animate-fade-in {
    animation: fadeIn 0.2s ease-in-out;
  }

  @keyframes fadeIn {
    from {
      opacity: 0;
      transform: translateY(5px);
    }
    to {
      opacity: 1;
      transform: translateY(0);
    }
  }
</style>
