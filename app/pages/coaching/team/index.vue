<template>
  <DefineInviteActions>
    <div class="flex flex-col items-start gap-3 md:items-center">
      <div v-if="invite.code">
        <CoachingInviteLink :code="invite.code" />
      </div>
      <div v-else-if="loadingInvite" class="h-14 w-48 bg-accented animate-pulse rounded-lg" />

      <UButton
        v-if="!invite.code"
        color="primary"
        :label="t('team_generate_code')"
        icon="i-ph-plus-bold"
        :loading="generatingInvite"
        @click="
          () => {
            void createInvite()
          }
        "
      />
      <template v-else>
        <UButton
          color="neutral"
          variant="outline"
          :label="t('team_regenerate')"
          icon="i-ph-arrows-clockwise-bold"
          size="xs"
          :loading="generatingInvite"
          @click="
            () => {
              void createInvite()
            }
          "
        />
        <p class="text-xs text-muted font-medium">
          {{ t('team_detail_expires', { when: formatFullDate(invite.expiresAt) }) }}
        </p>
      </template>
    </div>
  </DefineInviteActions>

  <UDashboardPanel id="coaching-team">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <DashboardTriggerMonitorButton />
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-8">
        <div>
          <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
            {{ tr('team_title', 'My Coaches & Teams') }}
          </h1>
        </div>

        <!-- 1. My Coaches List -->
        <div>
          <h2 class="text-lg font-semibold text-highlighted mb-4">
            {{ t('team_my_coaches') }}
          </h2>

          <div v-if="loading" class="space-y-3 sm:space-y-4">
            <UCard v-for="i in 2" :key="i" :ui="mobileListCardUi">
              <div class="flex items-center gap-3">
                <USkeleton class="h-10 w-10 rounded-full" />
                <USkeleton class="h-4 w-48" />
              </div>
            </UCard>
          </div>

          <UiEmptyState
            v-else-if="coaches.length === 0"
            icon="i-ph-graduation-cap-bold"
            :title="t('team_no_coaches')"
            :description="
              tr(
                'team_invite_desc',
                'Give this code to your coach so they can connect to your account and manage your training.'
              )
            "
          >
            <ReuseInviteActions />
          </UiEmptyState>

          <div v-else class="space-y-3">
            <UCard
              v-for="rel in coaches"
              :key="rel.id"
              :ui="{ ...mobileListCardUi, body: 'p-3 sm:p-4' }"
            >
              <div class="flex items-center justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <UAvatar :src="rel.coach.image" :alt="rel.coach.name" />
                  <div class="min-w-0">
                    <p class="font-semibold text-sm">{{ rel.coach.name }}</p>
                    <p class="text-xs text-muted truncate">{{ rel.coach.email }}</p>
                    <p v-if="rel.createdAt" class="text-2xs text-muted mt-1">
                      {{ t('team_connected_on', { date: formatFullDate(rel.createdAt) }) }}
                    </p>
                    <p class="text-2xs text-muted mt-1">
                      {{ t('team_coach_access') }}
                    </p>
                  </div>
                </div>
                <UButton
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-ph-trash-bold"
                  :label="t('team_remove')"
                  @click="
                    () => {
                      void confirmRemoveCoach(rel)
                    }
                  "
                />
              </div>
            </UCard>
          </div>
        </div>

        <!-- 2. Invite Section. Without a coach it is part of the empty state above. -->
        <UCard
          v-if="loading || coaches.length"
          class="overflow-hidden"
          :ui="{ ...mobileListCardUi, body: 'p-4 sm:p-5' }"
        >
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div class="space-y-1">
              <h3 class="text-base font-semibold text-highlighted">
                {{ tr('team_invite_title', 'Invite a Coach') }}
              </h3>
              <p class="text-sm text-toned max-w-md">
                {{
                  tr(
                    'team_invite_desc',
                    'Give this code to your coach so they can connect to your account and manage your training.'
                  )
                }}
              </p>
            </div>

            <ReuseInviteActions />
          </div>
        </UCard>

        <!-- 3. My Teams Section (For Coaches) -->
        <div>
          <div class="flex flex-wrap items-center justify-between gap-2 mb-4">
            <h2 class="text-lg font-semibold text-highlighted">
              {{ t('team_professional_teams') }}
            </h2>
            <div v-if="teams.length" class="flex items-center gap-2">
              <UButton
                color="neutral"
                variant="outline"
                :label="t('join_title_team')"
                icon="i-ph-ticket-bold"
                size="xs"
                @click="
                  () => {
                    isJoinTeamModalOpen = true
                  }
                "
              />
              <UButton
                color="neutral"
                variant="outline"
                :label="t('team_create')"
                icon="i-ph-plus-bold"
                size="xs"
                @click="
                  () => {
                    isCreateTeamModalOpen = true
                  }
                "
              />
            </div>
          </div>

          <div v-if="loadingTeams" class="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
            <USkeleton v-for="i in 2" :key="i" class="h-32 w-full rounded-xl" />
          </div>

          <UiEmptyState
            v-else-if="teams.length === 0"
            icon="i-ph-shield-check-bold"
            :title="t('team_no_teams')"
          >
            <UButton
              :label="t('team_start')"
              @click="
                () => {
                  isCreateTeamModalOpen = true
                }
              "
            />
            <UButton
              color="neutral"
              variant="outline"
              :label="t('team_join_with_code')"
              @click="
                () => {
                  isJoinTeamModalOpen = true
                }
              "
            />
          </UiEmptyState>

          <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-3 md:gap-4">
            <UCard
              v-for="membership in teams"
              :key="membership.id"
              v-press
              :ui="mobileListCardUi"
              class="hover:ring-2 hover:ring-primary transition-all cursor-pointer group"
              @click="
                () => {
                  void viewTeam(membership.team.id)
                }
              "
            >
              <div class="flex items-start justify-between gap-2">
                <div class="min-w-0 space-y-1">
                  <h3
                    class="text-base font-semibold text-highlighted group-hover:text-primary transition-colors"
                  >
                    {{ membership.team.name }}
                  </h3>
                  <p class="text-xs text-muted line-clamp-2">
                    {{ membership.team.description || t('team_detail_no_description') }}
                  </p>
                </div>
                <UBadge color="neutral" variant="soft" size="xs" class="shrink-0 font-semibold">
                  {{ roleLabel(membership.role) }}
                </UBadge>
              </div>

              <div class="mt-4 flex items-center gap-4 text-xs font-medium text-muted">
                <div class="flex items-center gap-1">
                  <UIcon name="i-ph-users-bold" />
                  {{ t('team_member_count', { count: membership.team._count?.members || 0 }) }}
                </div>
                <div class="flex items-center gap-1">
                  <UIcon name="i-ph-squares-four-bold" />
                  {{ t('team_group_count', { count: membership.team._count?.groups || 0 }) }}
                </div>
              </div>
            </UCard>
          </div>
        </div>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Remove Coach Confirmation -->
  <UModal
    v-model:open="isRemoveModalOpen"
    :title="t('team_remove_coach')"
    :description="
      sharedTeamNames
        ? t('team_remove_coach_shared_desc', {
            name: coachToRemove?.name ?? '',
            teams: sharedTeamNames
          })
        : t('team_remove_coach_desc', { name: coachToRemove?.name ?? '' })
    "
  >
    <template v-if="sharedTeamNames" #body>
      <UCheckbox
        v-model="leaveTeams"
        :label="t('team_remove_leave_teams', { teams: sharedTeamNames })"
      />
    </template>
    <template #footer>
      <UButton
        :label="t('team_action_cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isRemoveModalOpen = false
          }
        "
      />
      <UButton
        :label="t('team_remove_coach')"
        color="error"
        :loading="removingCoach"
        @click="
          () => {
            void removeCoach()
          }
        "
      />
    </template>
  </UModal>

  <!-- Create Team Modal -->
  <UiSaveModal
    v-model:open="isCreateTeamModalOpen"
    :saving="creatingTeam"
    :title="t('team_create_title')"
    :description="t('team_create_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          :label="t('team_name_label')"
          :help="t('team_name_help')"
          :error="teamNameError"
        >
          <UInput v-model="newTeam.name" :placeholder="t('team_name_placeholder')" class="w-full" />
        </UFormField>
        <UFormField :label="t('group_description_label')" :help="t('team_description_help')">
          <UTextarea
            v-model="newTeam.description"
            :placeholder="t('team_description_placeholder')"
            class="w-full"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('team_action_cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isCreateTeamModalOpen = false
          }
        "
      />
      <UButton
        :label="t('team_create')"
        color="primary"
        :loading="creatingTeam"
        @click="
          () => {
            void createTeam()
          }
        "
      />
    </template>
  </UiSaveModal>

  <!-- Join Team Modal -->
  <UModal
    v-model:open="isJoinTeamModalOpen"
    :title="t('team_join_title')"
    :description="t('team_join_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          :label="t('team_join_code_label')"
          :help="
            tr(
              'team_quickadd_code_help',
              'Invite codes are 10 characters long (for example AB12CD34EF).'
            )
          "
        >
          <UInput
            :model-value="joinCode"
            placeholder="INVITE-CODE"
            class="text-center text-xl w-full"
            @update:model-value="joinCode = extractInviteCode(String($event ?? ''))"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('team_action_cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isJoinTeamModalOpen = false
          }
        "
      />
      <UButton
        :label="t('join_title_team')"
        color="primary"
        :loading="joiningTeam"
        :disabled="!joinCode"
        @click="
          () => {
            void joinTeam()
          }
        "
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { createReusableTemplate } from '@vueuse/core'
  import { useTranslate } from '@tolgee/vue'
  import { extractInviteCode } from '~/utils/invite-code'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const { serverError } = useServerMessage()
  const { tr } = useCoachingI18n()
  const { t } = useTranslate('coaching')
  const [DefineInviteActions, ReuseInviteActions] = createReusableTemplate()

  definePageMeta({
    middleware: 'auth'
  })

  useHead({
    title: () => t.value('team_meta_title'),
    meta: [
      {
        name: 'description',
        content: () => t.value('team_meta_description')
      }
    ]
  })

  const { formatLocalizedDate } = useLocalizedDate()

  const ROLE_KEYS: Record<string, string> = {
    OWNER: 'team_role_owner',
    ADMIN: 'team_role_admin',
    COACH: 'team_role_coach',
    ATHLETE: 'team_role_athlete'
  }
  function roleLabel(role: string) {
    return ROLE_KEYS[role] ? t.value(ROLE_KEYS[role]) : role
  }

  const coaches = usePageState<any[]>('coaching-team:coaches', () => [])
  const teams = usePageState<any[]>('coaching-team:teams', () => [])
  const isActiveInvite = useInviteExpiry()
  const loadedInvite = usePageState<any>('coaching-team:loadedInvite', () => ({ status: 'NONE' }))
  const invite = computed(() =>
    isActiveInvite(loadedInvite.value) ? loadedInvite.value : { status: 'NONE' }
  )

  const loading = usePageLoading('coaching-team')
  const loadingTeams = loading
  const fetchPage = usePageFetch()
  const loadingInvite = ref(false)
  const generatingInvite = ref(false)
  const removingCoach = ref(false)
  const creatingTeam = ref(false)
  const joiningTeam = ref(false)

  const isRemoveModalOpen = ref(false)
  const isCreateTeamModalOpen = ref(false)
  const isJoinTeamModalOpen = ref(false)
  const coachToRemove = ref<any>(null)
  const sharedTeamNames = ref('')
  const leaveTeams = ref(true)

  const newTeam = ref({
    name: '',
    description: ''
  })
  const joinCode = ref('')

  const triedToCreateTeam = ref(false)
  const teamNameError = computed(() =>
    triedToCreateTeam.value && newTeam.value.name.trim().length < 2
      ? t.value('name_too_short')
      : undefined
  )
  // What was typed before Cancel does not come back.
  watch(isCreateTeamModalOpen, () => {
    triedToCreateTeam.value = false
    newTeam.value = { name: '', description: '' }
  })
  watch(isJoinTeamModalOpen, () => (joinCode.value = ''))

  const toast = useToast()
  const router = useRouter()

  async function fetchData() {
    loading.value = true
    try {
      const [coachesData, inviteData, teamsData] = await Promise.all([
        fetchPage('/api/coaching/coaches'),
        // The invite code is withheld while acting as an athlete; load the rest of the page.
        fetchPage('/api/coaching/invite').catch((e) => {
          if (e?.statusCode === 403) return { status: 'NONE' }
          throw e
        }),
        fetchPage('/api/coaching/teams')
      ])
      coaches.value = coachesData as any[]
      loadedInvite.value = inviteData
      teams.value = teamsData as any[]
    } catch (e) {
      if (import.meta.server) throw e
      console.error(e)
      toast.add({ title: t.value('team_toast_load_failed'), color: 'error' })
    } finally {
      loading.value = false
    }
  }

  async function createTeam() {
    triedToCreateTeam.value = true
    if (teamNameError.value) return
    creatingTeam.value = true
    try {
      await $fetch<any, string & {}>('/api/coaching/teams', {
        method: 'POST',
        timeout: 60_000,
        body: newTeam.value
      })
      toast.add({ title: t.value('team_toast_created'), color: 'success' })
      isCreateTeamModalOpen.value = false
      newTeam.value = { name: '', description: '' }
      await fetchData()
    } catch (e) {
      toast.add({ title: t.value('team_toast_create_failed'), color: 'error' })
    } finally {
      creatingTeam.value = false
    }
  }

  async function joinTeam() {
    if (!joinCode.value) return
    joiningTeam.value = true
    try {
      await $fetch<any, string & {}>('/api/coaching/teams/accept', {
        method: 'POST',
        body: { code: joinCode.value }
      })
      toast.add({ title: t.value('join_toast_team'), color: 'success' })
      isJoinTeamModalOpen.value = false
      joinCode.value = ''
      await fetchData()
    } catch (err: any) {
      toast.add({
        title: t.value('join_toast_failed', {
          message: serverError(err) || t.value('team_detail_toast_invalid_code')
        }),
        color: 'error'
      })
    } finally {
      joiningTeam.value = false
    }
  }

  function viewTeam(teamId: string) {
    router.push(`/coaching/teams/${teamId}`)
  }

  async function createInvite() {
    generatingInvite.value = true
    try {
      loadedInvite.value = await $fetch<any, string & {}>('/api/coaching/invite', {
        method: 'POST'
      })
      toast.add({ title: t.value('team_detail_toast_invite_created'), color: 'success' })
    } catch (e: any) {
      toast.add({ title: serverError(e) || t.value('team_toast_code_failed'), color: 'error' })
    } finally {
      generatingInvite.value = false
    }
  }

  function confirmRemoveCoach(relationship: any) {
    coachToRemove.value = relationship.coach
    sharedTeamNames.value = (relationship.sharedTeams || [])
      .map((team: { name: string }) => team.name)
      .join(', ')
    leaveTeams.value = true
    isRemoveModalOpen.value = true
  }

  async function removeCoach() {
    if (!coachToRemove.value) return
    removingCoach.value = true
    try {
      await $fetch<any, string & {}>(`/api/coaching/coaches/${coachToRemove.value.id}`, {
        method: 'DELETE',
        query: sharedTeamNames.value && leaveTeams.value ? { leaveTeams: true } : undefined
      })
      toast.add({ title: t.value('team_toast_coach_removed'), color: 'success' })
      // Coaching pages in the menu depend on it
      void useUserStore().fetchUser(true)
      await fetchData()
      isRemoveModalOpen.value = false
    } catch (e) {
      toast.add({ title: t.value('team_toast_coach_remove_failed'), color: 'error' })
    } finally {
      removingCoach.value = false
    }
  }

  function formatFullDate(date: string) {
    return formatLocalizedDate(date, {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    })
  }

  await usePageLoad('coaching-team', fetchData)
</script>
