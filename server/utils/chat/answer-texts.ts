import messagesDe from '../../../app/i18n/de/server-errors.json' with { type: 'json' }
import messagesEn from '../../../app/i18n/en/server-errors.json' with { type: 'json' }
import messagesEs from '../../../app/i18n/es/server-errors.json' with { type: 'json' }
import messagesFr from '../../../app/i18n/fr/server-errors.json' with { type: 'json' }
import messagesHu from '../../../app/i18n/hu/server-errors.json' with { type: 'json' }
import messagesIt from '../../../app/i18n/it/server-errors.json' with { type: 'json' }
import messagesJa from '../../../app/i18n/ja/server-errors.json' with { type: 'json' }
import messagesNl from '../../../app/i18n/nl/server-errors.json' with { type: 'json' }
import messagesRu from '../../../app/i18n/ru/server-errors.json' with { type: 'json' }
import messagesZh from '../../../app/i18n/zh/server-errors.json' with { type: 'json' }
import chatDe from '../../../app/i18n/de/chat.json' with { type: 'json' }
import chatEn from '../../../app/i18n/en/chat.json' with { type: 'json' }
import chatEs from '../../../app/i18n/es/chat.json' with { type: 'json' }
import chatFr from '../../../app/i18n/fr/chat.json' with { type: 'json' }
import chatHu from '../../../app/i18n/hu/chat.json' with { type: 'json' }
import chatIt from '../../../app/i18n/it/chat.json' with { type: 'json' }
import chatJa from '../../../app/i18n/ja/chat.json' with { type: 'json' }
import chatNl from '../../../app/i18n/nl/chat.json' with { type: 'json' }
import chatRu from '../../../app/i18n/ru/chat.json' with { type: 'json' }
import chatZh from '../../../app/i18n/zh/chat.json' with { type: 'json' }
import type { ServerMessageCode } from '../../../shared/server-messages'
import { findServerMessage } from '../../../shared/server-messages'
import {
  AI_LANGUAGE_TO_UI_LOCALE,
  normalizeUiLocale,
  type UiLocale
} from '../../../shared/ui-locale'
import { prisma } from '../db'
import { loadWarningReasons } from '../plans/load-warning'
import { getToolResultError } from './tool-execution'

const MESSAGES: Record<UiLocale, Record<ServerMessageCode, string>> = {
  de: messagesDe,
  en: messagesEn,
  es: messagesEs,
  fr: messagesFr,
  hu: messagesHu,
  it: messagesIt,
  ja: messagesJa,
  nl: messagesNl,
  ru: messagesRu,
  zh: messagesZh
}
const CHAT_TEXTS: Record<UiLocale, Record<string, string>> = {
  de: chatDe,
  en: chatEn,
  es: chatEs,
  fr: chatFr,
  hu: chatHu,
  it: chatIt,
  ja: chatJa,
  nl: chatNl,
  ru: chatRu,
  zh: chatZh
}

/**
 * The language of answers that no model writes. The coach starts in the language of the AI settings.
 * English is their default, so then the language of the app decides.
 */
export function chatAnswerLocale(
  user?: { language?: string | null; uiLanguage?: string | null } | null
): UiLocale {
  const coachLocale = AI_LANGUAGE_TO_UI_LOCALE[user?.language ?? '']
  if (coachLocale && coachLocale !== 'en') return coachLocale
  return normalizeUiLocale(user?.uiLanguage) ?? 'en'
}

/** Never fails: an answer in English is better than none. */
export async function getChatAnswerLocale(userId: string): Promise<UiLocale> {
  try {
    return chatAnswerLocale(
      await prisma.user.findUnique({
        where: { id: userId },
        select: { language: true, uiLanguage: true }
      })
    )
  } catch (error) {
    console.error('[ChatTurn] Reading the language of the athlete failed:', { userId, error })
    return 'en'
  }
}

export function answerText(
  locale: UiLocale,
  code: ServerMessageCode,
  params: Record<string, string | number> = {}
) {
  return MESSAGES[locale][code].replace(/\{(\w+)\}/g, (_match, name) => String(params[name]))
}

/** A text that a tool wrote in English, translated where it is one of the known messages. */
function toolText(locale: UiLocale, text: string) {
  const match = locale === 'en' ? null : findServerMessage(text)
  if (match?.code === 'chat_food_limit' && match.params?.reason) {
    const reason = findServerMessage(match.params.reason)
    if (reason) match.params.reason = answerText(locale, reason.code, reason.params)
  }
  return match ? answerText(locale, match.code, match.params) : text
}

export function toolLabel(locale: UiLocale, toolName: string) {
  const name = toolName.replaceAll('_', ' ')
  return locale === 'en' ? name : CHAT_TEXTS[locale][`tool_name_${toolName}`] || name
}

/** These tools only start a job, so their result is not there yet. */
const STARTS_A_JOB = /^(generate_|sync_|adjust_planned_workout$|analyze_activity$)/

function changedName(result: any, args: any): string | null {
  const names = [
    result?.title,
    result?.workout?.title,
    result?.profile?.name,
    result?.ticket?.title,
    args?.title,
    args?.item_name
  ]
  return names.find((name) => typeof name === 'string' && name.trim())?.trim() ?? null
}

/** The change is not all there: a part of it failed, was left out or stays as it was elsewhere. */
function isIncomplete(result: any, args: any) {
  return Boolean(
    result?.structure_error ||
    result?.structure_generation_skipped_reason ||
    result?.outcome === 'already_exists' ||
    result?.removal_pending ||
    result?.stays_in_intervals ||
    // Clearing the snacks keeps what is no snack.
    (args?.meal_type && !args.item_id && !args.item_name && result?.remaining_items?.length)
  )
}

/** Saved here, but Intervals.icu does not have it yet. */
const isSyncPending = (result: any) =>
  [result?.status, result?.sync_status].some(
    (status) => status === 'PENDING' || status === 'QUEUED_FOR_SYNC'
  )

/** What still waits or is out of date after a change. The tool's own message may leave it out. */
function openStates(locale: UiLocale, result: any, message: string) {
  const states: string[] = []
  // The English messages of the tools already tell of a pending sync
  if (isSyncPending(result) && (locale !== 'en' || !message))
    states.push(answerText(locale, 'chat_sync_pending'))
  if (locale !== 'en' && result?.structure_generation === 'queued')
    states.push(answerText(locale, 'chat_intervals_queued'))
  if (result?.analysis_outdated) states.push(answerText(locale, 'chat_analysis_outdated'))
  return states
}

/**
 * What a tool did, for the athlete. Tools describe it in English. In another language a short text
 * for the kind of outcome replaces that, with the name of what was changed. Only the
 * tool says what is missing from an incomplete change, so its own text stays then.
 */
export function describeToolOutcome(
  locale: UiLocale,
  toolName: string,
  result: any,
  args?: any
): string {
  const tool = toolLabel(locale, toolName)
  const error = getToolResultError(result)
  if (error) {
    return answerText(locale, 'chat_tool_failed', { tool, reason: toolText(locale, error) })
  }
  const message = typeof result?.message === 'string' ? result.message.trim() : ''
  if (toolName === 'update_workout_notes' && result?.added === false)
    return answerText(locale, 'chat_note_unchanged')
  if (result?.workout_saved && result.structure_generation === 'failed')
    return answerText(locale, 'chat_intervals_failed')
  if (locale === 'en') {
    return [message || `Completed ${tool}.`, ...openStates(locale, result, message)].join('\n\n')
  }
  if (STARTS_A_JOB.test(toolName)) return answerText(locale, 'chat_tool_started', { tool })

  const missing = message && isIncomplete(result, args) ? toolText(locale, message) : ''
  if (missing && result.outcome === 'already_exists') return missing

  const name = changedName(result, args)
  const done = name
    ? answerText(locale, 'chat_tool_done_named', { tool, name })
    : answerText(locale, 'chat_tool_done', { tool })
  return [done, missing, ...openStates(locale, result, message)].filter(Boolean).join('\n\n')
}

/** The reasons of load warnings in one note. */
export function describeLoadWarning(locale: UiLocale, reasons: string[]): string {
  if (reasons.length === 0) return ''
  const translated = reasons.map((reason) => toolText(locale, reason))
  return answerText(locale, 'chat_load_warning', { reasons: translated.join('; ') })
}

export function describeToolWarning(locale: UiLocale, result: any): string {
  const warning = typeof result?.warning === 'string' ? result.warning.trim() : ''
  const own =
    locale !== 'en' && warning && result.zones_not_moved?.length
      ? answerText(locale, 'chat_zones_not_moved')
      : toolText(locale, warning)
  const load = describeLoadWarning(locale, loadWarningReasons(result?.training_load_warning))
  return [own, load].filter(Boolean).join('\n\n')
}
