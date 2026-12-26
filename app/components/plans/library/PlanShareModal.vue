<template>
  <UModal
    v-model:open="isOpen"
    :title="t('library_share_title')"
    :description="t('library_share_description')"
  >
    <template #body>
      <div class="space-y-6">
        <UFormField :label="t('library_visibility')">
          <USelectMenu v-model="visibility" value-key="value" :items="visibilityOptions" />
        </UFormField>

        <UFormField
          v-if="visibility === 'TEAM'"
          :label="t('library_select_team')"
          :hint="t('library_team_hint')"
        >
          <USelectMenu
            v-model="teamId"
            value-key="id"
            :items="teams"
            :loading="loadingTeams"
            :placeholder="t('library_choose_team')"
          />
        </UFormField>

        <UFormField v-if="visibility === 'PUBLIC'" :label="t('public_access')">
          <USelect v-model="accessState" :items="accessOptions" />
        </UFormField>
        <UAlert
          v-if="visibility === 'PUBLIC'"
          color="info"
          variant="soft"
          icon="i-ph-globe-bold"
          :title="t('library_public_store')"
          :description="t('library_public_description')"
        />

        <UAlert
          v-if="visibility === 'PRIVATE'"
          color="neutral"
          variant="soft"
          icon="i-ph-lock-simple-bold"
          :title="t('library_private')"
          :description="t('library_private_description')"
        />
      </div>
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-3">
        <UButton
          color="neutral"
          variant="outline"
          @click="
            () => {
              isOpen = false
            }
          "
          >{{ t('dashboard_cancel') }}</UButton
        >
        <UButton
          color="primary"
          :loading="saving"
          :disabled="visibility === 'TEAM' && !teamId"
          @click="
            () => {
              void save()
            }
          "
        >
          {{ t('library_save_changes') }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { useTranslate } from '@tolgee/vue'
  import { missingPublicationText } from '~/utils/plan-publication'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('plans')
  const props = defineProps<{
    plan: any
  }>()

  const emit = defineEmits<{
    updated: []
  }>()

  const isOpen = defineModel<boolean>('open', { default: false })
  const visibility = ref(props.plan?.visibility || 'PRIVATE')
  const teamId = ref(props.plan?.teamId || null)
  const saving = ref(false)
  const { teams, loadingTeams, fetchTeams } = usePlanTeams(() => props.plan?.id)
  const accessState = ref('FREE')
  const accessOptions = computed(() =>
    ['FREE', 'RESTRICTED'].map((value) => ({
      value,
      label: t.value(`public_option_${value.toLowerCase()}`)
    }))
  )

  const visibilityOptions = computed(() =>
    ['PRIVATE', 'TEAM', 'PUBLIC'].map((value) => ({
      label: t.value(`library_visibility_${value.toLowerCase()}`),
      value
    }))
  )

  async function save() {
    saving.value = true
    try {
      await $fetch<any, string & {}>(`/api/library/plans/${props.plan.id}/publication`, {
        method: 'PATCH',
        body: {
          visibility: visibility.value,
          accessState: visibility.value === 'PUBLIC' ? accessState.value : 'PRIVATE',
          teamId: visibility.value === 'TEAM' ? teamId.value : null
        }
      })
      emit('updated')
      isOpen.value = false
    } catch (error: any) {
      useToast().add({
        title: t.value('library_save_failed'),
        description:
          missingPublicationText(
            (key, params) => t.value(key, params),
            error?.data?.data?.missing
          ) ||
          serverError(error) ||
          t.value('library_visibility_failed'),
        color: 'error'
      })
    } finally {
      saving.value = false
    }
  }

  watch(isOpen, (val) => {
    if (val) {
      accessState.value = props.plan?.accessState === 'RESTRICTED' ? 'RESTRICTED' : 'FREE'
      visibility.value = props.plan?.visibility || 'PRIVATE'
      teamId.value = props.plan?.teamId || null
      void fetchTeams()
    }
  })
</script>
