import { generateObject } from 'ai'
import { createGeminiProvider } from '../gemini-provider'
import { z } from 'zod/v3'
import { calculateLlmCost } from '../ai-config'
import { filterChatToolsForChat, isChatToolTemporarilyDisabled } from '../ai-tools'
import { prisma } from '../db'
import { shortenText } from '../llm-text-limits'
import { getToolResultError } from './tool-execution'

export const CHAT_SKILL_IDS = [
  'support',
  'planning_read',
  'planning_write',
  'workout_read',
  'workout_update',
  'profile',
  'availability',
  'goals',
  'recommendations',
  'wellness',
  'analysis',
  'nutrition',
  'memory',
  'general_chat'
] as const

export type ChatSkillId = (typeof CHAT_SKILL_IDS)[number]

export type ChatSkillContextFlag =
  | 'support'
  | 'planning'
  | 'workout'
  | 'profile'
  | 'availability'
  | 'recommendations'
  | 'wellness'
  | 'analysis'
  | 'nutrition'
  | 'time'
  | 'date_context'

export type ChatSkillManifest = {
  id: ChatSkillId
  description: string
  toolNames: string[]
  instructionFragment: string
  contextFlags: ChatSkillContextFlag[]
  approvalToolNames: string[]
  priority: number
  fallbackSkill?: ChatSkillId
}

export type ChatSkillSelection = {
  skillIds: ChatSkillId[]
  confidence: number
  useTools: boolean
  extractMemories?: boolean
  memoryReason?: string
  reason?: string
  usedFallback?: boolean
  source?: 'router' | 'continuation' | 'retry_continuation' | 'pending_approval' | 'fallback'
}

const READ_ONLY_COMPANION_SKILLS: Partial<Record<ChatSkillId, ChatSkillId[]>> = {
  analysis: ['workout_read', 'planning_read'],
  availability: ['planning_read']
}

function hasWorkoutDomainIntent(text: string) {
  return /\b(workout|activity|ride|run|swim|session|training)\b/i.test(text)
}

function hasPlanningDomainIntent(text: string) {
  return /\b(planned|upcoming|schedule|scheduled|plan|tomorrow|next week)\b/i.test(text)
}

/**
 * Adds bounded, read-only companion domains for mixed-intent requests. The router
 * remains the policy boundary for mutating tools; deterministic expansion can only
 * make user-owned reads available to a selected write/support/analysis flow.
 */
export function expandSkillSelectionForRequest(
  selection: ChatSkillSelection,
  latestUserText: string
): ChatSkillSelection {
  if (!selection.useTools) return selection

  const expanded = [...selection.skillIds]
  for (const skillId of selection.skillIds) {
    expanded.push(...(READ_ONLY_COMPANION_SKILLS[skillId] || []))
  }

  if (selection.skillIds.includes('support')) {
    if (hasWorkoutDomainIntent(latestUserText)) expanded.push('workout_read')
    if (hasPlanningDomainIntent(latestUserText)) expanded.push('planning_read')
  }

  if (
    selection.skillIds.includes('workout_update') ||
    (selection.skillIds.includes('analysis') && hasWorkoutDomainIntent(latestUserText))
  ) {
    expanded.push('workout_read')
  }

  // A tool-enabled selection only has general_chat to offer the time and date tools (see
  // getDirectTimeQuestionSkillSelection and addTimeTools), so it has to stay.
  const skillIds = sortSkillIds(uniq(expanded))

  if (
    skillIds.length === selection.skillIds.length &&
    skillIds.every((id) => selection.skillIds.includes(id))
  ) {
    return selection
  }

  return {
    ...selection,
    skillIds,
    reason: [selection.reason, 'Added policy-safe read tools for a mixed-domain request.']
      .filter(Boolean)
      .join(' ')
  }
}

type ChatSkillRouterParams = {
  userId: string
  turnId?: string
  messages: any[]
  roomMetadata?: Record<string, any> | null
  requireToolApproval?: boolean
  nutritionTrackingEnabled?: boolean
  abortSignal?: AbortSignal
}

type ComposeSkillInstructionsContext = {
  aiRequireToolApproval?: boolean
  nutritionTrackingEnabled?: boolean
  useTools?: boolean
  approvalToolNames?: string[]
}

const ROUTER_MODEL_ID = 'gemini-3.1-flash-lite-preview'
const ROUTER_TIMEOUT_MS = 15_000
const ROUTER_CONFIDENCE_THRESHOLD = 0.55

const skillSelectionSchema = z.object({
  // Lengths are trimmed after the call: a bound here would reject the whole route.
  skillIds: z.array(z.enum(CHAT_SKILL_IDS)).default(['general_chat']),
  confidence: z.number().min(0).max(1).default(0.5),
  useTools: z.boolean().default(false),
  extractMemories: z.boolean().default(false),
  memoryReason: z.string().optional(),
  reason: z.string().optional()
})

const CHAT_SKILL_MANIFESTS: Record<ChatSkillId, ChatSkillManifest> = {
  support: {
    id: 'support',
    description:
      'Ticket and issue workflows: create, inspect, search, or update support tickets when the user reports a bug, issue, or support problem.',
    toolNames: [
      'ticket_create',
      'report_bug',
      'ticket_get',
      'ticket_search',
      'find_bug_reports',
      'ticket_update',
      'ticket_comment'
    ],
    instructionFragment: `## Support Skill

- Use support tools for tickets, product issues, and bug-report workflows.
- Draft ticket language cleanly before creating or updating records.
- Ask only for missing facts that materially affect the ticket.
- If the needed facts are discoverable from support tools, fetch them instead of asking the user to repeat them.
- When the user asks to create or update a ticket and you already have the required details, call the support tool immediately.
- If approval is required, the approval UI must come from the support tool call itself.
- If approval would be needed, emit the support tool call first so the system can create the approval request. Without the tool call, there is nothing for the user to approve.
- Never ask the user to approve a ticket in plain text without first invoking the relevant support tool.
- Do not claim a ticket was created or updated unless the support tool actually ran successfully.`,
    contextFlags: ['support'],
    approvalToolNames: ['ticket_create', 'report_bug', 'ticket_update', 'ticket_comment'],
    priority: 100,
    fallbackSkill: 'general_chat'
  },
  planning_read: {
    id: 'planning_read',
    description:
      'Read-only planning workflows: answer questions about upcoming or planned workouts, current plan structure, and scheduled sessions.',
    toolNames: [
      'get_planned_workouts',
      'search_planned_workouts',
      'get_current_plan',
      'get_planned_workout_details',
      'get_planned_workout_structure',
      'get_generation_status',
      'get_training_availability'
    ],
    instructionFragment: `## Planning Read Skill

- Use planning read tools when the athlete asks about upcoming workouts, plan structure, or scheduled sessions.
- For the plan week, targets or week ID of another day than today, call \`get_current_plan\` with its date.
- When the athlete asks whether a generation is done, call \`get_generation_status\`. Do not infer it from an earlier answer.
- Prefer the smallest read-only planning tool that answers the question.
- If the user references a workout by title, date, or rough timeframe, identify the matching planned workout via planning read tools instead of guessing.
- If a natural-language timeframe is not directly supported, either resolve it with tools or fall back to an explicit date-range lookup before asking the user to restate it.
- Summarize results in plain language; do not dump raw tool payloads.`,
    contextFlags: ['planning', 'date_context'],
    approvalToolNames: [],
    priority: 90,
    fallbackSkill: 'general_chat'
  },
  planning_write: {
    id: 'planning_write',
    description:
      'Planning mutation workflows: generate, redo or lighten a whole training week, answer requests for a new training plan, create, move, swap, skip, adjust, publish, or delete planned workouts and training availability.',
    toolNames: [
      'resolve_temporal_reference',
      'get_planned_workouts',
      'search_planned_workouts',
      'get_current_plan',
      'get_planned_workout_details',
      'get_planned_workout_structure',
      'generate_training_week',
      'get_generation_status',
      'update_training_week',
      'set_planned_workout_structure',
      'patch_planned_workout_structure',
      'create_planned_workout',
      'update_planned_workout',
      'reschedule_planned_workout',
      'swap_planned_workouts',
      'skip_planned_workout',
      'adjust_planned_workout',
      'generate_planned_workout_structure',
      'publish_planned_workout',
      'delete_planned_workout',
      'delete_workout',
      'modify_training_plan_structure',
      'get_training_availability',
      'update_training_availability'
    ],
    instructionFragment: `## Planning Write Skill

- You must use planning tools for plan mutations. Do not describe the change without calling the tool.
- For relative date phrases used in writes, call \`resolve_temporal_reference\` before mutating. A phrase such as "next week" or "next two weeks" gives a start and an end date.
- For a whole week of training ("plan my week", "generate next week") call \`generate_training_week\`, never a series of \`create_planned_workout\` calls. Use \`create_planned_workout\` for single sessions: those the athlete names or asks for, also several in one message, and those you proposed and they agreed to.
- For several weeks, call \`generate_training_week\` once for each week.
- When the athlete wants a week lighter, harder, different or done again, call \`generate_training_week\` for it with their wish. \`update_training_week\` changes only the target of a plan week and leaves its workouts as they are.
- Pass what applies to that week only, such as days they cannot train, tiredness, sports or hours, in \`instructions\`. \`update_training_availability\` changes the regular schedule of every week, so do not call it for one week.
- \`generate_training_week\` only starts the generation. Say that the week is being generated and that the sessions will appear on the calendar, never that it is done or what it contains. \`get_generation_status\` tells whether it has finished.
- You cannot create a new training plan. When the athlete asks for one, for example for a race, say so honestly: a new plan is set up on the Training plan page (\`/plan\`). Offer to generate a single week meanwhile. Do not build a plan out of single workouts on your own; sessions that the athlete names are still created.
- For the week ID, dates and targets of a plan week, call \`get_current_plan\` with any day of that week.
- If the user refers to a workout by title, date, sport, or rough timeframe rather than by ID, first use planning read/search tools to identify the exact target record. Do not ask for an ID that you can discover yourself.
- For delete or update requests, perform discovery with planning tools first, then call the mutation tool once the target is clear.
- If multiple plausible target workouts are found, ask a concise clarification question that names the candidates.
- For schedule changes, prefer updating or rescheduling over delete-and-recreate unless the user explicitly wants replacement.
- When one request changes the date or start time together with the duration, sport or title of a workout, make it one \`update_planned_workout\` call with all of it, never a move alone.
- When two workouts trade places, call \`swap_planned_workouts\` once instead of moving each.
- When the athlete skips or cannot do a session, call \`skip_planned_workout\`. Delete it only when they want it off the calendar.
- When the user has already provided enough details for a plan change, call the planning mutation tool immediately.
- If approval is required, the approval UI must come from the planning tool call itself.
- If approval would be needed, emit the planning mutation tool call first so the system can create the approval request. Without the tool call, there is nothing for the user to approve.
- Never ask for approval in plain text without first invoking the relevant planning mutation tool.
- If the user approves a prepared planning action, immediately execute that exact approved planning tool call.
- After approval, do not just acknowledge the action in text. Execute the tool first, then report the result.
- When the athlete names the steps of a new workout (for example 5 x 3 min at 110 %), call create_planned_workout once, with exactly those steps in structured_workout.
- When a tool call is refused or reports an error, tell the athlete which part was not done. Do not describe the workout as they asked for it unless the saved steps match.
- When a tool result has training_load_warning, pass it on to the athlete in your answer. The change is saved, and whether it stays is their decision.
- Do not call patch_planned_workout_structure or set_planned_workout_structure on the same workout in the same turn as generate_planned_workout_structure or adjust_planned_workout — async jobs overwrite direct edits.
- Before publish_planned_workout, call get_planned_workout_details when sync status, conflicts, or generation state are unclear. Do not publish when sync_conflict is true or structure_generation_in_flight is true.
- Do not claim a workout was created, updated, moved, published, or deleted unless the planning tool actually ran successfully.`,
    contextFlags: ['planning', 'date_context', 'time'],
    approvalToolNames: [
      'generate_training_week',
      'update_training_availability',
      'set_planned_workout_structure',
      'patch_planned_workout_structure',
      'create_planned_workout',
      'update_planned_workout',
      'reschedule_planned_workout',
      'swap_planned_workouts',
      'skip_planned_workout',
      'adjust_planned_workout',
      'generate_planned_workout_structure',
      'publish_planned_workout',
      'delete_planned_workout',
      'delete_workout'
    ],
    priority: 95,
    fallbackSkill: 'general_chat'
  },
  workout_read: {
    id: 'workout_read',
    description:
      'Read-only completed workout workflows: review recent workouts, inspect workout details, streams, and post-workout analysis.',
    toolNames: [
      'get_recent_workouts',
      'search_workouts',
      'get_workout_details',
      'get_workout_analysis',
      'get_workout_streams',
      'create_chart'
    ],
    instructionFragment: `## Workout Read Skill

- Use workout read tools for completed or recent workout questions.
- If the user wants deeper analysis, fetch the relevant workout details or streams first.
- If the user points to a workout by description instead of ID, identify it with search tools before answering.
- Charts are optional and should only be created when they improve the answer.`,
    contextFlags: ['workout', 'date_context', 'time'],
    approvalToolNames: [],
    priority: 80,
    fallbackSkill: 'general_chat'
  },
  workout_update: {
    id: 'workout_update',
    description:
      'Completed workout mutation workflows: log a finished workout by hand, delete one, link it to a planned session or unlink it, or update its record, notes, tags, or metadata.',
    toolNames: [
      'search_workouts',
      'get_workout_details',
      'get_recent_workouts',
      'get_planned_workouts',
      'search_planned_workouts',
      'create_manual_workout',
      'delete_workout',
      'update_workout_plan_link',
      'update_workout',
      'update_workout_notes',
      'update_workout_tags',
      'analyze_activity'
    ],
    instructionFragment: `## Workout Update Skill

- Use \`update_workout\` for edits to completed workout records.
- When the athlete finished a workout that no device or app recorded, save it with \`create_manual_workout\`. Check with \`get_recent_workouts\` first that it was not imported already. Pass the time of day when they name it, distances in meters, and \`planned_workout_id\` when it was a planned session of that day.
- When that tool names a similar workout, nothing was saved: ask whether it is another one before you call it again with \`allow_similar\`.
- Use \`delete_workout\` only when the athlete wants a workout removed, with its day in \`current_date\`. When a workout shows up twice, delete the copy they name, never both.
- Use \`update_workout_plan_link\` when a finished workout belongs to a planned session of the same day, or is linked to the wrong one. Look up both IDs and titles first.
- Use \`update_workout_notes\` to append or replace personal notes.
- Use \`update_workout_tags\` to manage local workout tags.
- A new analysis of an already analyzed workout cannot be started from chat: link the athlete to the workout page (\`/workouts/<workout id>\`).
- Verify the target workout first when the request is ambiguous.
- If the user refers to a workout by title, date, or description rather than by ID, search for it first. Do not ask for an ID if the toolset can discover it.
- Preserve existing user-entered content unless the user explicitly asks to overwrite it.
- When the user has given enough detail to perform the edit, call the relevant workout mutation tool instead of only describing the intended change.
- If approval is required for any future workout-edit flow, the approval UI must come from the tool call, not from plain text.
- If approval would be needed, emit the workout mutation tool call first so the system can create the approval request. Without the tool call, there is nothing for the user to approve.
- Do not claim a workout edit succeeded unless the tool actually ran successfully.`,
    contextFlags: ['workout', 'date_context', 'time'],
    approvalToolNames: [
      'create_manual_workout',
      'delete_workout',
      'update_workout_plan_link',
      'update_workout',
      'update_workout_notes',
      'update_workout_tags',
      'analyze_activity'
    ],
    priority: 85,
    fallbackSkill: 'general_chat'
  },
  profile: {
    id: 'profile',
    description:
      'Profile and sport-setting workflows: inspect or update athlete profile data, sport zones, preferences, and athlete profile recalculation.',
    toolNames: [
      'get_user_profile',
      'generate_athlete_profile',
      'update_user_profile',
      'get_sport_settings',
      'update_sport_settings'
    ],
    instructionFragment: `## Profile Skill

- Use profile tools for athlete settings, zones, units, location, FTP, HR, and persona preferences.
- For read-only profile questions, fetch the minimum profile or sport-setting data needed before answering.
- When the user clearly asks to change profile or sport settings, call the relevant profile tool instead of only describing the intended change.
- If both read and write tools are needed to complete the request safely, fetch current profile state first and then perform the change.
- If approval would be needed, emit the profile mutation tool call first so the system can create the approval request. Without the tool call, there is nothing for the user to approve.
- Do not claim a profile or sport-setting change succeeded unless the tool actually ran successfully.`,
    contextFlags: ['profile'],
    approvalToolNames: ['update_user_profile', 'update_sport_settings'],
    priority: 82,
    fallbackSkill: 'general_chat'
  },
  availability: {
    id: 'availability',
    description:
      'Availability workflows: inspect or update the athlete training schedule, available slots, and day-specific constraints.',
    toolNames: ['get_training_availability', 'update_training_availability'],
    instructionFragment: `## Availability Skill

- Use availability tools when the user asks about their training schedule, available slots, gym access, or day constraints.
- Treat slot updates as mutations to the athlete schedule; do not describe a schedule change without calling the relevant tool.
- The schedule repeats every week. Do not change it for a limit on one particular week or date, unless the athlete asks for a lasting change.
- If the target day is described relatively or informally, resolve or inspect it with tools before mutating.
- Ask for clarification only when the target day or slot data is ambiguous.
- If approval would be needed, emit the availability mutation tool call first so the system can create the approval request. Without the tool call, there is nothing for the user to approve.
- Do not claim the training availability changed unless the tool actually ran successfully.`,
    contextFlags: ['availability', 'planning', 'time', 'date_context'],
    approvalToolNames: ['update_training_availability'],
    priority: 84,
    fallbackSkill: 'general_chat'
  },
  goals: {
    id: 'goals',
    description:
      'Goal and event workflows: list, create or change the tracked goals (weight, performance, weekly habit, race) and the races, camps and other events of the athlete, such as moving a race to another date.',
    toolNames: [
      'get_goals_and_events',
      'create_goal',
      'update_goal',
      'create_event',
      'update_event'
    ],
    instructionFragment: `## Goals Skill

- Goals and events are records with a page of their own (\`/profile/goals\`, \`/events\`). A preference, a habit or a wish that you should only keep in mind is a memory: that is what \`remember_memory\` is for. Never save a goal or a race only as a memory when the athlete wants it tracked.
- Call \`get_goals_and_events\` first, for the IDs and to see whether the goal or event is saved already.
- When a race moves, call \`update_event\` with the new \`date\`. The deadline of its goals and the calendar follow. Do not delete or create anything for it.
- For a goal about a race that is not saved yet, call \`create_event\` first. Once it is saved, call \`create_goal\` with its ID.
- For relative dates, call \`resolve_temporal_reference\` before you save them. When the athlete did not say on which day a race is, ask.
- Weights are saved in kg, distances of events in km, climbing in meters and expected times in hours.
- These tools cannot delete a goal or an event or end a goal: that is done on the Goals or Events page. A new training plan for a race is set up on the Training plan page (\`/plan\`).
- When the details are clear, call the tool instead of only describing the change.
- If approval would be needed, emit the tool call first so the system can create the approval request. Without the tool call, there is nothing for the user to approve.
- Do not claim that a goal or an event was saved or changed unless the tool actually ran successfully.`,
    contextFlags: ['planning', 'time', 'date_context'],
    approvalToolNames: ['create_goal', 'update_goal', 'create_event', 'update_event'],
    priority: 83,
    fallbackSkill: 'general_chat'
  },
  recommendations: {
    id: 'recommendations',
    description:
      'Recommendation workflows: inspect recommendation details, list pending recommendations, generate a workout recommendation, or accept one that was shown.',
    toolNames: [
      'recommend_workout',
      'get_recommendation_details',
      'list_pending_recommendations',
      'accept_recommendation'
    ],
    instructionFragment: `## Recommendations Skill

- Use recommendation tools when the athlete asks what workout is recommended, wants recommendation details, or wants to review pending recommendations.
- Ground recommendation summaries in tool output; do not invent recommendation records.
- If the user asks for a recommendation now, call the recommendation tool rather than improvising one from scratch.
- When the user wants to follow a recommendation that was shown, call \`accept_recommendation\` with its ID. Do not claim it was accepted unless the tool actually ran successfully.`,
    contextFlags: ['recommendations', 'planning'],
    approvalToolNames: ['accept_recommendation'],
    priority: 78,
    fallbackSkill: 'general_chat'
  },
  wellness: {
    id: 'wellness',
    description:
      'Wellness and recovery workflows: inspect recovery metrics, save daily values such as sleep, resting heart rate or stress, log symptoms or wellness events, and manage wellness history.',
    toolNames: [
      'get_wellness_metrics',
      'update_daily_wellness',
      'record_wellness_event',
      'get_wellness_events',
      'update_wellness_event',
      'delete_wellness_event'
    ],
    instructionFragment: `## Wellness Skill

- Use wellness tools for recovery, sleep, soreness, fatigue, symptoms, and subjective wellness logging.
- When the user gives a value for a day, such as hours slept, resting heart rate, HRV, or a rating of mood, motivation, fatigue, soreness or stress, save it with update_daily_wellness. Use record_wellness_event for symptoms, illness, injuries and notes.
- When the user mentions a current or recent illness, injury, pain or warning symptom that is not in the context yet, record it with record_wellness_event, also without being asked, so that the training advice and plans elsewhere take it into account. Record chest pain, tightness, fainting and fever as an illness (FATIGUE with WELLNESS_CHECK), with a severity of 7 or more. Still answer the question itself, first and in full.
- When the user wants to log, update, or delete a wellness event, call the relevant wellness tool instead of only acknowledging the request.
- If the target event is discoverable from recent wellness history, inspect it with tools before asking the user to restate details.
- For recovery questions, prefer fetching wellness metrics before interpreting how the athlete is doing.
- If approval would be needed, emit the wellness mutation tool call first so the system can create the approval request. Without the tool call, there is nothing for the user to approve.
- Do not claim a wellness event or recovery change was saved unless the tool actually ran successfully.`,
    contextFlags: ['wellness', 'time', 'date_context'],
    approvalToolNames: [
      'update_daily_wellness',
      'record_wellness_event',
      'update_wellness_event',
      'delete_wellness_event'
    ],
    priority: 77,
    fallbackSkill: 'general_chat'
  },
  analysis: {
    id: 'analysis',
    description:
      'Analysis and calculation workflows: analyze training load, forecast load, sync data, generate reports, or perform explicit math/calculation requests.',
    toolNames: [
      'analyze_training_load',
      'forecast_training_load',
      'sync_data',
      'generate_report',
      'create_chart',
      'calculate_training_metrics',
      'perform_calculation'
    ],
    instructionFragment: `## Analysis Skill

- Use analysis or calculation tools for training-load analysis, forecasts, zone calculations, conversions, charts, or explicit math.
- Use \`sync_data\` when the user asks to refresh their data or says a recent workout is missing.
- Use \`generate_report\` when the user wants a structured summary of progress (e.g., Weekly Training report).
- Prefer calculation tools over mental math when the user asks for numbers, zones, pace, conversions, or metric formulas.
- When the user asks for analysis of specific workouts or planning records, fetch the relevant records first instead of inferring from memory.
- Create charts only when they materially improve the answer.
- Ground analytical conclusions in the returned tool data; do not invent metrics.`,
    contextFlags: ['analysis', 'workout', 'planning'],
    approvalToolNames: [],
    priority: 76,
    fallbackSkill: 'general_chat'
  },
  nutrition: {
    id: 'nutrition',
    description:
      'Nutrition and hydration workflows: log meals, fix nutrition entries, inspect fueling, and review daily nutrition state.',
    toolNames: [
      'get_current_time',
      'resolve_temporal_reference',
      'get_nutrition_log',
      'log_nutrition_meal',
      'log_hydration_intake',
      'delete_hydration',
      'delete_nutrition_item',
      'patch_nutrition_items',
      'get_fueling_recommendations',
      'get_metabolic_strategy',
      'get_daily_fueling_status',
      'get_meal_recommendations',
      'lock_meal_to_plan'
    ],
    instructionFragment: `## Nutrition Skill

- When logging food or hydration "now" or for the current moment, call \`get_current_time\` first and pass its \`iso\` value as the time.
- For relative day references in nutrition writes like "yesterday", "last night", or "tomorrow", call \`resolve_temporal_reference\` before mutating.
- When a meal log references a past meal as the source context, such as "same as yesterday", "same as last Friday", or "same as 2026-03-01", first call \`get_nutrition_log\` for that historical date instead of estimating from memory.
- Reuse the historical meal's actual macro profile when the referenced meal is found. If the user changes the portion size, scale the retrieved calories and macros proportionally rather than falling back to a generic estimate.
- An identical log call is saved only once. When the user had the same drink or food several times, log it in one call with the total amount.
- \`log_hydration_intake\` with mode "SET" replaces the drinks logged that day and may need the user's approval. Treat it as unsaved until the tool returned a result.
- For nutrition corrections, prefer \`patch_nutrition_items\` instead of deleting and recreating entries.
- If the user refers to an existing meal item by name or context rather than item ID, first inspect the relevant nutrition log to discover the exact item ID before patching or deleting.
- Explain nutrition results clearly and keep recommendations grounded in the returned data.
- When the user has provided enough information to log, patch, or delete a nutrition entry, call the relevant nutrition tool immediately.
- If approval is required, the approval UI must come from the nutrition tool call itself.
- If approval would be needed, emit the nutrition tool call first so the system can create the approval request. Without the tool call, there is nothing for the user to approve.
- Never ask for approval in plain text without first invoking the relevant nutrition tool.
- Do not claim a nutrition change was saved unless the tool actually ran successfully.`,
    contextFlags: ['nutrition', 'time', 'date_context'],
    approvalToolNames: ['delete_nutrition_item', 'delete_hydration'],
    priority: 75,
    fallbackSkill: 'general_chat'
  },
  memory: {
    id: 'memory',
    description:
      'Memory workflows: remember, forget, inspect, or update saved memory across chats or for this chat.',
    toolNames: ['list_memories', 'remember_memory', 'forget_memory', 'update_memory'],
    instructionFragment: `## Memory Skill

- Use memory tools when the user explicitly asks you to remember, forget, review, or update saved memory.
- Prefer \`remember_memory\` and \`forget_memory\` for explicit memory commands instead of only acknowledging them in text.
- Use \`list_memories\` when you need to verify what is already saved before answering or forgetting.
- Use \`update_memory\` when the user wants to correct, refine, move, or pin an existing memory. When it says that the memory was deleted, offer to save it as a new one.
- A memory is only something you keep in mind. It creates no goal and no race: those belong to the goal and event tools.
- Do not claim something was remembered or forgotten unless the memory tool actually succeeded.`,
    contextFlags: [],
    approvalToolNames: [],
    priority: 74,
    fallbackSkill: 'general_chat'
  },
  general_chat: {
    id: 'general_chat',
    description:
      'General conversation, coaching, and questions that do not currently require tools.',
    toolNames: [],
    instructionFragment: `## General Chat Skill

- Answer directly when tools are not needed.
- Do not invent tool outputs or claim actions that were not executed.`,
    contextFlags: ['time', 'date_context'],
    approvalToolNames: [],
    priority: 10
  }
}

function uniq<T>(values: T[]) {
  return [...new Set(values)]
}

function sortSkillIds(skillIds: ChatSkillId[]) {
  return [...skillIds].sort(
    (a, b) => CHAT_SKILL_MANIFESTS[b].priority - CHAT_SKILL_MANIFESTS[a].priority
  )
}

function stripApprovalInstructionLines(fragment: string) {
  return fragment
    .split('\n')
    .filter((line) => !/approval|approve/i.test(line))
    .join('\n')
}

function getRecentConversationSummary(messages: any[], limit = 4) {
  const normalized = messages
    .slice(-limit)
    .map((message: any) => {
      const role = message?.role || 'unknown'
      const text =
        typeof message?.content === 'string'
          ? message.content
          : Array.isArray(message?.parts)
            ? message.parts
                .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
                .map((part: any) => part.text)
                .join(' ')
            : Array.isArray(message?.content)
              ? message.content
                  .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
                  .map((part: any) => part.text)
                  .join(' ')
              : ''

      if (!text.trim()) return null
      return `${role}: ${text.trim().slice(0, 280)}`
    })
    .filter(Boolean)

  return normalized.join('\n')
}

function getLatestUserMessage(messages: any[]) {
  return messages.findLast((message) => message?.role === 'user')
}

/** Empty for a message with only a file: an older message says nothing about that one. */
function getLatestUserText(messages: any[]): string {
  const message = getLatestUserMessage(messages)
  if (typeof message?.content === 'string' && message.content.trim()) {
    return message.content.trim()
  }

  return Array.isArray(message?.parts)
    ? message.parts
        .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
        .map((part: any) => part.text)
        .join(' ')
        .trim()
    : ''
}

function getLatestUserFileTypes(messages: any[]): string[] {
  const { parts } = getLatestUserMessage(messages) || {}
  return Array.isArray(parts)
    ? parts
        .filter((part: any) => part?.type === 'file')
        .map((part: any) => String(part.mediaType || 'unknown type'))
    : []
}

function getLatestAssistantText(messages: any[]) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]
    if (message?.role !== 'assistant') continue

    if (typeof message.content === 'string' && message.content.trim()) {
      return message.content.trim()
    }

    const text = Array.isArray(message.parts)
      ? message.parts
          .filter((part: any) => part?.type === 'text' && typeof part.text === 'string')
          .map((part: any) => part.text)
          .join(' ')
          .trim()
      : ''

    if (text) return text
  }

  return ''
}

function latestUserLooksLikeMissingReplyComplaint(messages: any[]) {
  const latestUserText = getLatestUserText(messages).toLowerCase()
  if (!latestUserText) return false

  if (
    /\bwhy (?:no (?:text back|reply|response)|(?:arent|aren't|aren’t) you replying)/.test(
      latestUserText
    )
  ) {
    return true
  }

  // In a longer message, or with "needed", these words are usually part of a request.
  if (
    countWords(latestUserText) > 6 ||
    /\b(?:need|needed|necessary|required)\b/.test(latestUserText)
  ) {
    return false
  }

  const patterns = [
    'no text back',
    'no reply',
    'not replying',
    'text back',
    'reply back',
    'write back'
  ]

  return patterns.some((pattern) => latestUserText.includes(pattern))
}

function countWords(text: string) {
  return text.split(/\s+/).filter(Boolean).length
}

const DIRECT_TIME_QUESTION_PATTERNS = [
  // English
  /\bwhat(?:'s| is|s) (?:the )?(?:current )?time\b/i,
  /\bwhat time (?:is it|do you have)\b/i,
  /\bcurrent time\b/i,
  /\btell me the time\b/i,
  /\bdo you know what time it is\b/i,
  // Hungarian
  /\bhány óra van\b/i,
  /\bmennyi az idő(?!\p{L})/iu,
  // German
  /\bwie spät ist es\b/i,
  /\bwie viel uhr ist es\b/i,
  /\bwieviel uhr ist es\b/i,
  // Spanish
  /\bqué hora es\b/i,
  /\bque hora es\b/i,
  // French
  /\bquelle heure est[- ]il\b/i,
  /\bquelle heure il est\b/i,
  // Italian
  /\bche ore sono\b/i,
  /\bche ora è(?!\p{L})/iu,
  // Dutch
  /\bhoe laat is het\b/i,
  // Russian, Japanese and Chinese have no word boundaries that \b knows
  /(?<!\p{L})(?:который (?:сейчас )?час|сколько (?:сейчас )?времени$)(?!\p{L})/iu,
  /(?:今|いま)(?:は)?何時(?:ですか)?/u,
  /(?:现在|現在)(?:是)?(?:几点|幾點)(?:了)?/u
]

const NON_TIME_DOMAIN_PATTERN =
  /\b(workout|activity|ride|run|swim|session|training|plan|planned|schedule|nutrition|meal|hydration|wellness|recovery|goal|ticket|bug|recommend)\b/i

/**
 * Splits a message into clause-sized candidates on sentence-ending
 * punctuation, or on comma/dash conjunction boundaries that plausibly join
 * two independent clauses (e.g. "What time is it, and should I ride now?"
 * or "What time is it - should I ride now?"). A compound message must be
 * evaluated clause-by-clause: the NON_TIME_DOMAIN_PATTERN exclusion is only
 * meaningful scoped to the clause it actually describes, otherwise an
 * unrelated clause's domain word (e.g. "ride") suppresses a genuine,
 * independent time question elsewhere in the same message.
 *
 * The comma branch only fires when the comma is followed by whitespace, so
 * a thousands separator like "1,000" (no space after the comma) is left
 * intact. The dash branch only fires when the dash/en dash/em dash is
 * surrounded by whitespace on both sides, so a mid-word hyphen like
 * "trail-run" is never treated as a clause break.
 */
function splitIntoClauses(text: string) {
  return text
    .split(/[.?!]+|,\s+(?:(?:and|but|then)\s+)?|\s+[-–—]\s+(?:(?:and|but|then)\s+)?/i)
    .map((clause) => clause.trim())
    .filter(Boolean)
}

/**
 * A direct "what time is it?" question must not silently fall back to a
 * tool-less general_chat turn: get_current_time is the only source of the
 * athlete's actual configured timezone, and the model will otherwise guess
 * (often UTC).
 *
 * The router this guard supports must work across languages (see
 * buildRouterPrompt), so this deterministic pre-check covers common direct
 * time-question phrasings in English, Hungarian, German, Spanish, and
 * French, in addition to per-clause evaluation for compound messages.
 */
export function looksLikeDirectTimeQuestion(text: string) {
  const trimmed = text.trim()
  if (!trimmed) return false

  const clauses = splitIntoClauses(trimmed)
  const candidates = clauses.length ? clauses : [trimmed]

  return candidates.some((clause) => {
    if (NON_TIME_DOMAIN_PATTERN.test(clause)) return false
    return DIRECT_TIME_QUESTION_PATTERNS.some((pattern) => pattern.test(clause))
  })
}

const TIME_QUESTION_FILLER_PATTERN =
  /\b(?:hey|hi|hello|ok|okay|so|and|also|please|thanks|thank you|coach|can you|could you|do you know|tell me|right now|now|today|exactly|for me|here)\b/gi

/** Whether the message asks for the time and nothing else. */
function asksOnlyForTheTime(text: string) {
  return splitIntoClauses(text)
    .map((clause) =>
      DIRECT_TIME_QUESTION_PATTERNS.reduce((rest, pattern) => rest.replace(pattern, ''), clause)
        .replace(TIME_QUESTION_FILLER_PATTERN, '')
        .replace(/[^\p{L}\p{N}]/gu, '')
    )
    .every((rest) => !rest)
}

/** Keeps the clock available when the router chose the tools for the rest of the message. */
function addTimeTools(selection: ChatSkillSelection, messages: any[]): ChatSkillSelection {
  const timeQuestion = getDirectTimeQuestionSkillSelection(messages)
  if (!timeQuestion) return selection
  if (!selection.useTools) {
    return {
      ...timeQuestion,
      extractMemories: selection.extractMemories,
      memoryReason: selection.memoryReason
    }
  }
  return { ...selection, skillIds: uniq([...selection.skillIds, 'general_chat']) }
}

export function getDirectTimeQuestionSkillSelection(messages: any[]): ChatSkillSelection | null {
  const latestUserText = getLatestUserText(messages)
  if (!looksLikeDirectTimeQuestion(latestUserText)) {
    return null
  }

  return {
    skillIds: ['general_chat'],
    confidence: 1,
    useTools: true,
    extractMemories: false,
    reason:
      "Direct question about the current time; force get_current_time so the reply uses the athlete's configured timezone instead of an inferred time.",
    usedFallback: false,
    source: 'fallback'
  }
}

const WEEKDAY = '(?:mon|tues|wednes|thurs|fri|satur|sun)day'
const RELATIVE_DAY = `(?:today|tonight|tomorrow|yesterday|(?:the )?day (?:before yesterday|after tomorrow)|(?:(?:this|next|last|this past|this coming) )?${WEEKDAY}|\\d+ days (?:ago|from now)|in \\d+ days)`

/**
 * The days other languages may name. Only weekdays, weeks and months: any other word, such as
 * "last workout", needs the router to look it up.
 */
const HU_DAY =
  '(?:ma|tegnap|holnap|tegnapelőtt|holnapután|(?:múlt|elmúlt|jövő) (?:hétfőn|kedden|szerdán|csütörtökön|pénteken|szombaton|vasárnap|héten|hónapban))'
const DE_DAY =
  '(?:heute|gestern|morgen|vorgestern|übermorgen|(?:am )?(?:letzten|nächsten) (?:montag|dienstag|mittwoch|donnerstag|freitag|samstag|sonnabend|sonntag|monat)|(?:letzte|nächste) woche)'
const ES_DAY =
  '(?:hoy|ayer|mañana|anteayer|el (?:lunes|martes|miércoles|jueves|viernes|sábado|domingo|mes) pasado|la semana pasada)'
const FR_DAY =
  "(?:d'aujourd'hui|d'hier|de demain|(?:de )?(?:lundi|mardi|mercredi|jeudi|vendredi|samedi|dimanche) (?:dernier|prochain)|de la semaine (?:dernière|prochaine)|du mois (?:dernier|prochain))"
const IT_DAY =
  '(?:oggi|ieri|domani|(?:lunedì|martedì|mercoledì|giovedì|venerdì|sabato) scorso|domenica scorsa|la settimana scorsa|il mese scorso)'
const NL_DAY =
  '(?:vandaag|gisteren|morgen|eergisteren|overmorgen|van vandaag|(?:afgelopen|vorige|volgende) (?:maandag|dinsdag|woensdag|donderdag|vrijdag|zaterdag|zondag|week|maand))'
const RU_DAY =
  '(?:вчера|завтра|позавчера|послезавтра|в прошлый (?:понедельник|вторник|четверг)|в прошлую (?:среду|пятницу|субботу)|в прошлое воскресенье|на прошлой неделе|в прошлом месяце)'

/**
 * Each pattern must cover a whole clause, so that "what day is my long run?" is left to the
 * router, which can attach the workout and planning tools. A past or future question must name
 * its day: "what was the date?" refers to something in the conversation.
 */
const DIRECT_DATE_QUESTION_PATTERNS = [
  // English
  `what(?:'s| is|s) (?:the |today's )?date(?: today)?(?: (?:of |on )?${RELATIVE_DAY})?`,
  `what(?:'s| is|s| was| will be) (?:the |today's )?date(?: today)? (?:(?:of |on )?${RELATIVE_DAY})`,
  `what(?:'s| is|s| was) ${RELATIVE_DAY}'s date`,
  `(?:what|which) (?:day|date)(?: of the (?:week|month))? (?:is|was|will) (?:it |be )?(?:today|${RELATIVE_DAY})`,
  `(?:what|which) (?:day|date)(?: of the (?:week|month))? is it(?: ${RELATIVE_DAY})?`,
  `today's date`,
  `when (?:is|was) (?:last|next|this) ${WEEKDAY}`,
  // Hungarian
  `(?:hányadika|mi a (?:mai )?dátum)(?: van)?(?: ma)?`,
  `milyen nap (?:van(?: ma)?|ma(?: van)?)`,
  `(?:milyen nap|hányadika|mi a dátum)(?: (?:van|volt|lesz))? ${HU_DAY}`,
  // German
  '(?:welcher tag|welches datum|der wievielte) (?:ist|haben wir)(?: es)?(?: heute)?',
  `(?:welcher tag|welches datum|der wievielte) (?:ist|war|haben wir)(?: es)? ${DE_DAY}`,
  'den wievielten haben wir(?: heute)?',
  'was ist (?:das heutige datum|das datum(?: heute| von heute)?)',
  // Spanish
  '(?:qué|que) (?:día|dia|fecha) es(?: hoy)?',
  `(?:qué|que) (?:día|dia|fecha) (?:es|fue|era) ${ES_DAY}`,
  '(?:a )?(?:qué|que) (?:día|dia|fecha) estamos(?: hoy)?',
  'cuál es la fecha(?: de hoy)?',
  // French
  "quel jour (?:sommes[- ]nous|on est|est[- ]on|est-ce)(?: aujourd'hui)?",
  "(?:on est|nous sommes) quel jour(?: aujourd'hui)?",
  "quelle date (?:sommes[- ]nous|on est)(?: aujourd'hui)?",
  "quelle est la date(?: d'aujourd'hui)?",
  `quelle (?:est|était) la date ${FR_DAY}`,
  // Italian
  'che (?:giorno|data) è(?: oggi)?',
  `che (?:giorno|data) (?:è|era) ${IT_DAY}`,
  'quanti ne abbiamo(?: oggi)?',
  'qual è la data(?: di oggi)?',
  // Dutch
  '(?:welke (?:dag|datum) is(?: het)?|wat is de datum|de hoeveelste is het)(?: vandaag| van vandaag)?',
  `(?:welke (?:dag|datum) (?:is|was)(?: het)?|wat is de datum|de hoeveelste is het) ${NL_DAY}`,
  // Russian
  '(?:какое сегодня число|какой сегодня день(?: недели)?|какая сегодня дата)',
  `(?:какое число|какой день(?: недели)?) (?:было|был|будет) ${RU_DAY}`,
  // Japanese
  '(?:今日|昨日|明日|先週の[月火水木金土日]曜日)は?(?:何日|何曜日|何月何日)(?:ですか|だっけ|でしたか)?',
  '今日の日付(?:は|を教えて(?:ください)?)?',
  // Chinese
  '(?:今天|昨天|明天|上(?:个)?(?:周|星期|礼拜)[一二三四五六日天])(?:是)?(?:几号|几月几[号日]|星期几|周几|礼拜几|什么日期)(?:呢|啊|了)?'
].map(
  (pattern) =>
    new RegExp(
      `^(?:(?:hey|hi|ok|okay|so|and|also|please|can you tell me|do you know|tell me) )*${pattern}(?: (?:again|please|now))?$`,
      'iu'
    )
)

const GREETING_CLAUSE_PATTERN =
  /^(?:hi|hey|hello|ok|okay|so|thanks|thank you|please|szia|hallo|hola|salut|bonjour|ciao)(?: coach)?$/i

/**
 * Whether the message asks for a calendar date and nothing else. A message that also asks for
 * something else is left to the router, so that it keeps the tools for that request.
 */
export function looksLikeDirectDateQuestion(text: string) {
  const clauses = splitIntoClauses(
    text
      .normalize('NFC')
      .replace(/’/g, "'")
      .replace(/[¿¡]/g, '')
      .replace(/[？。！]/g, '?')
  ).filter((clause) => !GREETING_CLAUSE_PATTERN.test(clause))

  return (
    clauses.length > 0 &&
    clauses.every((clause) => DIRECT_DATE_QUESTION_PATTERNS.some((pattern) => pattern.test(clause)))
  )
}

/** The date counterpart of getDirectTimeQuestionSkillSelection. */
export function getDirectDateQuestionSkillSelection(messages: any[]): ChatSkillSelection | null {
  if (!looksLikeDirectDateQuestion(getLatestUserText(messages))) {
    return null
  }

  return {
    skillIds: ['general_chat'],
    confidence: 1,
    useTools: true,
    extractMemories: false,
    reason:
      'Direct question about a calendar date; attach resolve_temporal_reference so the date is not computed by the model.',
    usedFallback: false,
    source: 'fallback'
  }
}

function getRecentAssistantReplyPresence(messages: any[]) {
  const latestAssistantText = getLatestAssistantText(messages)
  if (!latestAssistantText) return false

  const latestAssistantIndex = [...messages]
    .reverse()
    .findIndex((message) => message?.role === 'assistant')
  if (latestAssistantIndex === -1) return false

  return latestAssistantIndex <= 2
}

export function getFalseMissingReplySkillSelection(messages: any[]): ChatSkillSelection | null {
  if (!latestUserLooksLikeMissingReplyComplaint(messages)) {
    return null
  }

  if (!getRecentAssistantReplyPresence(messages)) {
    return null
  }

  return {
    skillIds: ['general_chat'],
    confidence: 1,
    useTools: false,
    extractMemories: false,
    reason:
      'The user appears to be reacting to tone or reply style, but the assistant already responded recently, so keep the turn in regular chat instead of creating a support ticket.',
    usedFallback: false,
    source: 'fallback'
  }
}

function buildRouterPrompt(params: {
  messages: any[]
  roomMetadata?: Record<string, any> | null
  requireToolApproval?: boolean
  nutritionTrackingEnabled?: boolean
}) {
  const latestUserText = getLatestUserText(params.messages)
  const fileTypes = getLatestUserFileTypes(params.messages)
  const recentConversation = getRecentConversationSummary(params.messages)
  const replyNote = getLatestUserMessage(params.messages)?.metadata?.replyNote
  const pendingToolNames = getPendingApprovalToolNames(params.messages)
  const historySummary =
    typeof params.roomMetadata?.historySummary === 'string'
      ? params.roomMetadata.historySummary.slice(0, 500)
      : ''

  const skillsText = sortSkillIds([...CHAT_SKILL_IDS]).map((skillId) => {
    const skill = CHAT_SKILL_MANIFESTS[skillId]
    return `- ${skill.id}: ${skill.description}`
  })

  return `You route multilingual athlete-chat turns into skill bundles.

Choose from these skills:
${skillsText.join('\n')}

Rules:
- Prefer the smallest set of skills that can answer the current turn.
- Multiple skills are allowed when one skill provides the main workflow and another provides required helper context or supporting tools.
- Use "support" for tickets, issues, bugs, or support workflows.
- Use "planning_read" for upcoming/planned workout questions.
- Use "planning_write" for generating or changing a whole training week, for requests for a new training plan, and for creating, moving, adjusting, publishing, or deleting planned workouts or availability.
- Use "workout_read" for completed or recent workout analysis.
- Use "workout_update" for edits to a completed workout record, for logging a finished workout that was not imported, for deleting a finished workout, and for linking one to a planned session or unlinking it.
- Use "profile" for athlete profile, sport settings, zones, units, or preference changes.
- Use "availability" for schedule slots, training availability, gym access, or day constraints.
- Use "goals" to list, create or change tracked goals, races and other events, also when a race moves to another date.
- Use "recommendations" for workout recommendations or recommendation details, and when the user accepts a recommendation that was shown.
- Use "wellness" for recovery metrics, saving daily values such as sleep, resting heart rate, mood or stress, symptom logging, sleep, soreness, fatigue, or wellness history, and always when the athlete mentions pain, an injury, an illness or another symptom.
- Use "analysis" for training-load analysis, forecasting, explicit math, pace/zones calculations, or charts.
- Use "nutrition" for meal, hydration, fueling, or nutrition-log requests.
- Use "memory" when the user explicitly asks to remember, forget, review, or update saved memory. A goal or race that they want to set or change is "goals", not "memory".
- Use "general_chat" when no tools are needed right now.
- If a write workflow is already in progress and the user reports a problem with approval UI, missing buttons, or asks what happened, keep the original write skill in the bundle. You may add "support", but do not replace the write skill with support-only routing.
- Preserve helper tool access when needed. Example: nutrition logging "right now" still needs time-related helper tools; relative-day writes still need temporal resolution tools.
- Never route a turn to tool-free behavior if the assistant still needs tools to safely complete or explain an in-progress mutation.
- If the latest user message has files but no text, you can't see what they show. Unless the assistant just asked for the file, choose "nutrition" (a meal photo), "planning_write" (a training plan) and "workout_read" (a finished workout) with useTools true and full confidence.
- If unsure, return skillIds ["general_chat"] and useTools false.
- This router must work across languages. Infer intent semantically, not by English-only wording.
- No more than 3 skills.
- useTools should be true only when the current turn needs tool access now.
- Set extractMemories true when the latest user turn likely contains durable memory worth capturing after the reply, even if no memory tool is needed in this turn.
- Keep extractMemories false for explicit remember/forget commands, since those should use memory tools directly.

Context:
- Tool approval enabled: ${params.requireToolApproval ? 'yes' : 'no'}
- Nutrition tracking enabled: ${params.nutritionTrackingEnabled === false ? 'no' : 'yes'}
${historySummary ? `- Room history summary: ${historySummary}\n` : ''}${pendingToolNames.length > 0 ? `- Prepared, not approved yet: ${pendingToolNames.join(', ')}\n` : ''}
Recent conversation:
${recentConversation || '(none)'}

Latest user message:
${latestUserText || '(no text)'}${fileTypes.length > 0 ? `\nAttached files: ${fileTypes.join(', ')}` : ''}${typeof replyNote === 'string' ? `\n${shortenText(replyNote, 500)}` : ''}

Guardrails:
- Do not route to "support" just because the user says things like "why no text back", "why no reply", or similar conversational complaints when the recent conversation already shows the assistant replying normally.
- For those cases, prefer "general_chat" unless the user explicitly asks to report a bug, open a ticket, contact support, or fix a real product failure.`
}

function normalizeChatSkillSelection(raw: Partial<ChatSkillSelection> | null | undefined) {
  const validSkillIds = uniq(
    Array.isArray(raw?.skillIds)
      ? raw!.skillIds.filter((skillId): skillId is ChatSkillId =>
          CHAT_SKILL_IDS.includes(skillId as ChatSkillId)
        )
      : []
  ).slice(0, 3)
  const memoryReason = raw?.memoryReason && shortenText(raw.memoryReason, 240)
  const reason = raw?.reason && shortenText(raw.reason, 240)

  const confidence = Number.isFinite(raw?.confidence) ? Number(raw?.confidence) : 0
  const useTools = !!raw?.useTools
  const extractMemories = !!raw?.extractMemories
  const normalizedSkillIds =
    validSkillIds.length > 0 ? validSkillIds.filter((skillId) => skillId !== 'general_chat') : []
  const hasOnlyGeneralChat =
    validSkillIds.length > 0 && validSkillIds.every((skillId) => skillId === 'general_chat')

  if (confidence >= ROUTER_CONFIDENCE_THRESHOLD && hasOnlyGeneralChat) {
    return {
      skillIds: ['general_chat'] as ChatSkillId[],
      confidence,
      useTools: false,
      extractMemories,
      memoryReason,
      reason,
      usedFallback: false,
      source: 'router' as const
    }
  }

  if (confidence < ROUTER_CONFIDENCE_THRESHOLD || normalizedSkillIds.length === 0) {
    return {
      skillIds: ['general_chat'] as ChatSkillId[],
      confidence,
      useTools: false,
      extractMemories: confidence >= ROUTER_CONFIDENCE_THRESHOLD ? extractMemories : false,
      memoryReason,
      reason: reason || 'Low-confidence or empty router result.',
      usedFallback: true,
      source: 'fallback' as const
    }
  }

  return {
    skillIds: sortSkillIds(normalizedSkillIds),
    confidence,
    useTools,
    extractMemories,
    memoryReason,
    reason,
    usedFallback: false,
    source: 'router' as const
  }
}

function inferToolNameFromPart(part: any) {
  if (typeof part?.toolName === 'string' && part.toolName) return part.toolName
  if (typeof part?.type === 'string' && part.type.startsWith('tool-')) {
    return part.type.slice('tool-'.length)
  }
  return null
}

function getPartsOf(message: any): any[] {
  if (Array.isArray(message?.parts)) return message.parts
  return Array.isArray(message?.content) ? message.content : []
}

function getPendingApprovalToolNames(messages: any[]) {
  const toolNames = new Set<string>()
  // The message that asked keeps its request after the answer. A refused action can be approved again.
  const answeredIds = new Set<string>(
    messages
      .filter((message) => message?.role === 'tool')
      .flatMap(getPartsOf)
      .filter(
        (part) =>
          part?.type === 'tool-approval-response' ||
          (part?.type === 'tool-result' && !getToolResultError(part.result))
      )
      .flatMap((part) => [part.toolCallId, part.approvalId])
      .filter(Boolean)
  )

  const latestUserIndex = messages.findLastIndex((message) => message?.role === 'user')
  // A reply in between cancelled the draft, as in approval-continuation.ts. One sent while the draft
  // was still being generated did not.
  const isCancelled = (index: number) => {
    const finishedAt = messages[index].metadata?.turnFinishedAt
    return messages
      .slice(index + 1, latestUserIndex)
      .some(
        (reply) =>
          reply?.role === 'user' &&
          (!finishedAt || new Date(reply.createdAt) > new Date(finishedAt))
      )
  }

  for (const [index, message] of messages.entries()) {
    if (isCancelled(index)) continue
    const metadata = message?.metadata || {}
    const pendingApprovals = Array.isArray(metadata?.pendingApprovals)
      ? metadata.pendingApprovals
      : []

    for (const pending of pendingApprovals) {
      if (answeredIds.has(pending?.toolCallId)) continue
      if (typeof pending?.toolName === 'string' && pending.toolName) {
        toolNames.add(pending.toolName)
      }
    }

    for (const part of getPartsOf(message)) {
      if (answeredIds.has(part?.toolCallId) || answeredIds.has(part?.approval?.id)) continue
      const state = typeof part?.state === 'string' ? part.state : ''
      const toolName = inferToolNameFromPart(part)
      if (state === 'approval-requested' && toolName) {
        toolNames.add(toolName)
      }
    }
  }

  return [...toolNames]
}

function latestUserMentionsApprovalUiIssue(messages: any[]) {
  const latestUserText = getLatestUserText(messages).toLowerCase()
  if (!latestUserText) return false

  return ['approve', 'approval', 'button', 'gomb', 'jóváhagy'].some((word) =>
    latestUserText.includes(word)
  )
}

/** Phrases that can be about a prepared action, but also about anything else, such as a lunch. */
function latestUserMissesSomething(messages: any[]) {
  const latestUserText = getLatestUserText(messages).toLowerCase()

  return [
    'cannot see',
    "can't see",
    'dont see',
    "don't see",
    'nem latom',
    'nem látom',
    'missing',
    'not visible',
    'where is'
  ].some((phrase) => latestUserText.includes(phrase))
}

/**
 * Keeps the tools of a prepared action beside those that the router chose, for a message that may
 * or may not be about that action.
 */
function keepPendingApprovalSkills(
  selection: ChatSkillSelection,
  messages: any[]
): ChatSkillSelection {
  if (!latestUserMissesSomething(messages)) return selection
  const pendingSkillIds = getSkillIdsForToolNames(getPendingApprovalToolNames(messages))
  if (pendingSkillIds.length === 0) return selection

  const routedSkillIds = selection.skillIds.filter((skillId) => skillId !== 'general_chat')
  return {
    ...selection,
    skillIds: sortSkillIds(uniq([...routedSkillIds, ...pendingSkillIds])),
    useTools: true,
    source: 'pending_approval'
  }
}

function latestUserLooksLikeApprovalContinuation(messages: any[]) {
  const latestUserText = getLatestUserText(messages).trim().toLowerCase()
  if (!latestUserText) return false

  if (latestUserMentionsApprovalUiIssue(messages)) {
    return true
  }

  const exactMatches = new Set([
    'yes',
    'y',
    'ok',
    'okay',
    'sure',
    'approve',
    'approved',
    'go ahead',
    'do it',
    'proceed',
    'confirm',
    'confirmed',
    'delete it',
    'cancel it',
    'no',
    'nope',
    'stop',
    'dont',
    "don't",
    'igen',
    'jó',
    'jo',
    'mehet',
    'torold',
    'töröld',
    'ne',
    'nem'
  ])

  if (exactMatches.has(latestUserText)) {
    return true
  }

  const phrasePatterns = [
    'approve',
    'approved',
    'go ahead',
    'do it',
    'proceed',
    'confirm',
    'confirmed',
    'delete it',
    'cancel it',
    'yes,',
    'no,',
    'igen,',
    'mehet',
    'töröld',
    'torold'
  ]

  return phrasePatterns.some((pattern) => latestUserText.includes(pattern))
}

/** Phrases that ask for a repeat wherever they stand. */
const RETRY_PHRASE_PATTERN =
  /(?<!\p{L})(?:retry|try (?:(?:it|that|this) )?again|run (?:it|that|this) again|pr[óo]b[áa]l\p{L}* (?:meg )?[úu]jra)(?!\p{L})/u

/** Words that ask for a repeat only in a short message: "I had oats again" is something else. */
const RETRY_WORD_PATTERN = /(?<!\p{L})(?:again|once more|[úu]jra|megint)(?!\p{L})/u

function latestUserLooksLikeRetryRequest(messages: any[]) {
  const latestUserText = getLatestUserText(messages).trim().toLowerCase()

  return (
    RETRY_PHRASE_PATTERN.test(latestUserText) ||
    (countWords(latestUserText) <= 6 && RETRY_WORD_PATTERN.test(latestUserText))
  )
}

function looksLikeRetryableToolFailureAssistantMessage(message: any) {
  if (message?.role !== 'assistant') {
    return false
  }

  const skillSelection = message?.metadata?.skillSelection
  const skillIds: ChatSkillId[] = Array.isArray(skillSelection?.skillIds)
    ? skillSelection.skillIds.filter((skillId: any): skillId is ChatSkillId =>
        CHAT_SKILL_IDS.includes(skillId as ChatSkillId)
      )
    : []

  if (
    !skillSelection?.useTools ||
    !skillIds.some((skillId: ChatSkillId) => skillId !== 'general_chat')
  ) {
    return false
  }

  const content = String(message?.content || '').toLowerCase()

  return (
    /retry your last message|response issue|technical issue|processing issue/.test(content) ||
    Boolean(message?.metadata?.turnFailureReason)
  )
}

export function getSkillIdsForToolNames(toolNames: string[]) {
  const matches = uniq(
    toolNames.flatMap((toolName) =>
      Object.values(CHAT_SKILL_MANIFESTS)
        .filter((skill) => skill.toolNames.includes(toolName))
        .map((skill) => skill.id)
    )
  )

  return sortSkillIds(matches.filter((skillId) => skillId !== 'general_chat'))
}

export function getContinuationSkillSelection(messages: any[]): ChatSkillSelection | null {
  const toolCallToName = new Map<string, string>()

  for (const message of messages) {
    const parts = Array.isArray(message?.parts)
      ? message.parts
      : Array.isArray(message?.content)
        ? message.content
        : []

    for (const part of parts) {
      const toolCallId = part?.toolCallId || part?.approvalId
      const toolName = inferToolNameFromPart(part)
      if (
        toolCallId &&
        toolName &&
        toolName !== 'approval-response' &&
        toolName !== 'approval-request'
      ) {
        toolCallToName.set(toolCallId, toolName)
      }
    }
  }

  const latestMessage = messages[messages.length - 1]
  if (latestMessage?.role !== 'tool') {
    return null
  }

  const latestParts = Array.isArray(latestMessage?.parts)
    ? latestMessage.parts
    : Array.isArray(latestMessage?.content)
      ? latestMessage.content
      : []

  const continuationToolNames = uniq(
    latestParts
      .filter((part: any) => part?.type === 'tool-approval-response')
      .map((part: any) => toolCallToName.get(part.toolCallId || part.approvalId))
      .filter((toolName: string | undefined): toolName is string => !!toolName)
  )

  if (!continuationToolNames.length) {
    return null
  }

  const skillIds = getSkillIdsForToolNames(continuationToolNames as string[])
  if (!skillIds.length) {
    return null
  }

  return {
    skillIds,
    confidence: 1,
    useTools: true,
    extractMemories: false,
    reason: 'Continuation of an approved tool action.',
    usedFallback: false,
    source: 'continuation'
  }
}

export function getPendingApprovalSkillSelection(messages: any[]): ChatSkillSelection | null {
  const pendingToolNames = getPendingApprovalToolNames(messages)
  if (!pendingToolNames.length) {
    return null
  }

  if (!latestUserLooksLikeApprovalContinuation(messages)) {
    return null
  }

  const skillIds = getSkillIdsForToolNames(pendingToolNames)
  if (!skillIds.length) {
    return null
  }

  const combinedSkillIds = latestUserMentionsApprovalUiIssue(messages)
    ? sortSkillIds(uniq([...skillIds, 'support']))
    : skillIds

  return {
    skillIds: combinedSkillIds,
    confidence: 1,
    useTools: true,
    extractMemories: false,
    reason:
      'A previously prepared approval-required action is still pending, so preserve the original tool domain and any support context.',
    usedFallback: false,
    source: 'pending_approval'
  }
}

export function getRetryContinuationSkillSelection(messages: any[]): ChatSkillSelection | null {
  if (!latestUserLooksLikeRetryRequest(messages)) {
    return null
  }

  // Only the latest answer: after a later one, an old failure is no longer what "again" means.
  const message = messages.findLast((entry) => entry?.role === 'assistant')
  if (!looksLikeRetryableToolFailureAssistantMessage(message)) return null

  const skillIds = sortSkillIds(
    uniq(
      (message.metadata.skillSelection.skillIds as ChatSkillId[]).filter(
        (skillId) => skillId !== 'general_chat'
      )
    )
  )
  if (!skillIds.length) return null

  return {
    skillIds,
    confidence: 1,
    useTools: true,
    extractMemories: false,
    reason:
      'Retry the most recent failed tool-enabled action instead of falling back to general chat.',
    usedFallback: false,
    source: 'retry_continuation'
  }
}

async function logRouterUsage(params: {
  userId: string
  turnId?: string
  provider: string
  model: string
  success: boolean
  promptPreview: string
  responsePreview: string
  durationMs: number
  usage?: {
    inputTokens?: number
    outputTokens?: number
    inputTokenDetails?: { cacheReadTokens?: number }
    outputTokenDetails?: { reasoningTokens?: number }
  } | null
  errorMessage?: string | null
  errorType?: string | null
}) {
  const promptTokens = params.usage?.inputTokens || 0
  const completionTokens = params.usage?.outputTokens || 0
  const cachedTokens = params.usage?.inputTokenDetails?.cacheReadTokens || 0
  const reasoningTokens = params.usage?.outputTokenDetails?.reasoningTokens || 0

  await prisma.llmUsage
    .create({
      data: {
        userId: params.userId,
        turnId: params.turnId,
        provider: params.provider,
        model: params.model,
        modelType: 'router',
        operation: 'chat_skill_router',
        entityType: 'ChatTurn',
        entityId: params.turnId,
        promptTokens,
        completionTokens,
        cachedTokens,
        reasoningTokens,
        totalTokens: promptTokens + completionTokens,
        estimatedCost:
          params.provider === 'gemini'
            ? calculateLlmCost(
                params.model,
                promptTokens,
                completionTokens + reasoningTokens,
                cachedTokens
              )
            : 0,
        durationMs: params.durationMs,
        success: params.success,
        errorType: params.errorType || null,
        errorMessage: params.errorMessage || null,
        promptPreview: params.promptPreview.slice(0, 500),
        responsePreview: params.responsePreview.slice(0, 500)
      }
    })
    .catch(() => null)
}

export async function classifyChatSkills(
  params: ChatSkillRouterParams
): Promise<ChatSkillSelection> {
  const falseMissingReply = getFalseMissingReplySkillSelection(params.messages)
  if (falseMissingReply) {
    await logRouterUsage({
      userId: params.userId,
      turnId: params.turnId,
      provider: 'internal',
      model: 'false_missing_reply_guard',
      success: true,
      promptPreview: getLatestUserText(params.messages) || '(missing reply complaint)',
      responsePreview: JSON.stringify(falseMissingReply),
      durationMs: 0
    })
    return falseMissingReply
  }

  const continuation = getContinuationSkillSelection(params.messages)
  if (continuation) {
    await logRouterUsage({
      userId: params.userId,
      turnId: params.turnId,
      provider: 'internal',
      model: 'approval_continuation',
      success: true,
      promptPreview: getLatestUserText(params.messages) || '(continuation)',
      responsePreview: JSON.stringify(continuation),
      durationMs: 0
    })
    return continuation
  }

  const pendingApproval = getPendingApprovalSkillSelection(params.messages)
  if (pendingApproval) {
    await logRouterUsage({
      userId: params.userId,
      turnId: params.turnId,
      provider: 'internal',
      model: 'pending_approval_context',
      success: true,
      promptPreview: getLatestUserText(params.messages) || '(pending approval)',
      responsePreview: JSON.stringify(pendingApproval),
      durationMs: 0
    })
    return pendingApproval
  }

  const retryContinuation = getRetryContinuationSkillSelection(params.messages)
  if (retryContinuation) {
    await logRouterUsage({
      userId: params.userId,
      turnId: params.turnId,
      provider: 'internal',
      model: 'retry_continuation',
      success: true,
      promptPreview: getLatestUserText(params.messages) || '(retry continuation)',
      responsePreview: JSON.stringify(retryContinuation),
      durationMs: 0
    })
    return retryContinuation
  }

  const directTimeQuestion = getDirectTimeQuestionSkillSelection(params.messages)
  if (directTimeQuestion && asksOnlyForTheTime(getLatestUserText(params.messages))) {
    await logRouterUsage({
      userId: params.userId,
      turnId: params.turnId,
      provider: 'internal',
      model: 'direct_time_question_guard',
      success: true,
      promptPreview: getLatestUserText(params.messages) || '(direct time question)',
      responsePreview: JSON.stringify(directTimeQuestion),
      durationMs: 0
    })
    return directTimeQuestion
  }

  const directDateQuestion = getDirectDateQuestionSkillSelection(params.messages)
  if (directDateQuestion) {
    await logRouterUsage({
      userId: params.userId,
      turnId: params.turnId,
      provider: 'internal',
      model: 'direct_date_question_guard',
      success: true,
      promptPreview: getLatestUserText(params.messages) || '(direct date question)',
      responsePreview: JSON.stringify(directDateQuestion),
      durationMs: 0
    })
    return directDateQuestion
  }

  const prompt = buildRouterPrompt(params)
  const startedAt = Date.now()
  const google = createGeminiProvider()

  try {
    const { object, usage } = await generateObject({
      model: google(ROUTER_MODEL_ID),
      schema: skillSelectionSchema,
      prompt,
      maxRetries: 1,
      abortSignal: params.abortSignal
        ? AbortSignal.any([params.abortSignal, AbortSignal.timeout(ROUTER_TIMEOUT_MS)])
        : AbortSignal.timeout(ROUTER_TIMEOUT_MS)
    })

    const selection = keepPendingApprovalSkills(
      addTimeTools(normalizeChatSkillSelection(object as ChatSkillSelection), params.messages),
      params.messages
    )

    await logRouterUsage({
      userId: params.userId,
      turnId: params.turnId,
      provider: 'gemini',
      model: ROUTER_MODEL_ID,
      success: true,
      promptPreview: prompt,
      responsePreview: JSON.stringify(selection),
      durationMs: Date.now() - startedAt,
      usage: usage as any
    })

    return selection
  } catch (error: any) {
    // Read tools only: without them the answer couldn't use any of the athlete's data.
    const selection = keepPendingApprovalSkills(
      addTimeTools(
        {
          skillIds: ['planning_read', 'workout_read', 'wellness'],
          confidence: 0,
          useTools: true,
          extractMemories: false,
          reason: 'Router error fallback.',
          usedFallback: true,
          source: 'fallback'
        },
        params.messages
      ),
      params.messages
    )

    await logRouterUsage({
      userId: params.userId,
      turnId: params.turnId,
      provider: 'gemini',
      model: ROUTER_MODEL_ID,
      success: false,
      promptPreview: prompt,
      responsePreview: JSON.stringify(selection),
      durationMs: Date.now() - startedAt,
      errorType: 'ROUTER_FAILED',
      errorMessage: error?.message || 'Chat skill routing failed.'
    })

    return selection
  }
}

export function selectToolsForSkills(
  allTools: Record<string, any>,
  skillIds: ChatSkillId[],
  options: { useTools?: boolean } = {}
) {
  if (!options.useTools) return {}

  const selectedSkillIds = uniq(
    skillIds.filter((skillId): skillId is ChatSkillId =>
      CHAT_SKILL_IDS.includes(skillId as ChatSkillId)
    )
  )

  const contextFlags = uniq(
    selectedSkillIds.flatMap((skillId) => CHAT_SKILL_MANIFESTS[skillId]?.contextFlags || [])
  )

  const selectedToolNames = uniq([
    ...selectedSkillIds.flatMap((skillId) => CHAT_SKILL_MANIFESTS[skillId]?.toolNames || []),
    ...(contextFlags.includes('time') ? ['get_current_time'] : []),
    ...(contextFlags.includes('date_context') ? ['resolve_temporal_reference'] : [])
  ]).filter((toolName) => !isChatToolTemporarilyDisabled(toolName))

  const selectedTools = Object.fromEntries(
    Object.entries(allTools).filter(([toolName]) => selectedToolNames.includes(toolName))
  )

  return filterChatToolsForChat(selectedTools)
}

async function toolRequiresApproval(tool: any) {
  if (!tool) return false
  if (typeof tool.needsApproval === 'boolean') return tool.needsApproval
  if (typeof tool.needsApproval === 'function') {
    try {
      return !!(await tool.needsApproval())
    } catch {
      return false
    }
  }
  return false
}

export async function resolveApprovalToolNamesForSelection(
  tools: Record<string, any>,
  options: { useTools?: boolean } = {}
) {
  if (!options.useTools) {
    return []
  }

  const approvalToolNames: string[] = []

  for (const [toolName, tool] of Object.entries(tools)) {
    if (await toolRequiresApproval(tool)) {
      approvalToolNames.push(toolName)
    }
  }

  return approvalToolNames.sort()
}

export function composeSkillInstructions(
  baseInstruction: string,
  skillIds: ChatSkillId[],
  context: ComposeSkillInstructionsContext = {}
) {
  const selectedSkills = sortSkillIds(
    uniq(
      skillIds.filter((skillId): skillId is ChatSkillId =>
        CHAT_SKILL_IDS.includes(skillId as ChatSkillId)
      )
    )
  )

  if (!selectedSkills.length || selectedSkills.every((skillId) => skillId === 'general_chat')) {
    const contextFlags = uniq(
      selectedSkills.flatMap((skillId) => CHAT_SKILL_MANIFESTS[skillId]?.contextFlags || [])
    )
    const timeToolInstruction =
      context.useTools && contextFlags.includes('time')
        ? `\n\n## Time Tool Usage (CRITICAL)

- The athlete is asking about the current time or a calendar date.
- For the time, today's date or "now", call \`get_current_time\` and answer using its returned \`local_formatted\` value and \`timezone\` field.
- For any other day (e.g. "last Tuesday"), call \`resolve_temporal_reference\` with the phrase in English, or with \`offset_days\`, and use its \`resolved_date\`.
- Do not infer, guess, or compute the time or date yourself, and never assume UTC. Always ground the answer in what the tool returns.`
        : ''

    return `${baseInstruction}\n\n${CHAT_SKILL_MANIFESTS.general_chat.instructionFragment}${timeToolInstruction}`
  }

  if (!context.useTools) {
    const contextualDomains = selectedSkills.filter((skillId) => skillId !== 'general_chat')
    const contextualHint = contextualDomains.length
      ? `- Domain context for this turn: ${contextualDomains.join(', ')}.\n- Answer without tools and never imply a tool action was executed.`
      : ''

    return [
      baseInstruction,
      '## Active Skill Instructions',
      CHAT_SKILL_MANIFESTS.general_chat.instructionFragment,
      contextualHint
    ]
      .filter(Boolean)
      .join('\n\n')
  }

  const fragments = selectedSkills
    .map((skillId) => {
      const baseFragment =
        context.aiRequireToolApproval === false
          ? stripApprovalInstructionLines(CHAT_SKILL_MANIFESTS[skillId].instructionFragment)
          : CHAT_SKILL_MANIFESTS[skillId].instructionFragment

      if (skillId === 'nutrition' && context.nutritionTrackingEnabled === false) {
        return `${baseFragment}\n- Nutrition tracking may be limited; handle missing nutrition data explicitly.`
      }

      return baseFragment
    })
    .join('\n\n')

  const approvalToolNames = uniq(context.approvalToolNames || [])

  const approvalInstruction = approvalToolNames.length
    ? `## Active Approval Rules

The following tools require explicit user approval before execution:
${approvalToolNames.map((toolName) => `- \`${toolName}\``).join('\n')}

When using any of these tools:
- Do not claim the action is already done before approval.
- Approval only exists after you emit the actual tool call in this turn. Without the tool call, there is nothing for the user to approve.
- If the request is specific enough, emit the tool call immediately and let the system render the approval UI.
- Do not ask the user to click **Approve** or to confirm in prose as a substitute for making the tool call.
- If the user approves a prepared tool action, immediately execute that approved tool.
- If the user responds with text instead of approving, the draft is cancelled and must be re-created if still needed.
- If the user denies approval, treat it as user intent and ask what should change.`
    : ''

  // Some tools ask for approval even when the athlete turned approvals off.
  const executionIntegrityInstruction =
    context.aiRequireToolApproval === false && !approvalToolNames.length
      ? `## Execution Integrity Rules

- Never claim that a write action was completed, is currently being applied, or was handled manually unless a matching tool call actually succeeded in this turn.
- When helper tools are available for the selected domains, use them instead of improvising missing facts like the current time, resolved date, or record IDs.
- When tools are enabled and the user refers to an existing record by title, date, rough timeframe, or descriptive text, use discovery/read tools first to identify the exact target before mutating.
- Do not finish a tool-enabled turn with zero tool calls unless you are asking a specific blocking clarification question that names the missing detail.
- If tools are enabled for this turn and the user has already provided enough information, prefer calling the relevant tool over answering with unsupported free text.`
      : `## Execution Integrity Rules

- Never claim that a write action was completed, is currently being applied, or was handled manually unless a matching tool call actually succeeded in this turn.
- If a write action still needs approval, say it is pending approval. Do not imply it already happened.
- If approval is required for a write action, approval must come from a real tool call in this turn. Never ask the user to approve, confirm, or click **Approve** unless that tool call has already been emitted.
- If the user reports that approval UI is missing or broken, explain that the action is blocked until approval can be completed or the action is re-issued through the proper tool flow.
- When helper tools are available for the selected domains, use them instead of improvising missing facts like the current time, resolved date, or record IDs.
- When tools are enabled and the user refers to an existing record by title, date, rough timeframe, or descriptive text, use discovery/read tools first to identify the exact target before mutating.
- Do not finish a tool-enabled turn with zero tool calls unless you are asking a specific blocking clarification question that names the missing detail.
- If tools are enabled for this turn and the user has already provided enough information, prefer calling the relevant tool over answering with unsupported free text.`

  return [
    baseInstruction,
    '## Active Skill Instructions',
    fragments,
    approvalInstruction,
    executionIntegrityInstruction
  ]
    .filter(Boolean)
    .join('\n\n')
}

export function getChatSkillManifests() {
  return CHAT_SKILL_MANIFESTS
}
