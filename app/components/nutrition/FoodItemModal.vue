<template>
  <UModal
    v-model:open="isOpen"
    :title="isEditing ? t('food_edit_title') : t('food_add_title')"
    :description="isEditing ? t('food_modal_desc') : t('food_add_desc')"
  >
    <template #body>
      <UForm :id="formId" :schema="schema" :state="state" class="space-y-4" @submit="onSubmit">
        <UFormField :label="t('field_meal_type')" name="mealType">
          <USelect
            v-model="state.mealType"
            :items="mealTypes"
            class="w-full"
            @update:model-value="mealChosen = true"
          />
        </UFormField>

        <div class="flex flex-col gap-2 sm:flex-row sm:items-end">
          <UFormField :label="t('field_food_name')" name="name" class="flex-1">
            <UInput v-model="state.name" :placeholder="t('food_name_placeholder')" class="w-full" />
          </UFormField>
          <UButton
            color="neutral"
            variant="outline"
            icon="i-ph-magnifying-glass-bold"
            class="justify-center sm:mb-0.5"
            @click="
              () => {
                isSearchModalOpen = true
              }
            "
          >
            {{ t('search_db') }}
          </UButton>
        </div>

        <UFormField :label="t('field_absorption')" name="absorptionType">
          <USelect
            v-model="state.absorptionType"
            :items="absorptionTypes"
            class="w-full"
            :placeholder="t('absorption_placeholder')"
          />
        </UFormField>

        <div class="grid grid-cols-2 gap-4">
          <UFormField :label="t('field_amount')" name="amount">
            <UInput v-model="state.amount" type="number" step="0.1" class="w-full" />
          </UFormField>
          <UFormField :label="t('field_unit')" name="unit">
            <UInput v-model="unitText" :placeholder="t('unit_placeholder')" class="w-full" />
          </UFormField>
        </div>

        <p v-if="nutrientsUnscaled" role="status" class="text-sm text-warning">
          {{ t('food_nutrients_unscaled') }}
        </p>

        <div class="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <UFormField :label="t('history_table_calories')" name="calories">
            <UInput v-model="state.calories" type="number" class="w-full" />
          </UFormField>
          <UFormField :label="t('field_carbs_g')" name="carbs">
            <UInput v-model="state.carbs" type="number" class="w-full" />
          </UFormField>
          <UFormField :label="t('field_protein_g')" name="protein">
            <UInput v-model="state.protein" type="number" class="w-full" />
          </UFormField>
          <UFormField :label="t('field_fat_g')" name="fat">
            <UInput v-model="state.fat" type="number" class="w-full" />
          </UFormField>
        </div>

        <UFormField :label="t('field_time')" name="logged_at">
          <UInput v-model="state.logged_at" type="time" class="w-full" />
        </UFormField>
      </UForm>
    </template>

    <template #footer>
      <UButton
        v-if="isEditing"
        color="error"
        variant="soft"
        icon="i-ph-trash-bold"
        class="me-auto"
        @click="
          () => {
            void onDelete()
          }
        "
      >
        {{ $t({ key: 'a11y_delete', ns: 'common' }) }}
      </UButton>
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
      <UButton type="submit" :form="formId" color="primary" :loading="loading">
        {{ isEditing ? t('save_changes') : t('add_item') }}
      </UButton>
    </template>
  </UModal>

  <NutritionFoodSearchModal
    v-model:open="isSearchModalOpen"
    @select-food="handleSelectFoodFromSearch"
  />
</template>

<script setup lang="ts">
  import { isKnownClockZone, parseLocalClockTime } from '#shared/clock-time'
  import { useTranslate } from '@tolgee/vue'
  import { z } from 'zod'
  import { ABSORPTION_PROFILES, normalizeAbsorptionType } from '~/utils/nutrition-absorption'
  import { portionFactor, portionOf, scaleNutrient } from '#shared/food-portion'
  import type { FoodItemPayload } from './FoodSearchModal.vue'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('nutrition')

  const props = defineProps<{
    nutritionId?: string
    date: string
    initialData?: any
    mode?: 'add' | 'edit'
  }>()

  const emit = defineEmits(['updated'])

  const isOpen = defineModel<boolean>('open', { default: false })
  const isSearchModalOpen = ref(false)
  const loading = ref(false)
  const formId = useId()

  function handleSelectFoodFromSearch(food: FoodItemPayload) {
    state.value.name = food.name
    state.value.amount = food.amount
    state.value.unit = food.unit
    state.value.calories = food.calories
    state.value.carbs = food.carbs
    state.value.protein = food.protein
    state.value.fat = food.fat
    state.value.fiber = food.fiber
    state.value.sugar = food.sugar
    // The fluid belonged to the food that was there before
    delete state.value.water_ml
    state.value.absorptionType = 'BALANCED'
    replaced.value = true
    portionBase = { ...state.value }
    filledIn = {}
  }

  const nutrientsUnscaled = ref(false)
  const PORTION_FIELDS = ['calories', 'carbs', 'protein', 'fat']
  // The food as it was opened or picked, and the nutrients the form filled in for its amount
  let portionBase: Record<string, any> = {}
  let filledIn: Record<string, any> = {}

  /** Brings the nutrients to a new amount of the same unit, except those the athlete typed. */
  function fillInNutrients() {
    const factor = portionFactor(portionOf(portionBase), {
      amount: Number(state.value.amount),
      unit: state.value.unit || ''
    })
    nutrientsUnscaled.value =
      (isEditing.value || replaced.value) &&
      !factor &&
      (Number(state.value.amount ?? 0) !== Number(portionBase.amount ?? 0) ||
        (state.value.unit || '') !== (portionBase.unit || ''))
    const fields = replaced.value ? [...PORTION_FIELDS, 'fiber', 'sugar'] : PORTION_FIELDS

    for (const field of fields) {
      const base = portionBase[field]
      if (base == null || Number(state.value[field]) !== Number(filledIn[field] ?? base)) continue
      state.value[field] = filledIn[field] = factor ? scaleNutrient(Number(base), factor) : base
    }
  }

  const isEditing = computed(() => props.mode === 'edit')

  // The unit `serving` is stored in English and shown in the athlete's language
  const unitText = computed({
    get: () => (state.value.unit === 'serving' ? t.value('unit_serving') : state.value.unit),
    set: (unit: string) => {
      state.value.unit = unit === t.value('unit_serving') ? 'serving' : unit
    }
  })
  const toast = useToast()

  const mealTypes = computed(() => [
    { label: t.value('meal_breakfast'), value: 'breakfast' },
    { label: t.value('meal_lunch'), value: 'lunch' },
    { label: t.value('meal_dinner'), value: 'dinner' },
    { label: t.value('meal_snacks'), value: 'snacks' }
  ])

  const absorptionTypes = computed(() =>
    Object.values(ABSORPTION_PROFILES).map((p) => ({
      label: t.value(`absorption_${p.id}`),
      value: p.id
    }))
  )

  const schema = computed(() =>
    z.object({
      name: z.string().min(1, t.value('name_required')),
      mealType: z.string(),
      calories: z.coerce.number().min(0, t.value('value_not_negative')),
      carbs: z.coerce.number().min(0, t.value('value_not_negative')),
      protein: z.coerce.number().min(0, t.value('value_not_negative')),
      fat: z.coerce.number().min(0, t.value('value_not_negative')),
      amount: z
        .any()
        .optional()
        .refine(
          // An item stored without an amount can be edited without giving it one
          (amount) =>
            Number(amount) > 0 ||
            (openedItem.value && !replaced.value && amount === openedAmount.value),
          t.value('amount_positive')
        ),
      unit: z.string().nullish(),
      logged_at: z.string().nullish(),
      absorptionType: z.string()
    })
  )

  const state = ref<any>({
    name: '',
    mealType: 'breakfast',
    calories: 0,
    carbs: 0,
    protein: 0,
    fat: 0,
    amount: 1,
    unit: 'serving',
    logged_at: '',
    absorptionType: 'BALANCED'
  })

  watch(() => [state.value.amount, state.value.unit], fillInNutrients)

  watch(
    () => state.value.mealType,
    (mealType) => {
      if (isEditing.value || !slotTime.value || mealType === props.initialData?.mealType) return
      if (state.value.logged_at === slotTime.value) state.value.logged_at = ''
    }
  )

  const currentItemId = ref<string | null>(null)
  // The item as it was opened, so that the server can tell what was changed here
  const openedItem = ref<any>(null)
  const openedTime = ref<string | null>(null)
  const openedAmount = ref<unknown>(null)
  // The time that came with the slot. It does not fit another meal.
  const slotTime = ref('')
  const replaced = ref(false)
  // Whether the meal was picked, here or by the slot, and not only suggested
  const mealChosen = ref(false)
  // A new food as it was first sent without an answer: it may have been saved
  let unanswered: any = null
  // The day the dialog was opened for. The page behind it moves on at midnight.
  let openedDay = { nutritionId: props.nutritionId, date: props.date }
  const itemsUrl = () => `/api/nutrition/${openedDay.nutritionId || openedDay.date}/items`
  // Counts the openings, so that a late answer leaves the dialog opened after it alone
  let session = 0

  /** The form as it shows a stored item. */
  function formOf(item: any) {
    const { formatDate } = useFormat()
    const form = {
      ...item,
      name: item.name || item.product_name || '',
      // Food logged in the chat has its portion in the quantity text only
      ...portionOf(item),
      // Water logged before it had a portion holds its volume only
      ...(item.entryType === 'HYDRATION' && !item.amount
        ? { amount: item.water_ml, unit: 'ml' }
        : {}),
      // `meal` is where the item is stored; `mealType` can be left over from before a move
      mealType: item.meal || item.mealType || 'breakfast',
      calories: Number(item.calories ?? 0) || 0,
      carbs: Number(item.carbs ?? 0) || 0,
      protein: Number(item.protein ?? 0) || 0,
      fat: Number(item.fat ?? 0) || 0,
      absorptionType: normalizeAbsorptionType(item.absorptionType)
    }
    if (form.logged_at && form.logged_at.includes('T')) {
      form.logged_at = formatDate(form.logged_at, 'HH:mm')
    }
    return form
  }

  const FIELD_LABELS: Record<string, string> = {
    mealType: 'field_meal_type',
    name: 'field_food_name',
    absorptionType: 'field_absorption',
    amount: 'field_amount',
    unit: 'field_unit',
    calories: 'history_table_calories',
    carbs: 'field_carbs_g',
    protein: 'field_protein_g',
    fat: 'field_fat_g',
    logged_at: 'field_time'
  }

  function shownValue(field: string, value: any) {
    if (field === 'unit' && value === 'serving') return t.value('unit_serving')
    const options =
      field === 'mealType'
        ? mealTypes.value
        : field === 'absorptionType'
          ? absorptionTypes.value
          : []
    return options.find((option) => option.value === value)?.label ?? value ?? ''
  }

  /**
   * Takes over what was changed elsewhere and keeps what was entered here. Returns the fields that
   * were changed in both places, with their stored values.
   */
  function keepDraftOver(stored: any) {
    const before = formOf(openedItem.value)
    const now = formOf(stored)
    const same = (a: unknown, b: unknown) => String(a ?? '') === String(b ?? '')
    const clashes: string[] = []

    for (const [field, label] of Object.entries(FIELD_LABELS)) {
      // Another food was put in, so only where and when it was eaten can be taken over
      if (replaced.value && field !== 'mealType' && field !== 'logged_at') continue
      if (same(state.value[field], filledIn[field] ?? before[field])) {
        state.value[field] = now[field]
      } else if (!same(now[field], before[field]) && !same(now[field], state.value[field])) {
        clashes.push(`${t.value(label)}: ${shownValue(field, now[field])}`)
      }
    }

    openedItem.value = { ...stored }
    openedTime.value = now.logged_at
    openedAmount.value = now.amount
    if (!replaced.value) {
      // What the form does not show, such as fiber or fluid, would count as typed here
      const shown = Object.keys(FIELD_LABELS).map((field) => [field, state.value[field]])
      state.value = { ...now, ...Object.fromEntries(shown) }
      portionBase = now
      filledIn = {}
      fillInNutrients()
    }
    return clashes
  }

  watch(isOpen, (newValue) => {
    if (newValue) {
      session++
      loading.value = false
      replaced.value = false
      mealChosen.value = props.initialData?.mealChosen ?? false
      unanswered = null
      openedDay = { nutritionId: props.nutritionId, date: props.date }
      const { formatDate, getUserLocalTime } = useFormat()
      if (props.initialData && props.mode === 'edit') {
        currentItemId.value = props.initialData.id
        state.value = formOf(props.initialData)
        openedItem.value = { ...props.initialData }
        openedTime.value = state.value.logged_at
        openedAmount.value = state.value.amount
      } else {
        // Chosen here, so that saving again after a lost answer can't add the food twice
        currentItemId.value = crypto.randomUUID()
        openedItem.value = null
        openedTime.value = null
        const isToday = formatDate(new Date(), 'yyyy-MM-dd') === props.date
        const slotStart = props.initialData?.slotStart
        slotTime.value =
          !isToday && slotStart && formatDate(slotStart, 'yyyy-MM-dd') === props.date
            ? formatDate(slotStart, 'HH:mm')
            : ''
        state.value = {
          name: '',
          mealType: props.initialData?.mealType || 'breakfast',
          calories: 0,
          carbs: 0,
          protein: 0,
          fat: 0,
          amount: 1,
          unit: 'serving',
          // On another day it is the time of the slot, or else the server takes that of the meal
          logged_at: isToday ? getUserLocalTime() : slotTime.value,
          absorptionType: 'BALANCED'
        }
      }
      portionBase = isEditing.value ? { ...state.value } : {}
      filledIn = {}
    }
  })

  async function onSubmit() {
    loading.value = true
    const submitted = session
    const isSameDialog = () => session === submitted
    // The form belongs to the next entry once the dialog is opened again
    const editing = isEditing.value
    const mealType = state.value.mealType
    const itemId = currentItemId.value
    const opened = openedItem.value
    const wasReplaced = replaced.value
    const wasMealChosen = mealChosen.value
    let lost = unanswered
    try {
      const { timezone } = useFormat()
      const payload = { ...state.value }
      payload.calories = Number(payload.calories ?? 0) || 0
      payload.carbs = Number(payload.carbs ?? 0) || 0
      payload.protein = Number(payload.protein ?? 0) || 0
      payload.fat = Number(payload.fat ?? 0) || 0
      payload.absorptionType = normalizeAbsorptionType(payload.absorptionType)

      if (openedItem.value && payload.logged_at === openedTime.value) {
        payload.logged_at = openedItem.value.logged_at
      } else if (payload.logged_at && /^\d{2}:\d{2}(:\d{2})?$/.test(payload.logged_at)) {
        const localTime = payload.logged_at.slice(0, 5)
        const dateObj = parseLocalClockTime(`${openedDay.date}T${localTime}`, timezone.value)
        if (isNaN(dateObj.getTime()) && isKnownClockZone(timezone.value)) {
          toast.add({ title: t.value('invalid_local_time'), color: 'error' })
          return
        }
        payload.logged_at = isNaN(dateObj.getTime()) ? localTime : dateObj.toISOString()
      }

      const url = itemsUrl()
      const save = (action: 'add' | 'update', sent: any = opened) =>
        $fetch<any, string & {}>(url, {
          method: 'PATCH',
          body: {
            action,
            mealType,
            ...(action === 'add' && wasMealChosen ? { mealChosen: true } : {}),
            item: {
              ...payload,
              ...(typeof itemId === 'string' && itemId.length > 0 ? { id: itemId } : {}),
              // Left empty, the server chose the time when it saved the food
              ...(action === 'update' && !opened && !payload.logged_at
                ? { logged_at: undefined }
                : {})
            },
            // With the item as this dialog knew it, the server keeps what was changed elsewhere
            ...(sent
              ? {
                  original: sent,
                  nutrientsMatchAmount: true,
                  originalMealType: sent.meal || sent.mealType,
                  ...(wasReplaced ? { replaced: true } : {})
                }
              : {})
          }
        })
      if (editing) await save('update')
      else {
        const sending = { ...payload, mealType }
        await save('add').catch((error) => {
          // An earlier try was saved after all, and the form or the stored food changed since
          if (error?.data?.data?.exists) return save('update', lost ?? sending)
          if (!(error?.statusCode < 500)) lost ??= sending
          if (isSameDialog()) unanswered = lost
          throw error
        })
      }
      if (isSameDialog()) isOpen.value = false
      emit('updated')
    } catch (e) {
      console.error('Save error:', e)
      const conflict = (e as any)?.data?.data
      let clashes: string[] = []
      if (conflict?.reload) {
        if (editing && conflict.stored && isSameDialog()) {
          clashes = keepDraftOver({ ...conflict.stored, meal: conflict.mealType })
        } else if (isSameDialog()) {
          // The open one no longer points at what it showed
          isOpen.value = false
        }
        emit('updated')
      }
      toast.add({
        title: t.value('save_failed'),
        description: clashes.length
          ? t.value('conflict_kept', { changes: clashes.join(', ') })
          : serverError(e as any) || (e as any)?.message || t.value('save_failed_desc'),
        color: 'error'
      })
    } finally {
      if (isSameDialog()) loading.value = false
    }
  }

  async function onDelete() {
    if (!confirm(t.value('delete_item_confirm'))) return
    // The stored item as known now: after a conflict it can be in another meal than at opening
    const original = openedItem.value || props.initialData || {}
    const submitted = session
    const isSameDialog = () => session === submitted
    loading.value = true
    try {
      await $fetch<any, string & {}>(itemsUrl(), {
        method: 'PATCH',
        body: {
          action: 'delete',
          // The meal picker may have changed since the item was opened
          mealType: original.meal || original.mealType || state.value.mealType,
          ...(currentItemId.value
            ? { itemId: currentItemId.value }
            : {
                item: {
                  name: original.name,
                  calories: original.calories,
                  // Names the serving among equal ones, also when the request is repeated
                  ...(original.logged_at ? { logged_at: original.logged_at } : {})
                }
              })
        }
      })
      if (isSameDialog()) isOpen.value = false
      emit('updated')
    } catch (e) {
      console.error('Delete error:', e)
      toast.add({
        title: t.value('delete_failed'),
        description: serverError(e as any) || (e as any)?.message || t.value('delete_failed_desc'),
        color: 'error'
      })
      // The entry is gone or was moved elsewhere, so reload the list behind the dialog
      if ((e as any)?.data?.data?.reload && isSameDialog()) isOpen.value = false
      if ((e as any)?.statusCode === 404 || (e as any)?.data?.data?.reload) emit('updated')
    } finally {
      if (isSameDialog()) loading.value = false
    }
  }
</script>
