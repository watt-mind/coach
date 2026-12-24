<template>
  <div class="space-y-6 animate-fade-in">
    <div class="flex items-center justify-between">
      <h2 class="text-lg font-semibold text-highlighted flex items-center gap-2">
        <UIcon name="i-ph-trophy-bold" class="w-5 h-5 text-primary" />
        {{ t('goals_settings_title') }}
      </h2>
      <UButton
        v-if="!showWizard"
        color="neutral"
        variant="outline"
        size="sm"
        icon="i-ph-plus-bold"
        @click="
          () => {
            showWizard = true
          }
        "
      >
        {{ t('goals_settings_add') }}
      </UButton>
    </div>

    <div v-if="showWizard">
      <UCard>
        <template #header>
          <div class="flex items-center justify-between">
            <h3 class="text-base font-semibold text-highlighted">
              {{ t('goals_settings_create_title') }}
            </h3>
            <UButton
              :aria-label="$t({ key: 'a11y_close', ns: 'common' })"
              icon="i-ph-x-bold"
              variant="ghost"
              size="sm"
              @click="
                () => {
                  showWizard = false
                }
              "
            />
          </div>
        </template>
        <GoalWizard
          :goal="editingGoal"
          @close="closeWizard"
          @created="refreshGoals"
          @updated="refreshGoals"
        />
      </UCard>
    </div>

    <div v-if="loading" class="space-y-4">
      <USkeleton v-for="i in 2" :key="i" class="h-32 w-full" />
    </div>

    <UiEmptyState
      v-else-if="goals.length === 0 && !showWizard"
      icon="i-ph-trophy-bold"
      :title="t('goals_settings_empty_title')"
      :description="t('goals_settings_empty_description')"
    >
      <UButton
        @click="
          () => {
            showWizard = true
          }
        "
        >{{ t('goals_settings_create_first') }}</UButton
      >
    </UiEmptyState>

    <div v-else class="grid grid-cols-1 items-start md:grid-cols-2 gap-4">
      <GoalCard
        v-for="goal in goals"
        :key="goal.id"
        :goal="goal"
        @edit="handleEdit"
        @delete="deleteGoal"
      />
    </div>

    <!-- Delete Confirmation Modal -->
    <UModal
      v-model:open="showDeleteModal"
      :title="t('goals_settings_delete_title')"
      :description="t('goals_settings_delete_description')"
      :ui="{ footer: 'justify-end' }"
    >
      <template #footer="{ close }">
        <UButton
          :label="t('goals_settings_cancel')"
          variant="outline"
          color="neutral"
          @click="
            () => {
              void close()
            }
          "
        />
        <UButton
          :label="t('goals_settings_delete')"
          color="error"
          @click="
            () => {
              void confirmDelete()
            }
          "
        />
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import GoalWizard from '~/components/goals/GoalWizard.vue'
  import GoalCard from '~/components/goals/GoalCard.vue'

  const showWizard = ref(false)
  const editingGoal = ref<any>(null)
  const showDeleteModal = ref(false)
  const goalToDelete = ref<string | null>(null)
  const toast = useToast()
  const { t } = useTranslate('profile')

  const { data, pending: loading, refresh } = await useFetch('/api/goals')

  const goals = computed(() => data.value?.goals || [])

  function handleEdit(goal: any) {
    editingGoal.value = goal
    showWizard.value = true
  }

  function closeWizard() {
    showWizard.value = false
    editingGoal.value = null
  }

  async function refreshGoals() {
    await refresh()
  }

  function deleteGoal(id: string) {
    goalToDelete.value = id
    showDeleteModal.value = true
  }

  async function confirmDelete() {
    if (!goalToDelete.value) return

    try {
      await $fetch<any, string & {}>(`/api/goals/${goalToDelete.value}`, {
        method: 'DELETE'
      })
      refreshGoals()
      toast.add({
        title: t.value('goals_settings_toast_deleted'),
        color: 'success'
      })
    } catch (error) {
      toast.add({
        title: t.value('goals_settings_toast_error'),
        description: t.value('goals_settings_toast_delete_failed'),
        color: 'error'
      })
    } finally {
      showDeleteModal.value = false
      goalToDelete.value = null
    }
  }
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
