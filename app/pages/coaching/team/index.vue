<template>
  <UDashboardPanel id="coaching-team">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
        <template #title>
          <CoachingNavbarLinks />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <ClientOnly>
              <DashboardTriggerMonitorButton />
            </ClientOnly>
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="p-0 sm:p-6 space-y-8">
        <div class="px-4 sm:px-0">
          <h1 class="text-4xl font-black text-gray-900 dark:text-white uppercase tracking-tight">
            {{ tr('team_title', 'My Coaches & Teams') }}
          </h1>
          <p
            class="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-[0.2em] mt-1 italic"
          >
            {{ tr('team_subtitle', 'Your Personal Coaching & Mentorship Network') }}
          </p>
        </div>

        <!-- 1. My Coaches List -->
        <div>
          <h2 class="text-xl font-bold text-gray-900 dark:text-white mb-4 px-4 sm:px-0">
            {{ t('team_my_coaches') }}
          </h2>

          <div v-if="loading" class="space-y-0 sm:space-y-4">
            <UCard v-for="i in 2" :key="i" :ui="mobileListCardUi">
              <div class="flex items-center gap-3">
                <USkeleton class="h-10 w-10 rounded-full" />
                <USkeleton class="h-4 w-48" />
              </div>
            </UCard>
          </div>

          <div
            v-else-if="coaches.length === 0"
            class="text-center py-12 bg-neutral-50 dark:bg-neutral-800/30 rounded-none sm:rounded-lg border-y sm:border border-gray-100 dark:border-gray-800 px-4"
          >
            <div class="bg-neutral-100 dark:bg-neutral-800 p-3 rounded-full mb-3 inline-block">
              <UIcon name="i-heroicons-academic-cap" class="w-6 h-6 text-neutral-400" />
            </div>
            <p class="text-neutral-500 text-sm">{{ t('team_no_coaches') }}</p>
          </div>

          <div v-else class="space-y-0 sm:space-y-3">
            <UCard
              v-for="rel in coaches"
              :key="rel.id"
              :ui="{ ...mobileListCardUi, body: 'p-3 sm:p-4' }"
            >
              <div class="flex items-center justify-between gap-3">
                <div class="flex items-center gap-3 min-w-0">
                  <UAvatar :src="rel.coach.image" :alt="rel.coach.name" />
                  <div class="min-w-0">
                    <p class="font-bold text-sm">{{ rel.coach.name }}</p>
                    <p class="text-xs text-neutral-500 truncate">{{ rel.coach.email }}</p>
                    <p v-if="rel.createdAt" class="text-[10px] text-neutral-400 mt-1">
                      {{ t('team_connected_on', { date: formatFullDate(rel.createdAt) }) }}
                    </p>
                    <p class="text-[11px] text-neutral-500 mt-1">
                      {{ t('team_coach_access') }}
                    </p>
                  </div>
                </div>
                <UButton
                  color="error"
                  variant="ghost"
                  size="xs"
                  icon="i-heroicons-trash"
                  :label="t('team_remove')"
                  @click="
                    () => {
                      void confirmRemoveCoach(rel.coach)
                    }
                  "
                />
              </div>
            </UCard>
          </div>
        </div>

        <!-- 2. Invite Section -->
        <UCard
          class="overflow-hidden border-2 border-primary-500/20 bg-primary-50/30 dark:bg-primary-950/10"
          :ui="{ ...mobileListCardUi, body: 'p-4 sm:p-6' }"
        >
          <div class="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div class="space-y-1">
              <h3 class="text-lg font-bold text-gray-900 dark:text-white">
                {{ tr('team_invite_title', 'Invite a Coach') }}
              </h3>
              <p class="text-sm text-neutral-600 dark:text-neutral-400 max-w-md">
                {{
                  tr(
                    'team_invite_desc',
                    'Give this code to your coach so they can connect to your account and manage your training.'
                  )
                }}
              </p>
            </div>

            <div class="flex flex-col items-center gap-3">
              <div v-if="invite.code">
                <CoachingInviteLink :code="invite.code" />
              </div>
              <div
                v-else-if="loadingInvite"
                class="h-14 w-48 bg-gray-200 animate-pulse rounded-lg"
              />

              <UButton
                v-if="!invite.code"
                color="primary"
                :label="t('team_generate_code')"
                icon="i-heroicons-plus"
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
                  icon="i-heroicons-arrow-path"
                  size="xs"
                  class="font-bold"
                  :loading="generatingInvite"
                  @click="
                    () => {
                      void createInvite()
                    }
                  "
                />
                <p class="text-[10px] text-neutral-500 uppercase font-bold">
                  {{ t('team_detail_expires', { when: formatFullDate(invite.expiresAt) }) }}
                </p>
              </template>
            </div>
          </div>
        </UCard>

        <!-- 3. My Teams Section (For Coaches) -->
        <div>
          <div class="flex flex-wrap items-center justify-between gap-2 mb-4 px-4 sm:px-0">
            <h2 class="text-xl font-bold text-gray-900 dark:text-white">
              {{ t('team_professional_teams') }}
            </h2>
            <div class="flex items-center gap-2">
              <UButton
                color="neutral"
                variant="outline"
                :label="t('join_title_team')"
                icon="i-heroicons-ticket"
                size="xs"
                class="font-bold"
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
                icon="i-heroicons-plus"
                size="xs"
                class="font-bold"
                @click="
                  () => {
                    isCreateTeamModalOpen = true
                  }
                "
              />
            </div>
          </div>

          <div v-if="loadingTeams" class="grid grid-cols-1 md:grid-cols-2 gap-0 md:gap-4">
            <USkeleton v-for="i in 2" :key="i" class="h-32 w-full rounded-none sm:rounded-xl" />
          </div>

          <div
            v-else-if="teams.length === 0"
            class="text-center py-12 bg-neutral-50 dark:bg-neutral-800/30 rounded-none sm:rounded-xl border-y sm:border-2 border-dashed border-gray-200 dark:border-gray-800 px-4"
          >
            <div class="bg-neutral-100 dark:bg-neutral-800 p-3 rounded-full mb-3 inline-block">
              <UIcon name="i-heroicons-shield-check" class="w-6 h-6 text-neutral-400" />
            </div>
            <p class="text-neutral-500 text-sm">{{ t('team_no_teams') }}</p>
            <div class="flex items-center justify-center gap-2 mt-4">
              <UButton
                color="primary"
                variant="link"
                :label="t('team_start')"
                @click="
                  () => {
                    isCreateTeamModalOpen = true
                  }
                "
              />
              <span class="text-neutral-400 text-xs">{{ t('team_detail_or') }}</span>
              <UButton
                color="primary"
                variant="link"
                :label="t('team_join_with_code')"
                @click="
                  () => {
                    isJoinTeamModalOpen = true
                  }
                "
              />
            </div>
          </div>

          <div v-else class="grid grid-cols-1 md:grid-cols-2 gap-0 md:gap-4">
            <UCard
              v-for="membership in teams"
              :key="membership.id"
              :ui="mobileListCardUi"
              class="hover:ring-2 hover:ring-primary-500 transition-all cursor-pointer group"
              @click="
                () => {
                  void viewTeam(membership.team.id)
                }
              "
            >
              <div class="flex items-start justify-between">
                <div class="space-y-1">
                  <h3
                    class="font-bold text-lg text-gray-900 dark:text-white group-hover:text-primary-600 transition-colors"
                  >
                    {{ membership.team.name }}
                  </h3>
                  <p class="text-xs text-neutral-500 line-clamp-2">
                    {{ membership.team.description || t('team_detail_no_description') }}
                  </p>
                </div>
                <UBadge color="neutral" variant="subtle" size="xs" class="font-bold uppercase">
                  {{ roleLabel(membership.role) }}
                </UBadge>
              </div>

              <div
                class="mt-4 flex items-center gap-4 text-[10px] font-black uppercase text-neutral-400"
              >
                <div class="flex items-center gap-1">
                  <UIcon name="i-heroicons-users" />
                  {{ t('team_member_count', { count: membership.team._count?.members || 0 }) }}
                </div>
                <div class="flex items-center gap-1">
                  <UIcon name="i-heroicons-rectangle-group" />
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
    :description="t('team_remove_coach_desc', { name: coachToRemove?.name ?? '' })"
  >
    <template #footer>
      <UButton
        :label="t('team_action_cancel')"
        color="neutral"
        variant="ghost"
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
  <UModal
    v-model:open="isCreateTeamModalOpen"
    :title="t('team_create_title')"
    :description="t('team_create_desc')"
  >
    <template #body>
      <div class="space-y-4">
        <UFormField :label="t('team_name_label')" :help="t('team_name_help')">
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
        variant="ghost"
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
  </UModal>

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
            v-model="joinCode"
            placeholder="INVITE-CODE"
            class="font-mono uppercase text-center text-xl w-full"
            maxlength="10"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('team_action_cancel')"
        color="neutral"
        variant="ghost"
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
  import { useTranslate } from '@tolgee/vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'
  const { tr } = useCoachingI18n()
  const { t } = useTranslate('coaching')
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

  const coaches = ref<any[]>([])
  const teams = ref<any[]>([])
  const invite = ref<any>({ status: 'NONE' })

  const loading = ref(true)
  const loadingTeams = ref(true)
  const loadingInvite = ref(false)
  const generatingInvite = ref(false)
  const removingCoach = ref(false)
  const creatingTeam = ref(false)
  const joiningTeam = ref(false)

  const isRemoveModalOpen = ref(false)
  const isCreateTeamModalOpen = ref(false)
  const isJoinTeamModalOpen = ref(false)
  const coachToRemove = ref<any>(null)

  const newTeam = ref({
    name: '',
    description: ''
  })
  const joinCode = ref('')

  const toast = useToast()
  const router = useRouter()

  async function fetchData() {
    loading.value = true
    loadingTeams.value = true
    try {
      const [coachesData, inviteData, teamsData] = await Promise.all([
        $fetch<any, string & {}>('/api/coaching/coaches'),
        // The invite code is withheld while acting as an athlete; load the rest of the page.
        $fetch<any, string & {}>('/api/coaching/invite').catch((e) => {
          if (e?.statusCode === 403) return { status: 'NONE' }
          throw e
        }),
        $fetch<any, string & {}>('/api/coaching/teams')
      ])
      coaches.value = coachesData as any[]
      invite.value = inviteData
      teams.value = teamsData as any[]
    } catch (e) {
      console.error(e)
      toast.add({ title: t.value('team_toast_load_failed'), color: 'error' })
    } finally {
      loading.value = false
      loadingTeams.value = false
    }
  }

  async function createTeam() {
    if (!newTeam.value.name) return
    creatingTeam.value = true
    try {
      await $fetch<any, string & {}>('/api/coaching/teams', {
        method: 'POST',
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
        body: { code: joinCode.value.toUpperCase() }
      })
      toast.add({ title: t.value('join_toast_team'), color: 'success' })
      isJoinTeamModalOpen.value = false
      joinCode.value = ''
      await fetchData()
    } catch (err: any) {
      toast.add({
        title: t.value('join_toast_failed', {
          message: err.data?.message || t.value('team_detail_toast_invalid_code')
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
      invite.value = await $fetch<any, string & {}>('/api/coaching/invite', { method: 'POST' })
      toast.add({ title: t.value('team_detail_toast_invite_created'), color: 'success' })
    } catch (e: any) {
      toast.add({ title: e.data?.message || t.value('team_toast_code_failed'), color: 'error' })
    } finally {
      generatingInvite.value = false
    }
  }

  function confirmRemoveCoach(coach: any) {
    coachToRemove.value = coach
    isRemoveModalOpen.value = true
  }

  async function removeCoach() {
    if (!coachToRemove.value) return
    removingCoach.value = true
    try {
      await $fetch<any, string & {}>(`/api/coaching/coaches/${coachToRemove.value.id}`, {
        method: 'DELETE'
      })
      toast.add({ title: t.value('team_toast_coach_removed'), color: 'success' })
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

  onMounted(fetchData)
</script>
