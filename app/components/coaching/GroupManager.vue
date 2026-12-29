<template>
  <div class="space-y-6">
    <div class="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
      <!-- Tabs while their names fit; otherwise a list. -->
      <div class="min-w-0 sm:flex-1">
        <UTabs
          v-if="showTabs"
          :model-value="activeGroupId"
          :content="false"
          :items="filterItems"
          size="sm"
          class="hidden w-full sm:block"
          @update:model-value="$emit('update:activeGroupId', String($event))"
        />
        <USelect
          :model-value="activeGroupId"
          :items="filterItems"
          :aria-label="t('group_manage_title')"
          class="w-full sm:max-w-xs"
          :class="showTabs && 'sm:hidden'"
          @update:model-value="$emit('update:activeGroupId', String($event))"
        />
      </div>

      <UButton
        color="neutral"
        variant="outline"
        icon="i-ph-gear-six-bold"
        size="sm"
        class="self-start sm:self-auto"
        :label="t('group_manage_button', 'Manage Groups')"
        @click="
          () => {
            isGroupListModalOpen = true
          }
        "
      />
    </div>

    <!-- Group Management Modal -->
    <UModal
      v-model:open="isGroupListModalOpen"
      :title="t('group_manage_title', 'Manage Groups')"
      :description="t('group_manage_desc', 'Organize your athletes into functional groups.')"
    >
      <template #body>
        <div class="space-y-4">
          <div
            v-if="groups.length === 0"
            class="text-center py-8 border-2 border-dashed border-default rounded-lg"
          >
            <p class="text-sm text-muted">
              {{ t('group_empty', 'No groups created yet.') }}
            </p>
          </div>

          <div v-else class="space-y-2 max-h-[400px] overflow-y-auto pr-2">
            <div
              v-for="group in groups"
              :key="group.id"
              class="flex items-center justify-between p-3 bg-muted rounded-lg border border-default"
            >
              <div>
                <p class="font-semibold text-sm">{{ group.name }}</p>
                <p class="text-xs text-muted font-medium">
                  {{ athleteCountLabel(group._count?.members || 0) }}
                  <span v-if="group.team" class="ml-2 text-primary">• {{ group.team.name }}</span>
                </p>
              </div>
              <div class="flex items-center gap-1">
                <UTooltip :text="t('group_manage_members', 'Manage Members')">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-users-bold"
                    size="xs"
                    :aria-label="t('group_manage_members', 'Manage Members')"
                    @click="
                      () => {
                        void openMemberManager(group)
                      }
                    "
                  />
                </UTooltip>
                <UTooltip :text="t('edit_group_title')">
                  <UButton
                    color="neutral"
                    variant="ghost"
                    icon="i-ph-pencil-simple-bold"
                    size="xs"
                    :aria-label="t('edit_group_title')"
                    @click="renameGroup(group)"
                  />
                </UTooltip>
                <UTooltip :text="t('group_delete', 'Delete Group')">
                  <UButton
                    color="error"
                    variant="ghost"
                    icon="i-ph-trash-bold"
                    size="xs"
                    :aria-label="t('group_delete', 'Delete Group')"
                    @click="
                      () => {
                        void confirmDeleteGroup(group)
                      }
                    "
                  />
                </UTooltip>
              </div>
            </div>
          </div>

          <UButton
            block
            color="neutral"
            variant="outline"
            :label="t('group_create_cta', 'Create New Group')"
            icon="i-ph-plus-bold"
            @click="
              () => {
                isCreateModalOpen = true
              }
            "
          />
        </div>
      </template>
    </UModal>

    <CoachingEditNameModal
      v-if="renamedGroup"
      v-model:open="isRenameModalOpen"
      :endpoint="`/api/coaching/groups/${renamedGroup.id}`"
      :current="renamedGroup"
      :title="t('edit_group_title')"
      :description="t('edit_group_desc')"
      :name-label="t('group_name_label')"
      @saved="emit('refresh')"
    />

    <!-- Create Group Modal -->
    <UiSaveModal
      v-model:open="isCreateModalOpen"
      :saving="creating"
      :title="t('group_create_title', 'New Athlete Group')"
      :description="t('group_create_desc', 'Define a name and scope for your new coaching group.')"
    >
      <template #body>
        <div class="space-y-4">
          <UFormField
            :label="t('group_name_label', 'Group Name')"
            :help="t('group_name_help', 'Give your group a descriptive name.')"
            :error="groupNameError"
          >
            <UInput
              v-model="newGroup.name"
              :placeholder="t('group_name_placeholder', 'e.g., Marathon Squad')"
              class="w-full"
            />
          </UFormField>
          <UFormField
            :label="t('group_description_label', 'Description')"
            :help="t('group_description_help', 'Optional details about the group\'s purpose.')"
          >
            <UInput
              v-model="newGroup.description"
              :placeholder="t('group_description_placeholder', 'Short summary of this group')"
              class="w-full"
            />
          </UFormField>
          <UFormField
            :label="t('group_team_scope_label', 'Team Scope')"
            :help="
              t('group_team_scope_help', 'If selected, other team coaches can see this group.')
            "
          >
            <USelect
              v-model="newGroup.teamId"
              :items="teamOptions"
              :placeholder="t('group_private_option', 'Private (Only Me)')"
              class="w-full"
            />
          </UFormField>
        </div>
      </template>
      <template #footer>
        <UButton
          :label="t('group_cancel', 'Cancel')"
          color="neutral"
          variant="outline"
          @click="
            () => {
              isCreateModalOpen = false
            }
          "
        />
        <UButton
          :label="t('group_create_submit', 'Create Group')"
          color="primary"
          :loading="creating"
          @click="
            () => {
              void createGroup()
            }
          "
        />
      </template>
    </UiSaveModal>

    <!-- Member Manager Modal -->
    <UModal
      v-if="editingGroup"
      v-model:open="isMemberModalOpen"
      :title="t('group_member_modal_title', 'Manage {name}', { name: editingGroup.name })"
      :description="
        t('group_member_modal_desc', 'Add or remove athletes from the {name} group.', {
          name: editingGroup.name
        })
      "
    >
      <template #body>
        <div class="space-y-6">
          <UFormField
            :label="t('group_add_athlete_label', 'Add Athlete')"
            :help="
              t('group_add_athlete_help', 'Search and select an athlete to add to this group.')
            "
          >
            <div class="flex gap-2">
              <USelect
                v-model="selectedAthleteId"
                :disabled="addingMember"
                :items="availableAthleteOptions"
                :placeholder="t('group_select_athlete_placeholder', 'Select an athlete...')"
                class="flex-1"
              />
              <UButton
                :aria-label="$t({ key: 'a11y_add', ns: 'common' })"
                color="primary"
                icon="i-ph-plus-bold"
                :disabled="!selectedAthleteId || loadingMembers"
                :loading="addingMember"
                @click="
                  () => {
                    void addMember()
                  }
                "
              />
            </div>
          </UFormField>

          <div>
            <h3 class="text-sm font-semibold text-highlighted mb-2">
              {{ t('group_current_members', 'Current Members') }}
            </h3>
            <div v-if="loadingMembers" class="space-y-2">
              <USkeleton v-for="i in 3" :key="i" class="h-10 w-full" />
            </div>
            <div
              v-else-if="currentMembers.length === 0"
              class="text-center py-4 text-xs text-muted"
            >
              {{ t('group_no_members', 'No athletes in this group.') }}
            </div>
            <div v-else class="space-y-2">
              <div
                v-for="member in currentMembers"
                :key="member.athleteId"
                class="flex items-center justify-between p-2 bg-muted rounded-lg border border-default"
              >
                <div class="flex items-center gap-2">
                  <UAvatar :src="member.athlete.image" :alt="member.athlete.name" size="xs" />
                  <span class="text-sm font-medium">{{
                    labels.get(member.athleteId) || member.athlete.name || member.athlete.email
                  }}</span>
                </div>
                <UButton
                  color="error"
                  variant="ghost"
                  icon="i-ph-x-bold"
                  size="xs"
                  :aria-label="t('group_remove_member', 'Remove from group')"
                  @click="
                    () => {
                      void removeMember(member.athleteId)
                    }
                  "
                />
              </div>
            </div>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>

<script setup lang="ts">
  import { athleteLabels } from '~/utils/athlete-labels'
  import { useTranslate } from '@tolgee/vue'
  import CoachingEditNameModal from './EditNameModal.vue'

  const { t } = useTranslate('coaching')

  /**
   * Kept out of the template on purpose: the ICU plural default ends in `}}`, which the Vue
   * template compiler reads as the end of a `{{ }}` interpolation and fails to parse.
   */
  const athleteCountLabel = (count: number) =>
    t.value('group_athlete_count', '{count, plural, one {# Athlete} other {# Athletes}}', { count })

  const props = defineProps<{
    groups: any[]
    athletes: any[]
    teams: any[]
    defaultTeamId?: string
    activeGroupId: string
  }>()

  const emit = defineEmits(['update:activeGroupId', 'refresh'])

  const toast = useToast()

  const isGroupListModalOpen = ref(false)
  const isCreateModalOpen = ref(false)
  const isMemberModalOpen = ref(false)
  const creating = ref(false)
  const addingMember = ref(false)
  const loadingMembers = ref(false)

  const isRenameModalOpen = ref(false)
  const renamedGroup = ref<any>(null)
  function renameGroup(group: any) {
    renamedGroup.value = group
    isRenameModalOpen.value = true
  }

  const emptyGroup = () => ({
    name: '',
    description: '',
    teamId: props.defaultTeamId ?? 'private'
  })
  const newGroup = ref(emptyGroup())

  const triedToCreate = ref(false)
  // What was typed before Cancel does not come back.
  watch(isCreateModalOpen, (open) => {
    if (!open) return
    newGroup.value = emptyGroup()
    triedToCreate.value = false
  })
  const groupNameError = computed(() =>
    triedToCreate.value && newGroup.value.name.trim().length < 2
      ? t.value('name_too_short')
      : undefined
  )

  const editingGroup = ref<any>(null)
  const currentMembers = ref<any[]>([])
  const selectedAthleteId = ref('')

  const filterItems = computed(() => [
    { label: t.value('group_all_athletes', 'All Athletes'), value: 'all' },
    ...props.groups.map((group) => ({
      label: `${group.name} (${group._count?.members || 0})`,
      value: String(group.id)
    }))
  ])

  const showTabs = computed(
    () => filterItems.value.reduce((length, item) => length + item.label.length + 4, 0) <= 70
  )

  const teamOptions = computed(() => {
    const options = props.teams
      .filter((entry) => ['OWNER', 'ADMIN', 'COACH'].includes(entry.role))
      .map((entry) => ({
        label: entry.team.name,
        value: entry.team.id
      }))

    return [
      { label: t.value('group_private_option', 'Private (Only Me)'), value: 'private' },
      ...options
    ]
  })

  const roster = computed(() => props.athletes.map((entry) => entry.athlete || entry))
  const labels = computed(() => athleteLabels(roster.value, t.value('team_role_athlete')))
  const availableAthleteOptions = computed(() => {
    return roster.value
      .filter((athlete) => !currentMembers.value.some((m) => m.athleteId === athlete.id))
      .map((athlete) => ({ label: labels.value.get(athlete.id)!, value: athlete.id, athlete }))
  })

  async function createGroup() {
    triedToCreate.value = true
    if (groupNameError.value) return
    creating.value = true
    try {
      const payload = {
        ...newGroup.value,
        teamId: newGroup.value.teamId === 'private' ? undefined : newGroup.value.teamId
      }
      await ($fetch as any)('/api/coaching/groups', {
        method: 'POST',
        timeout: 60_000,
        body: payload
      })
      toast.add({ title: t.value('group_toast_created', 'Group created!'), color: 'success' })
      isCreateModalOpen.value = false
      newGroup.value = emptyGroup()
      triedToCreate.value = false
      emit('refresh')
    } catch (e) {
      toast.add({
        title: t.value('group_toast_create_failed', 'Failed to create group'),
        color: 'error'
      })
    } finally {
      creating.value = false
    }
  }

  let memberDialog = 0
  function isCurrentDialog(dialog: number) {
    return isMemberModalOpen.value && dialog === memberDialog
  }

  async function openMemberManager(group: any) {
    const dialog = ++memberDialog
    selectedAthleteId.value = ''
    currentMembers.value = []
    addingMember.value = false
    editingGroup.value = group
    isMemberModalOpen.value = true
    loadingMembers.value = true
    try {
      const data = await ($fetch as any)(`/api/coaching/groups/${group.id}`)
      if (isCurrentDialog(dialog)) currentMembers.value = data.members
    } catch (e) {
      if (!isCurrentDialog(dialog)) return
      toast.add({
        title: t.value('group_toast_load_members_failed', 'Failed to load members'),
        color: 'error'
      })
    } finally {
      if (isCurrentDialog(dialog)) loadingMembers.value = false
    }
  }

  async function addMember() {
    const selected = availableAthleteOptions.value.find(
      (item) => item.value === selectedAthleteId.value
    )
    if (!selected || !editingGroup.value || addingMember.value) return
    const dialog = memberDialog
    const groupId = editingGroup.value.id
    addingMember.value = true
    try {
      await ($fetch as any)(`/api/coaching/groups/${groupId}/members`, {
        method: 'POST',
        body: { athleteId: selected.value }
      })
      emit('refresh')
      if (!isCurrentDialog(dialog)) return
      toast.add({
        title: t.value('group_toast_member_added', 'Athlete added to group'),
        color: 'success'
      })
      selectedAthleteId.value = ''
      currentMembers.value.push({ athleteId: selected.value, athlete: selected.athlete })
    } catch (e) {
      toast.add({
        title: t.value('group_toast_add_member_failed', 'Failed to add member'),
        color: 'error'
      })
    } finally {
      if (isCurrentDialog(dialog)) addingMember.value = false
    }
  }

  async function removeMember(athleteId: string) {
    if (!editingGroup.value) return
    const dialog = memberDialog
    try {
      await ($fetch as any)(`/api/coaching/groups/${editingGroup.value.id}/members/${athleteId}`, {
        method: 'DELETE'
      })
      emit('refresh')
      if (!isCurrentDialog(dialog)) return
      currentMembers.value = currentMembers.value.filter((m) => m.athleteId !== athleteId)
      toast.add({
        title: t.value('group_toast_member_removed', 'Athlete removed from group'),
        color: 'success'
      })
    } catch (e) {
      toast.add({
        title: t.value('group_toast_remove_member_failed', 'Failed to remove member'),
        color: 'error'
      })
    }
  }

  async function confirmDeleteGroup(group: any) {
    if (
      !confirm(
        t.value('group_confirm_delete', 'Are you sure you want to delete the group "{name}"?', {
          name: group.name
        })
      )
    )
      return
    try {
      await ($fetch as any)(`/api/coaching/groups/${group.id}`, { method: 'DELETE' })
      toast.add({ title: t.value('group_toast_deleted', 'Group deleted'), color: 'success' })
      emit('refresh')
    } catch (e) {
      toast.add({
        title: t.value('group_toast_delete_failed', 'Failed to delete group'),
        color: 'error'
      })
    }
  }
</script>
