/**
 * English texts the server writes that people read in the web app, each under a stable code.
 * The server sends the English unchanged and adds the code; the web app translates by code
 * (app/i18n/<language>/server-errors.json). `{name}` stands for a value filled in at run time.
 */
export const SERVER_MESSAGES = {
  unauthorized: 'Unauthorized',
  forbidden: 'Forbidden',
  access_denied: 'Access denied',
  account_deactivated: 'Account deactivated',
  developer_account_limit:
    'Developer accounts only hold test data. Switch to an athlete account to do this.',
  developer_statement_required: 'Accept the developer statement to continue',
  account_already_set_up: 'This account is already set up',
  account_changed: 'The active account has changed since this page was loaded',
  athlete_access_denied: 'You do not have permission to access this athlete.',
  workout_not_found: 'Workout not found',
  planned_workout_not_found: 'Planned workout not found',
  workout_linked_elsewhere: 'This workout was linked to another planned workout in the meantime.',
  workout_outside_training_week: 'The workout does not fall within that training week',
  rest_day_no_steps: 'A rest day has no workout steps to generate',
  plan_not_found: 'Plan not found',
  plan_proposal_stale: 'Your plan has changed in the meantime, so this suggestion no longer fits.',
  folder_not_found: 'Folder not found',
  template_not_found: 'Workout template not found',
  chat_room_not_found: 'Room not found or access denied',
  turn_not_found: 'Turn not found.',
  share_link_expired: 'Share link has expired',
  share_link_not_found: 'Plan share link not found.',
  wellness_record_exists: 'A wellness record already exists for that date.',
  chat_read_only: 'This chat is read-only. Please start a new chat.',
  chat_edit_own_only: 'You can only edit your own messages',
  chat_message_too_long: 'Message is too long',
  chat_regenerate_running: 'Cannot regenerate while a downstream response is still running.',
  chat_report_coach_only: 'Only answers from the coach can be reported.',
  chat_resume_interrupted_only: 'Only interrupted turns can be resumed.',
  chat_draft_cancelled:
    'This draft was cancelled by a later message. Ask for it again if you still need it.',
  chat_answer_cut_off:
    'This answer was cut off before it was complete. Please try again or ask for a shorter answer.',
  chat_approval_not_found: 'Approval request not found for this chat room.',
  chat_uncertain_change:
    'This response stopped while saving a change, so the change may already be saved. Check your data, then send a new message if it is missing.',
  telegram_help:
    '⚡ *Coach Watts Telegram Help*\n\n/help – Show this help\n/roominfo – Show the current chat ID\n/start – Restart or link your account\n\nSend me a message about your training, nutrition or workouts.',
  telegram_connected:
    "🚴 *Connected!* I'm Coach Watts.\n\nAsk me anything about your training, nutrition or recovery.",
  telegram_link_expired:
    'This link has expired or is not valid. Create a new one in the web app under Settings > Apps.',
  telegram_welcome_back: 'Welcome back! What would you like to know?',
  telegram_not_linked:
    'Welcome to Coach Watts! To chat with me here, connect Telegram in the web app under Settings > Apps.',
  telegram_deactivated: 'This account has been deactivated.',
  telegram_needs_approval:
    "This needs your approval, which Telegram can't show, so I haven't done it. Ask me again in the chat of the web or mobile app.",
  telegram_part_needs_approval:
    "One step of your request needs your approval, which Telegram can't show, so I left out only that step. Ask me for it in the chat of the web or mobile app.",
  telegram_limit: "You've reached your plan's chat limit, so I can't answer this one.",
  telegram_retry_minutes: 'Please try again in about {count} min.',
  telegram_retry_hours: 'Please try again in about {count} h.',
  telegram_upgrade: 'For a higher limit, upgrade in the web app under Settings > Billing.',
  telegram_failed: "Something went wrong and I couldn't answer. Please try again in a few minutes.",
  telegram_interrupted:
    "I was interrupted and couldn't finish your last request. Part of it may already be saved, so please check and ask me again.",
  telegram_waited_too_long:
    "Your message waited too long, so I didn't work on it. Nothing was changed. Please send it again.",
  chat_processing_failed: 'Could not process the message. Please try again.',
  chat_turn_unfinished: 'The coach could not finish this answer. Please try again.',
  chat_no_first_output: 'No response started within 60 seconds.',
  chat_timed_out: 'Response timed out before completion.',
  chat_turn_failed: 'Chat turn failed.',
  chat_turn_failed_before_start: 'Chat turn failed before execution.',
  chat_turn_aborted: 'Turn aborted.',
  chat_turn_taken_over: 'Turn ownership changed during execution.',
  chat_interrupted_change_unknown:
    'Turn interrupted because a mutating tool may have completed during worker restart.',
  chat_interrupted_after_changes: 'Turn interrupted after some of its changes were saved.',
  chat_interrupted_retries: 'Turn interrupted after recovery attempts were exhausted.',
  chat_draft_replaced: 'This draft was replaced by a newer one. Use the newer draft.',
  chat_approval_outdated:
    'The data this applies to was changed after it was prepared. Nothing was saved. Check the current data and ask for the change again.',
  chat_approval_unchecked:
    'The current data could not be read when this was prepared, so it cannot be checked now. Nothing was saved. Ask for the change again.',
  chat_change_declined: 'Cancelled. Nothing was changed.',
  chat_tool_done: 'Done: {tool}.',
  chat_tool_done_named: 'Done: {tool} ({name}).',
  chat_tool_started: 'Started: {tool}. The result will follow shortly.',
  chat_entry_changed:
    'This entry is now {entry}. Nothing was deleted. Call get_nutrition_log and confirm the entry.',
  chat_drink_volume_invalid: 'Use a positive volume_ml or pass only item_id. Nothing was deleted.',
  chat_start_changed:
    'This workout now starts at {now}. The request assumed a start at {seen}. Nothing was changed. Ask the athlete before moving it.',
  chat_start_added:
    'This workout now starts at {now}. The request assumed no start time. Nothing was changed. Ask the athlete before moving it.',
  chat_start_removed:
    'This workout is now scheduled without a start time. The request assumed a start at {seen}. Nothing was changed. Ask the athlete before moving it.',
  chat_observed_time:
    'Pass the original start time in current_time_of_day or "" for no time. Nothing changed.',
  chat_fixed_workout_date:
    'Use resolve_temporal_reference first and pass YYYY-MM-DD for a completed workout.',
  chat_workout_changed:
    'This workout changed. Nothing was saved. Read the workout again and ask the athlete before retrying.',
  chat_note_unchanged: 'The notes are unchanged. Nothing was added.',
  chat_food_limit: 'For {food} — {reason} Nothing was saved.',
  chat_scaled_load: 'The scaled weekly load exceeds 10,000. Pass tss_target with the volume.',
  chat_date_offset: 'Applied {offset} day(s) to {day} and got {result}.',
  chat_intervals_failed:
    'The workout was saved, but interval generation failed to start. Retry only the intervals.',
  chat_intervals_quota:
    "Workout saved without steps: your plan's allowance for generating intervals is used up. Add them once it refills.",
  chat_load_warning:
    'Saved, but this is far more than you are used to: {reasons}. Such jumps raise the risk of injury and overload. Ask me for a lighter version if you like.',
  chat_load_run:
    'this run lasts {minutes} minutes, the longest of the last six weeks {longest} minutes, and up to {max} minutes would be a safe step',
  chat_load_week_minutes:
    'the week from {week} now has {minutes} minutes of training, against {usual} minutes a week lately',
  chat_load_week_tss:
    'the week from {week} now has a load of {tss} TSS, against {usual} a week lately',
  chat_load_target_minutes:
    "the week's target is now {minutes} minutes, against {usual} minutes a week lately, and up to {max} minutes would be a safe step",
  chat_load_target_tss:
    "the week's target is now {tss} TSS, against {usual} a week lately, and up to {max} would be a safe step",
  chat_tool_failed: "I couldn't complete {tool}: {reason}",
  chat_sync_pending:
    'Saved here, but Intervals.icu does not have this change yet. The sync is still pending.',
  chat_intervals_queued: 'The intervals are still being generated.',
  chat_delete_pending: 'Workout deleted. It will be removed from Intervals.icu automatically.',
  chat_delete_kept_race:
    'Workout deleted here. It belongs to a race in Intervals.icu, so the next sync brings it back unless the race is deleted.',
  chat_delete_kept_imported:
    'Workout deleted here. It was imported, so it stays in Intervals.icu; syncing does not bring it back.',
  chat_zones_not_moved:
    'Some zones are custom, so they did not follow the new threshold and still have their old bounds. You can recalculate them in Settings under Sports.',
  chat_day_totals:
    'New totals of the day: {calories} kcal, {carbs} g carbs, {protein} g protein, {fat} g fat, {water} ml fluid.',
  chat_part_failed:
    'One part reported an error: {steps}. Please check the result, or ask me to try that part again.',
  chat_stopped_early: 'The answer stopped early, so check that everything you asked for was saved.',
  chat_question_open:
    'The answer stopped early. If your question is still open, please ask it again.',
  chat_not_finished:
    "I couldn't finish this response after reconnecting. No completed changes were retried; please try the request again.",
  chat_empty_answer:
    'I hit a response issue while processing that. Please retry your last message.',
  chat_analysis_running:
    'Deep analysis for {title} is still generating.\n\nI have the session loaded. Ask again shortly for the full breakdown.',
  chat_analysis_missing:
    'Deep analysis for {title} is not available yet.\n\nI can still cover the raw session metrics now, and the full analysis can be queued from this workout.',
  chat_analysis_failed:
    'Deep analysis for {title} is not available yet (the previous attempt failed).\n\nI can still cover the raw session metrics now, and the full analysis can be queued from this workout.',
  chat_analysis_outdated:
    'The workout was edited after this analysis, so it describes the old values.',
  chat_no_workouts: 'No matching workouts found.',
  chat_no_wellness: 'No wellness metrics were found for that period.',
  chat_list_partial: 'Showing {shown} of {count} workouts.',
  chat_wellness_partial:
    'Listing only the newest {shown} of {count} recorded days, {start} to {end}.',
  chat_wellness_trend: 'Averages of the whole period (older half → newer half): {values}',
  memory_updated: 'Updated memory.',
  memory_saved: 'Saved to memory.',
  memory_removed: 'Memory removed.',
  memory_saved_one: 'Saved 1 memory from this conversation.',
  memory_saved_many: 'Saved {count} memories from this conversation.',
  chat_quota_exceeded: 'Chat quota exceeded.',
  ai_feature_quota_exceeded:
    'You have used up the AI allowance for this feature. Try again later or upgrade your plan.',
  quota_exceeded: 'Quota exceeded for {operation}. Upgrade your plan for higher limits.',
  ai_daily_ceiling: 'Too many AI requests in the last 24 hours. Try again later.',
  transcribe_quota_exceeded:
    'Chat quota exceeded. Voice transcription is unavailable until your limit resets.',
  tts_quota_exceeded:
    'Read-aloud quota exceeded. Text-to-speech is unavailable until your limit resets.',
  voice_note_quota_exceeded:
    'Voice note quota exceeded. Voice transcription is unavailable until your limit resets.',
  audio_too_large: 'Audio file too large. Max 20MB.',
  audio_type_unsupported: 'Unsupported audio type: {type}',
  no_file_uploaded: 'No file uploaded',
  file_type_unsupported:
    'Invalid file type: {type}. Only supported image and video files are allowed.',
  invite_rate_limited: 'Too many invite attempts. Please try again shortly.',
  invite_invalid: 'Invalid or expired invite code',
  invitation_invalid: 'Invalid or expired invitation code',
  invite_other_email: 'This invite is restricted to another email address',
  invite_not_found: 'Invite not found',
  invite_email_invalid: 'Enter a valid email address',
  invite_yourself: 'You cannot invite yourself',
  invite_own_email: 'You cannot invite your own email address',
  coach_yourself: 'You cannot coach yourself',
  request_coaching_self: 'You cannot request coaching from yourself',
  already_connected_coach: 'You are already connected with this coach',
  coaching_request_pending: 'You already have a pending request with this coach',
  already_connected_athlete: 'This athlete is already connected to you',
  request_already_reviewed: 'Request already reviewed',
  request_not_found: 'Request not found',
  team_permissions: 'Insufficient permissions in team',
  team_add_coached_only: 'You must be coaching this athlete to add them directly',
  team_access_denied: 'You do not have access to this team',
  team_invite_staff_admins_only: 'Only admins can invite staff members',
  team_invite_admin_owners_only: 'Only team owners can invite admins',
  team_revoke_athlete_only: 'Coaches can only revoke athlete invites',
  team_remove_admins_only: 'Only owners and admins can remove members',
  team_remove_owner_owners_only: 'Only owners can remove other owners',
  team_last_owner: 'Cannot demote the last team owner',
  team_role_admins_only: 'Only owners and admins can change roles',
  team_demote_owner_owners_only: 'Only owners can demote other owners',
  team_assign_admin_owners_only: 'Only team owners can assign admin role',
  group_not_in_team: 'Selected group does not belong to this team',
  group_not_owned: 'You do not own this group',
  group_permissions: 'Insufficient permissions for this team group',
  group_athlete_not_coached: 'Athlete must be coached by you or be in the same team',
  group_private_coached_only: 'You can only add athletes you are coaching to private groups',
  relationship_reactivate_suspender_only:
    'Only the person who suspended this coaching relationship can reactivate it',
  acting_coaching_access: 'Coaching access cannot be changed while acting as an athlete',
  acting_connect_athletes: 'Athletes cannot be connected while acting as an athlete',
  acting_athlete_invites: 'Athlete invites are not available while acting as an athlete',
  acting_create_athlete_invites: 'Athlete invites cannot be created while acting as an athlete',
  acting_approve_requests: 'Coaching requests cannot be approved while acting as an athlete',
  acting_invite_codes: 'Invite codes are not available while acting as an athlete',
  acting_create_invite_codes: 'Invite codes cannot be created while acting as an athlete',
  acting_team_invite_codes: 'Team invite codes are not available while acting as an athlete',
  acting_team_invites: 'Team invites cannot be created while acting as an athlete',
  acting_add_members: 'Team members cannot be added while acting as an athlete',
  acting_team_roles: 'Team roles cannot be changed while acting as an athlete',
  acting_accept_invitations: 'Invitations cannot be accepted while acting as an athlete',
  acting_delete_account: 'Account deletion is disabled while acting on behalf of another user',
  acting_own_account: 'Exit the athlete view first. This works only for your own account.',
  acting_not_available: 'This is not available while acting as an athlete',
  athlete_slug_taken: 'That athlete slug is already in use.',
  coach_slug_taken: 'That coach slug is already in use.',
  plan_public_access: 'Choose free or restricted access for a public plan.',
  plan_slug_invalid:
    'This page address is not valid. Use letters from a to z, numbers and hyphens.',
  plan_slug_taken: 'That plan slug is already in use.',
  plan_preview_only: 'This plan is only a preview. Ask its author to share the full plan with you.',
  team_plan_needs_team: 'Team plans require a team ID.',
  team_membership_required: 'Active team membership is required.',
  contact_disabled: 'This profile is not accepting contact form messages.',
  contact_wait: 'Please wait a moment before sending another message.',
  contact_rate_limited: 'Too many messages sent recently. Please try again later.',
  join_rate_limited: 'Too many join attempts. Please wait and try again.',
  join_network_rate_limited: 'Too many join attempts from this network. Please try again later.',
  redeem_rate_limited: 'Too many redemption attempts. Please wait and try again.',
  redeem_network_rate_limited:
    'Too many redemption attempts from this network. Please try again later.',
  campaign_full: 'Campaign capacity reached',
  share_reward_claimed: 'Share reward already claimed',
  intervals_account_taken:
    'This Intervals.icu account is connected to another Coach Watts account. Disconnect it there or contact support.',
  yazio_credentials: 'Invalid Yazio credentials or API error',
  liftosaur_verify_failed: 'Could not verify the Liftosaur API key. Please try again.',
  strava_unavailable: 'Strava integration is temporarily unavailable',
  strava_disconnect_unconfirmed:
    'Strava could not confirm the disconnect. Please try again in a few minutes.',
  integration_not_connected: '{provider} integration not found. Please connect your account first.',
  sync_in_progress: 'A sync operation is already in progress',
  garmin_partial_sync: 'Garmin shared only some of the requested data.',
  garmin_cooldown:
    'Garmin syncs automatically via Push — ad-hoc sync is for recovery only. Please wait {minutes} more minute(s) before syncing manually again.',
  garmin_workout_permission:
    'Garmin does not let Coach Watts add workouts to your account yet. Allow it in Garmin Connect, or connect Garmin again under Settings, Apps.',
  garmin_course_permission:
    'Garmin COURSE_IMPORT permission is required. Reconnect Garmin and grant permission.',
  nutrition_changed_refresh:
    'This nutrition entry was updated elsewhere. Please refresh and try again.',
  nutrition_changed: 'This nutrition entry was updated elsewhere. Please retry.',
  nutrition_changed_upload: 'This nutrition entry was updated elsewhere. Please retry the upload.',
  nutrition_day_updated: 'Nutrition entry for {date} was updated elsewhere. Please retry.',
  nutrition_day_created: 'Nutrition entry for {date} was created elsewhere. Please retry.',
  hydration_added_elsewhere: 'A hydration entry was added elsewhere for this date. Please retry.',
  food_item_exists: 'A food item with this ID already exists on this day.',
  structure_unresolved: 'Structure has unresolved targets. Declare target units before saving.',
  template_unresolved: 'Template structure has unresolved target units.',
  planned_structure_unresolved: 'Structured workout has unresolved targets.',
  export_unresolved: 'Workout has unresolved targets and cannot be exported.',
  workout_unresolved: 'Workout "{title}" has unresolved target units.',
  publish_skipped: 'This workout is skipped. Reopen it before publishing.',
  structure_generating:
    'Structure generation is still running for this workout. Wait for it to finish or regenerate before editing.',
  structure_changed: 'This workout was changed after you opened it. Reload it before you save.',
  structure_no_steps:
    'No steps were found in the text. Start each step with "-", such as "- 10m 60%".',
  structure_unread_lines:
    'These lines of the text look like intervals but could not be read: {lines}. Write each step like "- 10m 60%".',
  structure_empty_repeat:
    'A repeat such as 4x needs its steps on the lines below it, indented by two spaces.',
  free_adjust_window:
    'Structured workout adjustment is limited to 4 weeks in advance for free users. Please upgrade to Pro to plan further ahead.',
  free_generate_window:
    'Structured workout generation is limited to 4 weeks in advance for free users. Please upgrade to Pro to plan further ahead.',
  export_distance_needs_pace:
    'This workout has distance steps and no pace to estimate their duration. Set your threshold pace, or use FIT instead.',
  export_no_power: 'This workout has no power targets, so it cannot be exported in this format.',
  export_too_many_steps: 'This workout has too many repeated steps to export.',
  export_no_steps: 'This workout has no steps, so there is nothing to export.',
  export_ride_only:
    'ROUVY, ZWO, MRC and ERG take rides only. Use FIT or Intervals.icu for this workout.',
  export_garmin_strength:
    'Strength workouts cannot be sent to Garmin yet. Publish to Intervals.icu instead.',
  export_open_step_power:
    'The step "{step}" has no power target, which MRC and ERG files cannot express. Use FIT or ZWO instead.',
  export_heart_rate_step:
    'The step "{step}" has a heart rate target and no power target, which ZWO files cannot express. Use FIT instead.',
  export_step_no_length:
    'The step "{step}" has no length, which ZWO, MRC and ERG files cannot express. Use FIT instead.',
  export_power_zones_unset:
    'This workout uses power zones that have no limits in your profile. Set your power zones to export it in this format.',
  export_needs_ftp: 'Set your FTP to export this workout in this format.',
  export_step_target_unsupported:
    'The step "{step}" has a target that this sport or format does not support. Choose another kind of target, or none.',
  workout_duration_range: 'The duration must be between 1 second and 7 days.',
  workout_distance_range: 'The distance must be between 0 and 5,000 km.',
  workout_speed_impossible: 'The distance is too long for this duration. Check both values.',
  workout_load_range: 'The training load must be between 0 and 5,000.',
  workout_calories_range: 'The calories must be between 0 and 100,000.',
  workout_elevation_range: 'The elevation gain must be between 0 and 100,000 m.',
  workout_rpe_range: 'The perceived exertion must be between 1 and 10.',
  workout_future_day: 'A workout cannot be logged for a future day.',
  step_pace_unresolved:
    'Step {step} has a pace that cannot be calculated. Set the pace again, or add your threshold pace in the sport settings.',
  step_out_of_range:
    'Step {step} has a length or a pace outside the possible range. Correct it, then save.',
  link_same_day: 'Workout and planned workout must be on the same day to link.',
  planned_future_done: 'A workout on a future day cannot be marked as done.',
  planned_skip_linked:
    'A planned workout with a linked activity cannot be skipped. Unlink it first.',
  planned_skip_done:
    'A planned workout that is marked as done cannot be skipped. Mark it as not done first.',
  completed_not_movable: 'A completed workout cannot be moved to another day.',
  unlink_other_plan:
    'This activity is now linked to another planned workout. Nothing was unlinked.',
  planned_reopen_refused:
    'Only a workout that you marked as done without an activity can be reopened.',
  workout_rescheduled:
    'This workout was rescheduled in the meantime. Check its new time and try again.',
  event_changed:
    'This event was changed in the meantime. Reload the page and make your change again.',
  plan_timeline_changed:
    'The timeline of this plan was changed in the meantime. Reload the page and make your change again.',
  plan_changed:
    'This plan was changed in the meantime. Your entries are still here, but not saved. Note down what you need, reload the page and make your change again.',
  not_a_duplicate: 'This workout is not a duplicate and cannot be promoted',
  segment_too_short: 'Selected segment is too short',
  no_gps: 'No GPS coordinates found for this workout',
  intervals_tags_read_only: 'Intervals tags are read-only. Only local tags can be edited.',
  folder_into_itself: 'Cannot move a folder into itself or its descendant',
  plan_duplicate_item: 'Plan contains the same item twice',
  plan_too_short: 'Plan duration too short (min 4 weeks)',
  goal_needs_date: 'Goal must have a target date',
  goal_needs_event: 'Event driven goals must have at least one event attached.',
  goal_race_changed:
    'The race of this goal has changed since you opened it. Reload the page and choose the race type again.',
  goals_none_to_review: 'No active goals to review. Create some goals first.',
  goals_all_past: 'No current goal to review. Give your past-dated goals a new date first.',
  goal_delete_linked:
    'Only drafts or templates can be permanently deleted. Linked plans must be abandoned or archived before deleting this goal.',
  plan_delete_active:
    'Only drafts or templates can be permanently deleted. Active plans should be abandoned or archived.',
  plan_already_active: 'Plan is already active or archived',
  plan_ended_settings: 'This plan has ended, so its settings can no longer be changed.',
  plan_draft_generate: 'Activate this plan before you generate its workouts.',
  plan_ended_generate: 'This plan has ended, so no workouts can be generated for it.',
  plan_adapt_unavailable: 'This plan adjustment is not available yet. Your plan was not changed.',
  plan_move_past: 'This change would move upcoming workouts into the past.',
  plan_already_over: 'This plan would already be over. Choose a later start date.',
  recommendation_accepted: 'Recommendation already accepted',
  recommendation_no_changes: 'No suggested modifications found',
  recommendation_threshold_changed:
    'This threshold has changed since the recommendation was created, so your current value was kept.',
  recommendation_outdated:
    'This advice is out of date. Review the latest recommendation before changing your plan.',
  recommendation_day_changed:
    'Something important changed since this advice was made, such as a finished activity, an illness or a race. Nothing was changed. Get new advice for today first.',
  recommendation_dismiss_accepted:
    'You already accepted this advice and your plan was changed, so it can no longer be dismissed. Change the workout in your plan instead.',
  recommendation_nothing_to_dismiss:
    'This advice is not finished, so there is nothing to dismiss. Get new advice for today if you need it.',
  recommendation_feedback_day_over:
    'This advice was for a day that is over, so your feedback was not used. Check the advice for today first.',
  recommendation_feedback_outdated:
    'There is newer advice for today, so your feedback was not used. Read it first, then send your feedback again.',
  recommendation_updated:
    'This recommendation was updated after you opened it. Check the new version first.',
  recommendation_profile_gone:
    'The sport profile of this recommendation no longer exists, so nothing was changed.',
  recommendation_other_sport_power:
    "This value comes from the power of another sport, which can't be compared with your cycling FTP, so nothing was changed. You can dismiss this recommendation.",
  recommendation_sport_missing:
    'This recommendation does not name a sport, so no workout could be created.',
  metric_key_taken: 'A metric with this key already exists for this scope',
  time_range_too_long: 'Time range is too long',
  start_after_end: 'Start date must not be after end date',
  share_link_unknown: 'Share link not found',
  share_workout_invalid: 'Workout not found or link is invalid',
  share_chat_invalid: 'Chat not found or link is invalid',
  share_resource_gone: 'Shared resource no longer exists',
  chart_needs_heart_rate: 'Set a max heart rate or threshold heart rate to see heart rate zones.',
  chart_needs_ftp: 'Set an FTP to see power zones.',
  chart_needs_threshold_pace: 'Set a threshold pace to see pace zones.',
  name_required: 'Enter your name.',
  weight_out_of_range: 'Weight must be between 20 and 350 kg (45 and 771 lb).',
  height_out_of_range: 'Height must be between 90 and 250 cm (3 ft and 8 ft 2 in).',
  body_fat_out_of_range: 'Body fat must be between 0 and 80%.',
  wellness_values_impossible:
    'Some of the values cannot be right. Check weight, sleep, heart rate and blood pressure.',
  report_no_data:
    'There is nothing to analyze in this period. Choose a longer period or other data.',
  wellness_no_data:
    'This day has nothing to analyze. Add HRV, resting heart rate, sleep or readiness.',
  support_rate_limited: 'Too many support messages sent recently. Please try again later.',
  event_start_time_invalid: 'Enter the start time as HH:MM, for example 07:30.',
  food_kcal_limit: 'One food cannot have more than 20,000 kcal.',
  food_grams_limit:
    'One food cannot have more than 5,000 g of protein, carbs, fat, fiber or sugar.',
  day_kcal_limit: 'One day cannot have more than 50,000 kcal.',
  day_grams_limit: 'One day cannot have more than 10,000 g of protein, carbs or fat.',
  coasting_data_missing: 'Coasting needs power data, or cadence and speed data.',
  measurement_impossible: 'This value cannot be right for this measurement. Check the number.',
  birth_date_invalid: 'This date of birth cannot be right. Check the year.',
  ftp_out_of_range: 'FTP must be between 20 and 700 W.',
  w_prime_out_of_range: "W' must be between 500 and 100000 J.",
  pmax_out_of_range: 'Pmax must be between 50 and 3500 W.',
  power_spikes_out_of_range: 'Power spikes must be between 1 and 1000%.',
  lthr_out_of_range: 'Threshold heart rate must be between 50 and 230 bpm.',
  max_hr_out_of_range: 'Maximum heart rate must be between 60 and 250 bpm.',
  resting_hr_out_of_range: 'Resting heart rate must be between 20 and 200 bpm.',
  warmup_out_of_range: 'Warm-up and cool-down must be between 0 and 600 minutes.',
  goal_title_required: 'Enter a title for the goal.',
  goal_deadline_past: 'The deadline must not be in the past.',
  goal_value_too_low:
    'A goal needs a target above zero, and its other values must not be negative.',
  goal_weekly_hours_too_high: 'A week has only 168 hours.',
  planned_date_required: 'A planned workout needs a date.',
  planned_duration_range: 'The duration of a planned workout must be between 0 and 24 hours.',
  recovery_event_future_day: 'A recovery event cannot be logged for a future day.',
  lthr_above_max_hr: 'The threshold heart rate must not be higher than the maximum heart rate.',
  zone_limits_impossible:
    'Each zone needs a lower and an upper limit, in ascending order and without overlaps.',
  threshold_pace_impossible:
    'This threshold pace cannot be right for this sport. Check the pace and its unit.',
  goal_weekly_workouts_too_high: 'A week can have at most 50 workouts.',
  weekly_load_range: 'The weekly training load must be between 0 and 10,000.',
  meal_window_gone:
    'This day has no {window} window any more. Nothing was saved. Ask for new meal recommendations. Its windows now: {windows}.',
  low_fuel_title: 'Low fuel before a hard session',
  low_fuel_session:
    'Your estimated fuel stores are very low for "{title}" on {weekday} ({date}). Eat carbohydrates before you start.',
  low_fuel_session_at:
    'Your estimated fuel stores are very low for "{title}" on {weekday} ({date}) at {time}. Eat carbohydrates before you start.',
  fit_import_failed: 'Workout file not imported',
  fit_import_unreadable:
    '"{filename}" could not be imported because it contains no readable activity data.',
  sweat_rate_zero: 'Sweat rate must be above 0 L/h.'
} as const

export type ServerMessageCode = keyof typeof SERVER_MESSAGES

export interface ServerMessageMatch {
  code: ServerMessageCode
  params?: Record<string, string>
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

const exact = new Map<string, ServerMessageCode>()
const patterns: { code: ServerMessageCode; names: string[]; regex: RegExp }[] = []

for (const [code, english] of Object.entries(SERVER_MESSAGES) as [ServerMessageCode, string][]) {
  const parts = english.split(/\{(\w+)\}/)
  if (parts.length === 1) {
    exact.set(english, code)
    continue
  }
  patterns.push({
    code,
    names: parts.filter((_, index) => index % 2 === 1),
    regex: new RegExp(
      `^${parts.map((part, index) => (index % 2 === 1 ? '(.+?)' : escapeRegExp(part))).join('')}$`
    )
  })
}

export function findServerMessage(text: unknown): ServerMessageMatch | null {
  if (typeof text !== 'string') return null

  const code = exact.get(text)
  if (code) return { code }

  for (const pattern of patterns) {
    const match = pattern.regex.exec(text)
    if (match) {
      return {
        code: pattern.code,
        params: Object.fromEntries(pattern.names.map((name, i) => [name, match[i + 1]!]))
      }
    }
  }
  return null
}
