<template>
  <UModal
    v-model:open="isOpen"
    :title="t('search_modal_title')"
    :ui="{
      content: 'z-[9999]',
      overlay: 'z-[9998]'
    }"
    :description="t('search_modal_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <!-- Search mode tabs -->
        <UTabs
          v-model="searchMode"
          :items="[
            { label: t('search_tab_keyword'), value: 'keyword' },
            { label: t('search_tab_barcode'), value: 'barcode' }
          ]"
          :content="false"
          size="sm"
        />

        <!-- Keyword search input -->
        <div v-if="searchMode === 'keyword'" class="space-y-2">
          <UInput
            v-model="searchQuery"
            :aria-label="t('search_placeholder')"
            :placeholder="t('search_placeholder')"
            icon="i-ph-magnifying-glass-bold"
            class="w-full"
            :loading="loading"
          />
        </div>

        <!-- Barcode lookup input -->
        <div v-else class="flex gap-2">
          <UInput
            v-model="barcodeQuery"
            :aria-label="t('barcode_placeholder')"
            :placeholder="t('barcode_placeholder')"
            icon="i-ph-qr-code-bold"
            class="flex-1"
            :loading="loading"
            @keyup.enter="performBarcodeLookup"
          />
          <UButton color="primary" :loading="loading" @click="performBarcodeLookup">
            {{ t('barcode_lookup') }}
          </UButton>
        </div>

        <!-- Error / Warning Alert -->
        <div
          v-if="errorMessage"
          class="p-3 text-sm rounded-lg bg-error/5 text-error flex items-center gap-2"
        >
          <UIcon name="i-ph-warning-bold" class="w-4 h-4 shrink-0" />
          <span>{{ errorMessage }}</span>
        </div>

        <!-- Search Results List -->
        <div v-if="items.length > 0" class="-mx-2 max-h-72 divide-y divide-default overflow-y-auto">
          <div
            v-for="item in items"
            :key="item.barcode || item.external_key || item.name"
            v-press
            :aria-pressed="selectedItem === item"
            class="flex cursor-pointer flex-col justify-between gap-x-4 gap-y-1 px-2 py-3 transition-colors sm:flex-row sm:items-center"
            :class="selectedItem === item ? 'bg-primary/10' : 'hover:bg-muted'"
            @click="selectItem(item)"
          >
            <div>
              <p class="text-sm font-medium text-highlighted">
                {{ item.name }}
                <span v-if="item.brand" class="font-normal text-muted">{{ item.brand }}</span>
              </p>
              <p v-if="item.serving_description" class="text-xs text-muted mt-0.5">
                {{ t('serving', { serving: item.serving_description }) }}
              </p>
            </div>
            <div class="shrink-0 text-xs tabular-nums text-muted sm:text-right">
              <p>
                <span class="text-sm font-medium text-highlighted">
                  {{ formatNumber(item.nutrients_per_100g.calories_kcal) }} kcal
                </span>
                / 100 g
              </p>
              <p>
                {{
                  t('item_macros', {
                    carbs: item.nutrients_per_100g.carbs_g,
                    protein: item.nutrients_per_100g.protein_g
                  })
                }}
              </p>
            </div>
          </div>
        </div>

        <div
          v-else-if="
            !loading &&
            (searchMode === 'keyword' ? searchQuery.trim().length >= 2 : hasSearchedBarcode)
          "
          class="p-6 text-center text-sm text-muted"
        >
          {{ t('search_empty') }}
        </div>

        <!-- Portion Size Calculator -->
        <div v-if="selectedItem" class="space-y-3 rounded-lg bg-muted p-4">
          <div class="flex items-center justify-between">
            <h4 class="text-sm font-semibold text-highlighted">
              {{ t('portion_calculator') }}
            </h4>
            <span class="text-xs font-medium text-muted">
              {{ selectedItem.name }}
            </span>
          </div>

          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <UFormField
              :label="t('portion_size')"
              :error="hasPortion ? undefined : t('amount_positive')"
            >
              <UInput v-model.number="portionGrams" type="number" min="1" step="5" class="w-full" />
            </UFormField>

            <div class="flex items-end gap-1 pb-0.5">
              <UButton
                v-if="selectedItem.serving_size_g"
                size="xs"
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    portionGrams = selectedItem.serving_size_g
                  }
                "
              >
                {{ t('one_serving', { grams: selectedItem.serving_size_g }) }}
              </UButton>
              <UButton
                size="xs"
                color="neutral"
                variant="outline"
                @click="
                  () => {
                    portionGrams = 100
                  }
                "
              >
                100 g
              </UButton>
            </div>
          </div>

          <!-- Calculated Macros Summary -->
          <div class="grid grid-cols-4 gap-2 text-center pt-2 border-t border-default">
            <div>
              <div class="text-xs text-muted font-medium">
                {{ t('history_table_calories') }}
              </div>
              <div class="text-base font-semibold text-highlighted">
                {{ formatNumber(calculatedPortion.calories) }}
              </div>
            </div>
            <div>
              <div class="text-xs text-muted font-medium">
                {{ t('history_table_carbs') }}
              </div>
              <div class="text-base font-semibold text-highlighted">
                {{ formatNumber(calculatedPortion.carbs_g, 1, { trimZeros: true }) }} g
              </div>
            </div>
            <div>
              <div class="text-xs text-muted font-medium">
                {{ t('history_table_protein') }}
              </div>
              <div class="text-base font-semibold text-highlighted">
                {{ formatNumber(calculatedPortion.protein_g, 1, { trimZeros: true }) }} g
              </div>
            </div>
            <div>
              <div class="text-xs text-muted font-medium">
                {{ t('history_table_fat') }}
              </div>
              <div class="text-base font-semibold text-highlighted">
                {{ formatNumber(calculatedPortion.fat_g, 1, { trimZeros: true }) }} g
              </div>
            </div>
          </div>
        </div>
      </div>
    </template>

    <template #footer>
      <UButton
        color="neutral"
        variant="outline"
        @click="
          () => {
            isOpen = false
          }
        "
      >
        {{ $t({ key: 'library_cancel', ns: 'common' }) }}
      </UButton>
      <UButton
        color="primary"
        icon="i-ph-plus-bold"
        :disabled="!selectedItem || !hasPortion"
        @click="confirmSelection"
      >
        {{ t('use_food_item') }}
      </UButton>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { namesPlainWater } from '#shared/plain-water'
  import { ref, computed, watch } from 'vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('nutrition')

  export interface FoodItemPayload {
    name: string
    brand?: string
    barcode?: string
    amount: number
    unit: string
    calories: number
    carbs: number
    protein: number
    fat: number
    fiber?: number
    sugar?: number
  }

  const isOpen = defineModel<boolean>('open', { default: false })
  const emit = defineEmits<{
    (e: 'select-food', payload: FoodItemPayload): void
  }>()

  const searchMode = ref<'keyword' | 'barcode'>('keyword')
  const searchQuery = ref('')
  const barcodeQuery = ref('')
  const loading = ref(false)
  const errorMessage = ref('')
  const hasSearchedBarcode = ref(false)

  const items = ref<any[]>([])
  const selectedItem = ref<any | null>(null)
  const portionGrams = ref<number>(100)
  const hasPortion = computed(() => Number(portionGrams.value) > 0)

  let debounceTimer: ReturnType<typeof setTimeout> | null = null
  // Only the response to the newest search or lookup may touch results and selection
  let latestRequest = 0

  /** Drops what was found for another input, also answers that are still on the way. */
  function clearResults() {
    if (debounceTimer) clearTimeout(debounceTimer)
    latestRequest++
    items.value = []
    selectedItem.value = null
    errorMessage.value = ''
    hasSearchedBarcode.value = false
    loading.value = false
  }

  function searchKeyword() {
    clearResults()
    const query = searchQuery.value?.trim() ?? ''
    if (query.length < 2) return
    const requestId = latestRequest
    loading.value = true

    debounceTimer = setTimeout(async () => {
      try {
        const res = await $fetch<any, string & {}>('/api/nutrition/search', {
          params: { q: query, limit: 10 }
        })
        if (requestId !== latestRequest) return
        items.value = res.items || []
        if (items.value.length > 0) selectItem(items.value[0])
      } catch (err: any) {
        if (requestId !== latestRequest) return
        console.error('Failed to search food database:', err)
        errorMessage.value = serverError(err) || t.value('search_error')
      } finally {
        if (requestId === latestRequest) loading.value = false
      }
    }, 300)
  }

  watch(searchQuery, () => {
    if (searchMode.value === 'keyword') searchKeyword()
  })
  // In the same tick as the change, so that a lookup started right after it is not dropped.
  watch(
    searchMode,
    (mode) => {
      if (mode === 'keyword') searchKeyword()
      else clearResults()
    },
    { flush: 'sync' }
  )
  watch(
    barcodeQuery,
    () => {
      if (searchMode.value === 'barcode') clearResults()
    },
    { flush: 'sync' }
  )

  async function performBarcodeLookup() {
    if (!barcodeQuery.value || !barcodeQuery.value.trim()) return
    if (debounceTimer) clearTimeout(debounceTimer)
    const requestId = ++latestRequest
    errorMessage.value = ''
    loading.value = true
    hasSearchedBarcode.value = true

    try {
      const res = await $fetch<any, string & {}>(
        `/api/nutrition/barcode/${encodeURIComponent(barcodeQuery.value.trim())}`
      )
      if (requestId !== latestRequest) return
      if (res && res.item) {
        items.value = [res.item]
        selectItem(res.item)
      } else {
        items.value = []
        selectedItem.value = null
        errorMessage.value = t.value('barcode_no_item', { barcode: barcodeQuery.value })
      }
    } catch (err: any) {
      if (requestId !== latestRequest) return
      items.value = []
      selectedItem.value = null
      errorMessage.value =
        serverError(err) || t.value('barcode_not_found', { barcode: barcodeQuery.value })
    } finally {
      if (requestId === latestRequest) loading.value = false
    }
  }

  function selectItem(item: any) {
    selectedItem.value = item
    portionGrams.value = item.serving_size_g || 100
  }

  const calculatedPortion = computed(() => {
    if (!selectedItem.value) {
      return { calories: 0, carbs_g: 0, protein_g: 0, fat_g: 0 }
    }

    const factor = hasPortion.value ? portionGrams.value / 100 : 0
    const n = selectedItem.value.nutrients_per_100g || {}

    const round1 = (val?: number) => (val !== undefined ? Math.round(val * factor * 10) / 10 : 0)

    return {
      calories: Math.round((n.calories_kcal || 0) * factor),
      carbs_g: round1(n.carbs_g),
      protein_g: round1(n.protein_g),
      fat_g: round1(n.fat_g),
      fiber_g: round1(n.fiber_g),
      sugar_g: round1(n.sugar_g)
    }
  })

  /** Plain water, and what the food database files as a beverage. */
  function isDrink(item: any) {
    const n = item.nutrients_per_100g || {}
    const isEmpty = !n.calories_kcal && !n.protein_g && !n.carbs_g && !n.fat_g
    return (
      (isEmpty && namesPlainWater(String(item.name))) ||
      Boolean(
        item.categories?.some((category: string) =>
          /^([a-z]{2}:)?(beverages|drinks|waters)$/i.test(String(category).trim())
        )
      )
    )
  }

  function confirmSelection() {
    if (!selectedItem.value || !hasPortion.value) return

    const displayName = selectedItem.value.brand
      ? `${selectedItem.value.brand} ${selectedItem.value.name}`
      : selectedItem.value.name

    const payload: FoodItemPayload = {
      name: displayName,
      brand: selectedItem.value.brand,
      barcode: selectedItem.value.barcode,
      amount: portionGrams.value,
      // A drink counts as fluid by its volume: a gram of it is a millilitre
      unit: isDrink(selectedItem.value) ? 'ml' : 'g',
      calories: calculatedPortion.value.calories,
      carbs: calculatedPortion.value.carbs_g,
      protein: calculatedPortion.value.protein_g,
      fat: calculatedPortion.value.fat_g,
      fiber: calculatedPortion.value.fiber_g,
      sugar: calculatedPortion.value.sugar_g
    }

    emit('select-food', payload)
    isOpen.value = false
  }
</script>
