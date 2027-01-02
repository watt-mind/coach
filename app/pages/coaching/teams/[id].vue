<template>
  <UDashboardPanel id="team-dashboard">
    <template #header>
      <UDashboardNavbar>
        <template #leading>
          <UiBackButton to="/coaching/team" />
        </template>
        <template #right>
          <div class="flex items-center gap-2">
            <DashboardTriggerMonitorButton />
          </div>
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div v-if="loading" class="space-y-6">
        <USkeleton class="h-20 w-full rounded-xl" />
        <div class="grid grid-cols-1 md:grid-cols-3 gap-3 md:gap-6">
          <USkeleton v-for="i in 3" :key="i" class="h-40 w-full rounded-xl" />
        </div>
      </div>

      <div v-else-if="!team" class="p-12 text-center">
        <p class="text-muted">
          {{ t('team_detail_not_found', 'Team not found or access denied.') }}
        </p>
      </div>

      <div v-else class="space-y-6 pt-2">
        <!-- Team Header Card -->
        <div>
          <div class="flex flex-wrap items-center gap-2">
            <h1 class="text-2xl font-semibold tracking-tight text-highlighted">
              {{ team.name }}
            </h1>
            <UBadge v-if="myRole" color="neutral" variant="soft" class="font-semibold">
              {{ roleLabel(myRole) }}
            </UBadge>
            <UButton
              v-if="canManageMembers"
              color="neutral"
              variant="ghost"
              size="xs"
              icon="i-ph-pencil-simple-bold"
              :label="t('edit_team_title')"
              @click="isRenameModalOpen = true"
            />
            <CoachingEditNameModal
              v-model:open="isRenameModalOpen"
              :endpoint="`/api/coaching/teams/${team.id}`"
              :current="team"
              :title="t('edit_team_title')"
              :description="t('edit_team_desc')"
              :name-label="t('team_name_label')"
              @saved="refreshTeam"
            />
          </div>
          <p class="max-w-2xl mt-1 text-sm text-muted">
            {{ team.description || t('team_detail_no_description', 'No description provided.') }}
          </p>
        </div>

        <!-- Load failures for the roster/invites sub-requests. These must never be rendered as
             an empty roster or an empty invite list — a coach has to be able to tell "nothing
             pending" apart from "we could not load it". -->
        <div v-if="rosterError || invitesError" class="space-y-3">
          <UAlert
            v-if="rosterError"
            color="error"
            variant="soft"
            icon="i-ph-warning-bold"
            :title="t('team_detail_roster_error_title', 'Could not load the team roster')"
            :description="
              t(
                'team_detail_roster_error_desc',
                'We could not reach the server, so this team\'s athletes are not shown. This is a loading error — the roster itself is unchanged.'
              )
            "
          >
            <template #actions>
              <UButton
                color="error"
                variant="outline"
                size="xs"
                icon="i-ph-arrows-clockwise-bold"
                :label="t('team_detail_retry', 'Retry')"
                :loading="retryingRoster || refreshing"
                @click="
                  () => {
                    void retryRoster()
                  }
                "
              />
            </template>
          </UAlert>

          <UAlert
            v-if="invitesError"
            color="error"
            variant="soft"
            icon="i-ph-warning-bold"
            :title="t('team_detail_invites_error_title', 'Could not load pending invitations')"
            :description="
              t(
                'team_detail_invites_error_desc',
                'We could not reach the server, so this team\'s invite codes and share links are not shown. This is a loading error — any existing invites are still active.'
              )
            "
          >
            <template #actions>
              <UButton
                color="error"
                variant="outline"
                size="xs"
                icon="i-ph-arrows-clockwise-bold"
                :label="t('team_detail_retry', 'Retry')"
                :loading="retryingInvites || refreshing"
                @click="
                  () => {
                    void retryInvites()
                  }
                "
              />
            </template>
          </UAlert>
        </div>

        <!-- Dashboard Content -->
        <UTabs :items="tabs" class="w-full" :ui="{ leadingIcon: 'hidden sm:block' }">
          <!-- Roster Tab -->
          <template #roster>
            <div class="space-y-6 pt-4">
              <div class="flex items-center justify-between">
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('team_detail_roster_title', 'Team Roster') }}
                </h2>
                <UButton
                  v-if="['OWNER', 'ADMIN', 'COACH'].includes(myRole)"
                  color="neutral"
                  variant="outline"
                  :label="t('team_detail_add_athlete', 'Add Athlete')"
                  icon="i-ph-user-plus-bold"
                  size="xs"
                  @click="
                    () => {
                      void openQuickAddModal()
                    }
                  "
                />
              </div>

              <!-- On a roster load failure the alert above the tabs owns the message and the
                   retry; this empty state must stay hidden so it cannot be read as "no athletes". -->
              <div
                v-if="rosterError"
                class="text-center py-12 bg-muted rounded-xl border-2 border-dashed border-default"
              >
                <p class="text-sm text-muted font-medium">
                  {{
                    t('team_detail_roster_unavailable', 'Roster unavailable — see the error above.')
                  }}
                </p>
              </div>
              <div
                v-else-if="roster.length === 0"
                class="text-center py-12 bg-muted rounded-xl border-2 border-dashed border-default"
              >
                <UIcon name="i-ph-users-bold" class="w-12 h-12 text-dimmed mb-2" />
                <p class="text-muted">
                  {{ t('team_detail_roster_empty', 'No athletes in this team roster yet.') }}
                </p>
                <div
                  v-if="['OWNER', 'ADMIN', 'COACH'].includes(myRole)"
                  class="flex items-center justify-center gap-2 mt-4"
                >
                  <UButton
                    color="primary"
                    variant="link"
                    :label="t('team_detail_invite_with_code', 'Invite with Code')"
                    @click="
                      () => {
                        isInviteModalOpen = true
                      }
                    "
                  />
                  <span class="text-muted text-xs">{{ t('team_detail_or', 'or') }}</span>
                  <UButton
                    color="primary"
                    variant="link"
                    :label="t('team_detail_add_coached_athlete', 'Add Coached Athlete')"
                    @click="
                      () => {
                        void openQuickAddModal('connected')
                      }
                    "
                  />
                </div>
              </div>
              <div v-else class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 md:gap-6">
                <CoachingAthleteCard
                  v-for="rel in roster"
                  :key="rel.id"
                  :athlete="rel.athlete"
                  @view="viewAthlete"
                  @act-as="actAsAthlete"
                >
                  <template v-if="canManageMembers && rel.athlete?.id" #actions>
                    <UDropdownMenu :items="memberMenu(rel.athlete)" :content="{ align: 'end' }">
                      <UButton
                        color="neutral"
                        variant="ghost"
                        icon="i-ph-dots-three-bold"
                        size="sm"
                        :aria-label="`${$t({ key: 'actions', ns: 'a11y' })}: ${rel.athlete.name || rel.athlete.email}`"
                        :loading="removingMemberId === rel.athlete.id"
                      />
                    </UDropdownMenu>
                  </template>
                </CoachingAthleteCard>
              </div>

              <UCard
                v-if="canShareAthleteInvite"
                class="overflow-hidden"
                :ui="{ ...mobileListCardUi, body: 'p-4 sm:p-5' }"
              >
                <div class="flex flex-col xl:flex-row xl:items-center justify-between gap-6">
                  <div class="space-y-3 max-w-2xl">
                    <div class="space-y-1">
                      <h2 class="text-base font-semibold text-highlighted">
                        {{
                          t('team_detail_share_title', 'Invite Athletes to {name}', {
                            name: team.name
                          })
                        }}
                      </h2>
                      <p class="text-sm text-toned">
                        {{
                          t(
                            'team_detail_share_desc',
                            'Share one link or QR code so athletes can join the team directly. To add an athlete you already coach, or one who gave you their code, use “Add athlete”.'
                          )
                        }}
                      </p>
                    </div>

                    <div class="flex flex-col sm:flex-row gap-3">
                      <UFormField
                        :label="t('team_detail_auto_assign_group', 'Auto-Assign Group')"
                        :help="
                          t(
                            'team_detail_auto_assign_group_help',
                            'Optional: New athletes joining from this link will be added to the selected group.'
                          )
                        "
                        class="w-full sm:max-w-xs"
                      >
                        <USelect
                          v-model="shareInviteGroupId"
                          :items="shareInviteGroupOptions"
                          :placeholder="t('team_detail_no_auto_assignment', 'No auto-assignment')"
                          class="w-full"
                        />
                      </UFormField>

                      <div
                        v-if="shareableAthleteInvite?.group"
                        class="self-end text-xs font-semibold text-primary"
                      >
                        {{
                          t(
                            'team_detail_share_current_group',
                            'Current link adds athletes to {group}',
                            {
                              group: shareableAthleteInvite.group.name
                            }
                          )
                        }}
                      </div>
                    </div>
                  </div>

                  <div class="flex flex-col items-start gap-3 xl:min-w-[24rem]">
                    <div v-if="shareableAthleteInvite">
                      <CoachingInviteLink :code="shareableAthleteInvite.code" />
                    </div>
                    <p v-else class="text-sm text-muted">
                      {{
                        t(
                          'team_detail_share_placeholder',
                          'Generate a link to start inviting athletes'
                        )
                      }}
                    </p>

                    <UButton
                      :label="
                        shareableAthleteInvite
                          ? t('team_detail_generate_new_link', 'Generate New Invite Link')
                          : t('team_detail_generate_link', 'Generate Invite Link')
                      "
                      :color="shareableAthleteInvite ? 'neutral' : 'primary'"
                      :variant="shareableAthleteInvite ? 'outline' : 'solid'"
                      icon="i-ph-link-bold"
                      :loading="creatingAthleteInvite"
                      @click="
                        () => {
                          void createAthleteShareInvite()
                        }
                      "
                    />
                    <p v-if="shareableAthleteInvite" class="text-xs text-muted font-medium">
                      {{
                        t('team_detail_expires', 'Expires {when}', {
                          when: formatRelative(shareableAthleteInvite.expiresAt)
                        })
                      }}
                    </p>
                  </div>
                </div>
              </UCard>
            </div>
          </template>

          <!-- Groups Tab -->
          <template #groups>
            <div class="pt-4">
              <CoachingGroupManager
                v-model:active-group-id="activeGroupId"
                :groups="team.groups"
                :athletes="roster"
                :teams="[{ team, role: myRole }]"
                :default-team-id="team.id"
                @refresh="refreshTeam"
              />

              <!-- Filtered Roster View: who is in which group. The cards are on the roster tab. -->
              <ul
                v-if="filteredRoster.length"
                class="mt-6 divide-y divide-default rounded-xl border border-default bg-default"
              >
                <li v-for="rel in filteredRoster" :key="rel.id" class="flex items-center gap-3 p-3">
                  <UAvatar :src="rel.athlete?.image" :alt="rel.athlete?.name" />
                  <div class="min-w-0">
                    <button
                      v-if="rel.athlete?.canViewDetails !== false && !rel.athlete?.isMasked"
                      type="button"
                      class="line-clamp-2 break-words text-left text-sm font-semibold hover:underline"
                      @click="viewAthlete(rel.athlete)"
                    >
                      {{ rel.athlete?.name || rel.athlete?.email }}
                    </button>
                    <p v-else class="line-clamp-2 break-words text-sm font-semibold">
                      {{ rel.athlete?.name || t('athlete_card_teammate') }}
                    </p>
                    <p v-if="groupNames(rel.athlete?.id)" class="text-xs text-muted">
                      {{ groupNames(rel.athlete?.id) }}
                    </p>
                  </div>
                </li>
              </ul>
              <div
                v-if="activeGroupId !== 'all' && filteredRoster.length === 0"
                class="py-12 text-center bg-muted rounded-xl border border-default"
              >
                <p class="text-muted text-sm font-medium">
                  {{ t('athletes_no_group', 'No athletes assigned to this group yet.') }}
                </p>
              </div>
            </div>
          </template>

          <!-- Staff Tab -->
          <template #staff>
            <div class="space-y-4 pt-4">
              <div class="flex items-center justify-between">
                <h2 class="text-base font-semibold text-highlighted">
                  {{ t('team_detail_staff_title', 'Team Staff') }}
                </h2>
                <UButton
                  v-if="myRole && myRole !== 'OWNER'"
                  color="error"
                  variant="soft"
                  :label="t('team_detail_leave_team', 'Leave Team')"
                  icon="i-ph-sign-out-bold"
                  size="xs"
                  :loading="leavingTeam"
                  @click="
                    () => {
                      void leaveTeam()
                    }
                  "
                />
              </div>
              <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <UCard v-for="member in staffMembers" :key="member.id" :ui="mobileListCardUi">
                  <div class="flex items-center justify-between gap-3">
                    <div class="flex items-center gap-3 min-w-0">
                      <UAvatar :src="member.user.image" :alt="member.user.name" />
                      <div class="min-w-0">
                        <p class="font-semibold text-sm truncate">{{ member.user.name }}</p>
                        <p class="text-xs text-muted truncate">{{ member.user.email }}</p>
                      </div>
                    </div>
                    <div class="flex items-center gap-2 shrink-0">
                      <USelect
                        v-if="
                          canManageMembers &&
                          member.status === 'ACTIVE' &&
                          member.userId !== currentUserId &&
                          (member.role !== 'OWNER' || myRole === 'OWNER')
                        "
                        :model-value="member.role"
                        :aria-label="`${member.user.name || member.user.email}: ${$t({ key: 'role', ns: 'a11y' })}`"
                        :items="staffRoleOptions"
                        size="xs"
                        class="w-28"
                        @update:model-value="
                          (role) => {
                            void updateMemberRole(member.userId, String(role))
                          }
                        "
                      >
                        {{ roleLabel(member.role) }}
                      </USelect>
                      <UBadge v-else color="neutral" variant="soft" size="xs">{{
                        roleLabel(member.role)
                      }}</UBadge>
                      <UButton
                        v-if="canRemoveMember(member)"
                        color="error"
                        variant="ghost"
                        icon="i-ph-trash-bold"
                        size="xs"
                        :aria-label="t('team_detail_remove_member', 'Remove from team')"
                        :loading="removingMemberId === member.userId"
                        @click="
                          () => {
                            void removeMember(member.userId, member.user.name || member.user.email)
                          }
                        "
                      />
                    </div>
                  </div>
                </UCard>
              </div>
            </div>
          </template>

          <!-- Settings & Management -->
          <template #settings>
            <div class="space-y-8 pt-4">
              <!-- Invites Section -->
              <div v-if="['OWNER', 'ADMIN'].includes(myRole)">
                <div class="flex items-center justify-between mb-4">
                  <h2 class="text-base font-semibold text-highlighted">
                    {{ t('team_detail_invites_title', 'Pending Invitations') }}
                  </h2>
                  <UButton
                    color="neutral"
                    variant="outline"
                    :label="t('team_detail_create_invite', 'Create Invite')"
                    icon="i-ph-plus-bold"
                    size="xs"
                    @click="
                      () => {
                        isInviteModalOpen = true
                      }
                    "
                  />
                </div>

                <!-- Same rule as the roster: the alert above the tabs owns the message and the
                     retry, so "No active invites." can never stand in for a failed load. -->
                <div
                  v-if="invitesError"
                  class="text-center py-8 border-2 border-dashed border-default rounded-lg"
                >
                  <p class="text-sm text-muted font-medium">
                    {{
                      t(
                        'team_detail_invites_unavailable',
                        'Invitations unavailable — see the error above.'
                      )
                    }}
                  </p>
                </div>
                <div
                  v-else-if="invites.length === 0"
                  class="text-center py-8 border-2 border-dashed border-default rounded-lg"
                >
                  <p class="text-sm text-muted">
                    {{ t('team_detail_invites_empty', 'No active invites.') }}
                  </p>
                </div>
                <div
                  v-else
                  class="divide-y divide-default rounded-xl border border-default bg-default"
                >
                  <div
                    v-for="inv in invites"
                    :key="inv.id"
                    class="flex items-center justify-between gap-3 p-3"
                  >
                    <div class="min-w-0">
                      <div class="flex flex-wrap items-center gap-2">
                        <CoachingInviteLink :code="inv.code" />
                        <UBadge size="xs" color="neutral" variant="soft" class="font-semibold">
                          {{ roleLabel(inv.role) }}
                        </UBadge>
                        <UBadge
                          v-if="inv.group"
                          size="xs"
                          color="neutral"
                          variant="soft"
                          class="font-semibold"
                        >
                          {{ inv.group.name }}
                        </UBadge>
                      </div>
                      <p v-if="inv.email" class="mt-1 break-all pl-1 text-xs text-muted">
                        {{
                          t('team_detail_invite_restricted_to', 'Restricted to: {email}', {
                            email: inv.email
                          })
                        }}
                      </p>
                      <p class="text-2xs text-muted mt-1 pl-1">
                        {{
                          t('team_detail_expires', 'Expires {when}', {
                            when: formatRelative(inv.expiresAt)
                          })
                        }}
                      </p>
                    </div>
                    <UButton
                      color="error"
                      variant="ghost"
                      icon="i-ph-trash-bold"
                      size="xs"
                      :aria-label="t('team_detail_revoke_invite', 'Revoke invite')"
                      @click="
                        () => {
                          void revokeInvite(inv.id)
                        }
                      "
                    />
                  </div>
                </div>
              </div>

              <!-- Danger Zone / Leave -->
              <div v-if="myRole === 'OWNER'" class="pt-8 border-t border-default">
                <h2 class="text-base font-semibold text-error mb-2">
                  {{ t('team_detail_danger_zone', 'Danger Zone') }}
                </h2>
                <UCard :ui="{ ...mobileListCardUi, body: 'p-4' }">
                  <div
                    class="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p class="font-semibold text-sm">
                        {{ t('team_detail_delete_team', 'Delete Team') }}
                      </p>
                      <p class="text-xs text-muted">
                        {{
                          t(
                            'team_detail_delete_team_desc',
                            'Permanently delete this team and all its groups. This cannot be undone.'
                          )
                        }}
                      </p>
                    </div>
                    <UButton
                      color="error"
                      variant="soft"
                      class="shrink-0"
                      :label="t('team_detail_delete_team', 'Delete Team')"
                      @click="
                        () => {
                          void confirmDeleteTeam()
                        }
                      "
                    />
                  </div>
                </UCard>
              </div>
              <div v-else-if="myRole" class="pt-8 border-t border-default">
                <h2 class="text-base font-semibold text-highlighted mb-2">
                  {{ t('team_detail_membership', 'Membership') }}
                </h2>
                <UCard :ui="{ ...mobileListCardUi, body: 'p-4' }">
                  <div
                    class="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p class="font-semibold text-sm">
                        {{ t('team_detail_leave_team', 'Leave Team') }}
                      </p>
                      <p class="text-xs text-muted">
                        {{
                          t(
                            'team_detail_leave_team_desc',
                            'Remove yourself from this team. You will lose access to the roster.'
                          )
                        }}
                      </p>
                    </div>
                    <UButton
                      color="error"
                      variant="soft"
                      :label="t('team_detail_leave_team', 'Leave Team')"
                      :loading="leavingTeam"
                      @click="
                        () => {
                          void leaveTeam()
                        }
                      "
                    />
                  </div>
                </UCard>
              </div>
            </div>
          </template>
        </UTabs>
      </div>
    </template>
  </UDashboardPanel>

  <!-- Create Invite Modal -->
  <UModal
    v-model:open="isInviteModalOpen"
    :title="t('team_invite_modal_title', 'Invite Member to Team')"
    :description="
      t(
        'team_invite_modal_desc',
        'Generate a secure invitation code to add new staff or athletes to your team.'
      )
    "
  >
    <template #body>
      <div class="space-y-4">
        <UFormField
          :label="t('team_invite_modal_email_label', 'Restricted to Email')"
          :help="
            t(
              'team_invite_modal_email_help',
              'Optional: Restrict this invite to one email address. We\'ll email them the join link when provided.'
            )
          "
        >
          <UInput
            v-model="newInvite.email"
            type="email"
            placeholder="athlete@example.com"
            class="w-full"
          />
        </UFormField>
        <UFormField
          :label="t('team_invite_modal_role_label', 'Assign Role')"
          :help="
            t('team_invite_modal_role_help', 'Determine the level of access for the new member.')
          "
        >
          <USelect v-model="newInvite.role" :items="staffRoleOptions" class="w-full" />
        </UFormField>
        <UFormField
          v-if="newInvite.role === 'ATHLETE'"
          :label="t('team_invite_modal_group_label', 'Auto-Assign to Group')"
          :help="
            t(
              'team_invite_modal_group_help',
              'Optional: The member will be automatically added to this group upon joining.'
            )
          "
        >
          <USelect
            v-model="newInvite.groupId"
            :items="groupOptions"
            :placeholder="t('team_invite_modal_group_placeholder', 'None (Team Roster only)')"
            class="w-full"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <UButton
        :label="t('team_action_cancel', 'Cancel')"
        color="neutral"
        variant="outline"
        @click="
          () => {
            isInviteModalOpen = false
          }
        "
      />
      <UButton
        :label="t('team_invite_modal_submit', 'Generate Invite')"
        color="primary"
        :loading="creatingInvite"
        @click="
          () => {
            void createInvite()
          }
        "
      />
    </template>
  </UModal>

  <!-- Quick Add Athlete Modal -->
  <UModal
    v-model:open="isQuickAddModalOpen"
    :title="t('team_quickadd_title', 'Add Athlete')"
    :description="t('team_quickadd_desc', 'Onboard an athlete to your team workspace.')"
  >
    <template #body>
      <UTabs
        v-model="quickAddTab"
        value-key="slot"
        :items="quickAddTabs"
        class="w-full"
        :ui="{ leadingIcon: 'hidden sm:block', trigger: 'px-1.5 sm:px-3' }"
      >
        <template #share>
          <div class="space-y-4 pt-4">
            <p class="text-sm text-muted text-center">
              {{
                t(
                  'team_quickadd_share_desc',
                  'Send athletes a direct team join link, or let them scan the QR code from their phone.'
                )
              }}
            </p>

            <UFormField
              :label="t('team_detail_auto_assign_group', 'Auto-Assign Group')"
              :help="
                t(
                  'team_quickadd_group_help',
                  'Optional: Anyone joining from this link will be added to this group automatically.'
                )
              "
            >
              <USelect
                v-model="shareInviteGroupId"
                :items="shareInviteGroupOptions"
                :placeholder="t('team_detail_no_auto_assignment', 'No auto-assignment')"
                class="w-full"
              />
            </UFormField>

            <div class="rounded-xl bg-muted p-4 flex flex-col items-center gap-4">
              <div v-if="shareableAthleteInvite">
                <CoachingInviteLink :code="shareableAthleteInvite.code" />
              </div>
              <div v-else class="w-full text-center text-xs font-semibold text-primary">
                {{
                  t(
                    'team_quickadd_share_placeholder',
                    'Generate an athlete invite to unlock the share link and QR code'
                  )
                }}
              </div>

              <p
                v-if="shareableAthleteInvite?.group"
                class="text-xs font-semibold text-primary text-center"
              >
                {{
                  t('team_quickadd_current_group', 'Current invite adds athletes to {group}', {
                    group: shareableAthleteInvite.group.name
                  })
                }}
              </p>

              <UButton
                :label="
                  shareableAthleteInvite
                    ? t('team_detail_generate_new_link', 'Generate New Invite Link')
                    : t('team_detail_generate_link', 'Generate Invite Link')
                "
                color="primary"
                block
                :loading="creatingAthleteInvite"
                icon="i-ph-link-bold"
                @click="
                  () => {
                    void createAthleteShareInvite()
                  }
                "
              />
            </div>
          </div>
        </template>

        <template #connected>
          <div class="space-y-4 pt-4">
            <UFormField
              :label="t('team_quickadd_select_label', 'Select Athlete')"
              :help="
                t(
                  'team_quickadd_select_help',
                  'Only athletes you currently have a direct coaching relationship with are listed here.'
                )
              "
            >
              <USelect
                v-model="selectedAthleteToQuickAdd"
                :items="availableCoachedAthletes"
                :placeholder="
                  t('team_quickadd_select_placeholder', 'Select from your coached athletes...')
                "
                class="w-full"
              />
            </UFormField>
            <UButton
              :label="t('team_quickadd_add_to_team', 'Add to Team')"
              color="primary"
              block
              :loading="quickAdding"
              :disabled="!selectedAthleteToQuickAdd"
              @click="
                () => {
                  void quickAddAthlete()
                }
              "
            />
          </div>
        </template>

        <template #by-code>
          <div class="space-y-4 pt-4 text-center">
            <p class="text-sm text-muted">
              {{
                t(
                  'team_quickadd_by_code_desc',
                  'Enter the athlete\'s personal "Invite a Coach" code. They will be automatically connected to you AND added to this team.'
                )
              }}
            </p>
            <UFormField
              :label="t('team_quickadd_code_label', 'Athlete Code')"
              :help="
                t(
                  'team_quickadd_code_help',
                  'Invite codes are 10 characters long (for example AB12CD34EF).'
                )
              "
            >
              <UInput
                :model-value="athleteCodeToJoin"
                placeholder="INVITE-CODE"
                class="text-center text-xl w-full"
                @update:model-value="athleteCodeToJoin = extractInviteCode(String($event ?? ''))"
              />
            </UFormField>
            <UButton
              :label="t('team_quickadd_add_by_code', 'Add via Code')"
              color="primary"
              block
              :loading="quickAdding"
              :disabled="!athleteCodeToJoin"
              @click="
                () => {
                  void addAthleteByCode()
                }
              "
            />
          </div>
        </template>
      </UTabs>
    </template>
    <template #footer>
      <UButton
        :label="t('team_action_cancel', 'Cancel')"
        color="neutral"
        variant="outline"
        block
        @click="
          () => {
            isQuickAddModalOpen = false
          }
        "
      />
    </template>
  </UModal>
</template>

<script setup lang="ts">
  import { extractInviteCode } from '~/utils/invite-code'
  import { useTranslate } from '@tolgee/vue'
  import { mobileListCardUi } from '~/utils/mobile-surface-ui'

  const { serverError } = useServerMessage()

  const { t } = useTranslate('coaching')
  const { formatRelative } = useCoachingRelativeTime()

  definePageMeta({
    middleware: 'auth'
  })

  const route = useRoute()
  const router = useRouter()
  const toast = useToast()
  const coachingStore = useCoachingStore()
  const currentUserId = computed(() => useUserStore().user?.id)

  const team = usePageState<any>(`coaching-team:${route.params.id}:team`, () => null)
  useHead({ title: () => team.value?.name || t.value('nav_team') })

  const roster = usePageState<any[]>(`coaching-team:${route.params.id}:roster`, () => [])
  const isActiveInvite = useInviteExpiry()
  const loadedInvites = usePageState<any[]>(
    `coaching-team:${route.params.id}:loadedInvites`,
    () => []
  )
  const invites = computed(() => loadedInvites.value.filter(isActiveInvite))
  const rosterError = ref(false)
  const invitesError = ref(false)
  const retryingRoster = ref(false)
  const retryingInvites = ref(false)
  const refreshing = ref(false)
  const myCoachedAthletes = ref<any[]>([])
  const loading = usePageLoading(`coaching-team:${route.params.id}`)
  const fetchPage = usePageFetch()
  const creatingInvite = ref(false)
  const creatingAthleteInvite = ref(false)
  const isInviteModalOpen = ref(false)
  const isRenameModalOpen = ref(false)
  const isQuickAddModalOpen = ref(false)
  const quickAddTab = ref('share')
  const quickAdding = ref(false)
  const selectedAthleteToQuickAdd = ref('')
  const athleteCodeToJoin = ref('')
  const activeGroupId = ref('all')
  const shareInviteGroupId = ref<string | undefined>(undefined)
  const removingMemberId = ref<string | null>(null)
  const leavingTeam = ref(false)
  const updatingRoleId = ref<string | null>(null)

  const inviteRoleOptions = computed(() => [
    { label: t.value('team_role_athlete', 'Athlete'), value: 'ATHLETE' },
    { label: t.value('team_role_coach', 'Coach'), value: 'COACH' },
    { label: t.value('team_role_admin', 'Admin'), value: 'ADMIN' }
  ])

  const staffRoleOptions = computed(() => {
    if (!canManageMembers.value) return []
    return inviteRoleOptions.value.filter(
      ({ value }) => value !== 'ADMIN' || myRole.value === 'OWNER'
    )
  })

  function roleLabel(role: string) {
    if (role === 'OWNER') return t.value('team_role_owner', 'Owner')
    return inviteRoleOptions.value.find((option) => option.value === role)?.label ?? role
  }

  const quickAddTabs = computed(() => [
    {
      label: t.value('team_quickadd_tab_share', 'Share Invite'),
      slot: 'share',
      icon: 'i-ph-link-bold'
    },
    {
      label: t.value('team_quickadd_tab_connected', 'From My Athletes'),
      slot: 'connected',
      icon: 'i-ph-users-bold'
    },
    {
      label: t.value('team_quickadd_tab_by_code', 'By Invite Code'),
      slot: 'by-code',
      icon: 'i-ph-ticket-bold'
    }
  ])

  const newInvite = ref({
    email: '',
    role: 'ATHLETE' as any,
    groupId: undefined as string | undefined
  })

  const groupOptions = computed(() => {
    if (!team.value?.groups) return []
    return team.value.groups.map((g: any) => ({
      label: g.name,
      value: g.id
    }))
  })

  const shareInviteGroupOptions = computed(() => [
    { label: t.value('team_detail_no_auto_assignment', 'No auto-assignment'), value: undefined },
    ...groupOptions.value
  ])

  const canShareAthleteInvite = computed(() => ['OWNER', 'ADMIN', 'COACH'].includes(myRole.value))
  const canManageMembers = computed(() => ['OWNER', 'ADMIN'].includes(myRole.value || ''))

  const ownerCount = computed(
    () => team.value?.members?.filter((m: any) => m.role === 'OWNER').length || 0
  )

  function canRemoveMember(member: { userId: string; role: string }) {
    if (!canManageMembers.value) return false
    if (member.userId === currentUserId.value && member.role === 'OWNER' && ownerCount.value <= 1) {
      return false
    }
    return true
  }

  const shareableAthleteInvite = computed(() => {
    // An invite restricted to an email address refuses everyone else, so it is no share link.
    return invites.value.find((invite) => invite.role === 'ATHLETE' && !invite.email)
  })

  const tabs = computed(() => {
    const isStaff = ['OWNER', 'ADMIN', 'COACH'].includes(myRole.value)

    const items = []
    // Roster is visible to all members, but content is masked for non-staff
    items.push({
      label: t.value('team_detail_tab_roster', 'Roster'),
      slot: 'roster',
      icon: 'i-ph-users-bold'
    })

    if (isStaff) {
      items.push({
        label: t.value('team_detail_tab_groups', 'Groups'),
        slot: 'groups',
        icon: 'i-ph-squares-four-bold'
      })
    }

    items.push({
      label: t.value('team_detail_tab_staff', 'Staff'),
      slot: 'staff',
      icon: 'i-ph-graduation-cap-bold'
    })

    if (['OWNER', 'ADMIN'].includes(myRole.value)) {
      items.push({
        label: t.value('team_detail_tab_management', 'Management'),
        slot: 'settings',
        icon: 'i-ph-gear-six-bold'
      })
    } else if (myRole.value) {
      items.push({
        label: t.value('team_detail_tab_settings', 'Settings'),
        slot: 'settings',
        icon: 'i-ph-gear-six-bold'
      })
    }

    return items
  })

  const myRole = computed(() => {
    if (!team.value) return null
    const member = team.value.members.find((m: any) => m.userId === useUserStore().user?.id)
    return member?.role || null
  })

  const staffMembers = computed(() => {
    if (!team.value) return []
    return team.value.members.filter((m: any) => ['OWNER', 'ADMIN', 'COACH'].includes(m.role))
  })

  const filteredRoster = computed(() => {
    if (activeGroupId.value === 'all') return roster.value || []
    const group = team.value?.groups?.find((g: any) => g.id === activeGroupId.value)
    if (!group) return roster.value || []
    const memberIds = group.members?.map((m: any) => m.athleteId) || []
    return (roster.value || []).filter((rel) => rel.athlete && memberIds.includes(rel.athlete.id))
  })

  function groupNames(athleteId?: string) {
    return (team.value?.groups || [])
      .filter((g: any) => g.members?.some((m: any) => m.athleteId === athleteId))
      .map((g: any) => g.name)
      .join(', ')
  }

  function memberMenu(athlete: any) {
    return [
      {
        label: t.value('team_detail_remove_member', 'Remove from team'),
        icon: 'i-ph-trash-bold',
        color: 'error' as const,
        onSelect: () => void removeMember(athlete.id, athlete.name || athlete.email)
      }
    ]
  }

  const availableCoachedAthletes = computed(() => {
    if (!myCoachedAthletes.value) return []
    return myCoachedAthletes.value
      .filter((a) => a.athlete && !roster.value.some((r) => r.athlete?.id === a.athlete.id))
      .map((a) => ({
        label: a.athlete.name || a.athlete.email,
        value: a.athlete.id
      }))
  })

  async function openQuickAddModal(tab: 'share' | 'connected' = 'share') {
    quickAddTab.value = tab
    isQuickAddModalOpen.value = true
    try {
      const data = await $fetch<any, string & {}>('/api/coaching/athletes')
      myCoachedAthletes.value = data as any[]
    } catch (e) {
      console.error(e)
      toast.add({
        title: t.value('team_detail_toast_load_athletes_failed', 'Failed to load coached athletes'),
        color: 'error'
      })
    }
  }

  async function quickAddAthlete() {
    if (!selectedAthleteToQuickAdd.value) return
    quickAdding.value = true
    try {
      await $fetch<any, string & {}>(`/api/coaching/teams/${team.value.id}/members/add`, {
        method: 'POST',
        body: { athleteId: selectedAthleteToQuickAdd.value }
      })
      toast.add({
        title: t.value('team_detail_toast_athlete_added', 'Athlete added to team!'),
        color: 'success'
      })
      isQuickAddModalOpen.value = false
      selectedAthleteToQuickAdd.value = ''
      await refreshTeam()
    } catch (e) {
      toast.add({
        title: t.value('team_detail_toast_add_athlete_failed', 'Failed to add athlete'),
        color: 'error'
      })
    } finally {
      quickAdding.value = false
    }
  }

  async function addAthleteByCode() {
    if (!athleteCodeToJoin.value) return
    quickAdding.value = true
    try {
      await $fetch<any, string & {}>(`/api/coaching/teams/${team.value.id}/join-by-code`, {
        method: 'POST',
        body: { code: athleteCodeToJoin.value }
      })
      toast.add({
        title: t.value('team_detail_toast_athlete_added_code', 'Athlete added via code!'),
        color: 'success'
      })
      isQuickAddModalOpen.value = false
      athleteCodeToJoin.value = ''
      await refreshTeam()
    } catch (err: any) {
      toast.add({
        title: t.value('team_detail_toast_add_code_failed', 'Failed: {message}', {
          message: serverError(err) || t.value('team_detail_toast_invalid_code', 'Invalid code')
        }),
        color: 'error'
      })
    } finally {
      quickAdding.value = false
    }
  }

  // Roster and invites load independently so one transient failure does not blank the whole
  // page — but a failure is never rendered as "nothing here": the *Error flags drive an
  // explicit error state with a retry, and a successful empty response clears them.
  async function loadRoster() {
    const teamId = route.params.id as string
    try {
      const data = await fetchPage(`/api/coaching/teams/${teamId}/roster`)
      roster.value = (data as any[]) || []
      rosterError.value = false
      return true
    } catch (e) {
      if (import.meta.server) throw e
      console.error(e)
      roster.value = []
      rosterError.value = true
      return false
    }
  }

  async function loadInvites() {
    const teamId = route.params.id as string
    try {
      const data = await fetchPage(`/api/coaching/teams/${teamId}/invites`)
      loadedInvites.value = (data as any[]) || []
      invitesError.value = false
      return true
    } catch (e: any) {
      loadedInvites.value = []
      // Invite codes are withheld while acting as an athlete, so there is nothing to retry.
      if (e?.statusCode === 403) {
        invitesError.value = false
        return true
      }
      if (import.meta.server) throw e
      console.error(e)
      invitesError.value = true
      return false
    }
  }

  async function retryRoster() {
    retryingRoster.value = true
    try {
      const ok = await loadRoster()
      if (!ok) {
        toast.add({
          title: t.value(
            'team_detail_toast_roster_retry_failed',
            'Still unable to load the team roster'
          ),
          color: 'error'
        })
      }
    } finally {
      retryingRoster.value = false
    }
  }

  async function retryInvites() {
    retryingInvites.value = true
    try {
      const ok = await loadInvites()
      if (!ok) {
        toast.add({
          title: t.value(
            'team_detail_toast_invites_retry_failed',
            'Still unable to load pending invitations'
          ),
          color: 'error'
        })
      }
    } finally {
      retryingInvites.value = false
    }
  }

  async function refreshTeam() {
    const teamId = route.params.id as string
    refreshing.value = true
    try {
      await loadAll([
        fetchPage(`/api/coaching/teams/${teamId}`).then((data) => (team.value = data)),
        loadRoster(),
        loadInvites()
      ])
    } catch (e) {
      if (import.meta.server) throw e
      console.error(e)
      toast.add({
        title: t.value('team_detail_toast_team_load_failed', 'Failed to load team data'),
        color: 'error'
      })
    } finally {
      refreshing.value = false
    }
  }

  async function createInvite() {
    creatingInvite.value = true
    try {
      const payload = {
        ...newInvite.value,
        email: newInvite.value.email || undefined,
        groupId: newInvite.value.groupId || undefined
      }

      await $fetch<any, string & {}>(`/api/coaching/teams/${team.value.id}/invites`, {
        method: 'POST',
        body: payload
      })
      toast.add({
        title: t.value('team_detail_toast_invite_created', 'Invite code generated!'),
        color: 'success'
      })
      isInviteModalOpen.value = false
      newInvite.value = { email: '', role: 'ATHLETE', groupId: undefined }
      await refreshTeam()
    } catch (e) {
      toast.add({
        title:
          serverError(e) ||
          t.value('team_detail_toast_invite_create_failed', 'Failed to create invite'),
        color: 'error'
      })
    } finally {
      creatingInvite.value = false
    }
  }

  async function createAthleteShareInvite() {
    creatingAthleteInvite.value = true
    try {
      await $fetch<any, string & {}>(`/api/coaching/teams/${team.value.id}/invites`, {
        method: 'POST',
        body: {
          role: 'ATHLETE',
          groupId: shareInviteGroupId.value || undefined
        }
      })
      toast.add({
        title: t.value('team_detail_toast_invite_link_created', 'Invite link generated!'),
        color: 'success'
      })
      await refreshTeam()
    } catch (err: any) {
      toast.add({
        title:
          serverError(err) ||
          t.value('team_detail_toast_invite_link_failed', 'Failed to generate invite link'),
        color: 'error'
      })
    } finally {
      creatingAthleteInvite.value = false
    }
  }

  async function revokeInvite(inviteId: string) {
    try {
      await $fetch<any, string & {}>(`/api/coaching/teams/${team.value.id}/invites`, {
        method: 'DELETE',
        body: { inviteId }
      })
      toast.add({
        title: t.value('team_detail_toast_invite_revoked', 'Invite revoked'),
        color: 'success'
      })
      await refreshTeam()
    } catch (e) {
      toast.add({
        title: t.value('team_detail_toast_invite_revoke_failed', 'Failed to revoke invite'),
        color: 'error'
      })
    }
  }

  function viewAthlete(athlete: any) {
    if (athlete?.canViewDetails === false || athlete?.isMasked) return
    router.push(`/coaching/athletes/${athlete.id}`)
  }

  function actAsAthlete(athlete: any) {
    if (!athlete?.id || athlete?.canViewDetails === false || athlete?.isMasked) return
    const name = athlete.name || athlete.email || t.value('team_role_athlete', 'Athlete')
    coachingStore.startActingAs(athlete.id, name)
  }

  async function removeMember(userId: string, displayName?: string) {
    if (!team.value?.id || !userId) return
    const label = displayName || t.value('team_detail_this_member', 'this member')
    if (
      !confirm(
        t.value('team_detail_confirm_remove_member', 'Remove {name} from the team?', {
          name: label
        })
      )
    )
      return

    removingMemberId.value = userId
    try {
      await $fetch<any, string & {}>(`/api/coaching/teams/${team.value.id}/members/${userId}`, {
        method: 'DELETE'
      })
      toast.add({
        title: t.value('team_detail_toast_member_removed', 'Member removed'),
        color: 'success'
      })
      if (userId === currentUserId.value) {
        await router.push('/coaching/team')
        return
      }
      await refreshTeam()
    } catch (err: any) {
      toast.add({
        title:
          serverError(err) ||
          t.value('team_detail_toast_member_remove_failed', 'Failed to remove member'),
        color: 'error'
      })
    } finally {
      removingMemberId.value = null
    }
  }

  async function leaveTeam() {
    if (!team.value?.id || !currentUserId.value) return
    if (
      !confirm(
        t.value('team_detail_confirm_leave', 'Leave "{name}"? You will lose access to this team.', {
          name: team.value.name
        })
      )
    )
      return

    leavingTeam.value = true
    try {
      await $fetch<any, string & {}>(
        `/api/coaching/teams/${team.value.id}/members/${currentUserId.value}`,
        {
          method: 'DELETE'
        }
      )
      toast.add({
        title: t.value('team_detail_toast_left_team', 'You left the team'),
        color: 'success'
      })
      await router.push('/coaching/team')
    } catch (err: any) {
      toast.add({
        title:
          serverError(err) || t.value('team_detail_toast_leave_failed', 'Failed to leave team'),
        color: 'error'
      })
    } finally {
      leavingTeam.value = false
    }
  }

  async function updateMemberRole(userId: string, role: string) {
    if (!team.value?.id || !userId || !role) return
    updatingRoleId.value = userId
    try {
      await $fetch<any, string & {}>(`/api/coaching/teams/${team.value.id}/members/${userId}`, {
        method: 'PATCH',
        body: { role }
      })
      toast.add({
        title: t.value('team_detail_toast_role_updated', 'Role updated'),
        color: 'success'
      })
      await refreshTeam()
    } catch (err: any) {
      toast.add({
        title:
          serverError(err) ||
          t.value('team_detail_toast_role_update_failed', 'Failed to update role'),
        color: 'error'
      })
    } finally {
      updatingRoleId.value = null
    }
  }

  async function confirmDeleteTeam() {
    if (
      !confirm(
        t.value(
          'team_detail_confirm_delete',
          'Are you sure you want to delete "{name}"? This cannot be undone.',
          { name: team.value.name }
        )
      )
    )
      return

    try {
      await $fetch<any, string & {}>(`/api/coaching/teams/${team.value.id}`, { method: 'DELETE' })
      toast.add({
        title: t.value('team_detail_toast_team_deleted', 'Team deleted'),
        color: 'success'
      })
      await router.push('/coaching/team')
    } catch (err: any) {
      toast.add({
        title:
          serverError(err) ||
          t.value('team_detail_toast_team_delete_failed', 'Failed to delete team'),
        color: 'error'
      })
    }
  }

  await usePageLoad(`coaching-team:${route.params.id}`, async () => {
    await refreshTeam()
    loading.value = false
  })
</script>
