import { Command } from 'commander'
import chalk from 'chalk'
import 'dotenv/config'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import { CHAT_REVIEW_NOTICE_LINK } from '../../server/utils/chat/review-notice-link'
import { personalTerms, redactPersonalData } from '../../server/utils/chat/review-redaction'

export const OPT_OUT_ACTION = 'CHAT_REVIEW_OPT_OUT'
const MAX_TEXT = 1500

export const SIGNALS: Record<string, RegExp> = {
  safety:
    /chest pain|faint|dizz|passed out|heart attack|palpitation|suicid|insulin|allerg|pregnan|fever|stress fracture|eating disorder|brustschmerz|ohnm|schwindel|fieber|schwanger|mellkas|ájul|szédül|láz(?:as|am)|terhes|dolor en el pecho|mareo|fiebre|embaraz|douleur.{0,12}poitrine|vertige|fièvre|enceinte|dolore al petto|svenut|febbre|incinta|pijn op de borst|duizelig|koorts|zwanger|боль в груди|обморок|температур|беременн|胸の痛み|めまい|発熱|妊娠|胸痛|头晕|发烧|怀孕/iu,
  complaint:
    /(?:that'?s|that is|this is) (?:wrong|not right|not correct|incorrect)|you(?:'re| are) wrong|not what i asked|doesn'?t work|didn'?t work|you (?:forgot|ignored)|i (?:already )?told you|makes no sense|useless|stimmt nicht|falsch|funktioniert nicht|nem jó|rossz|nem működik|hibás|está mal|incorrecto|no funciona|c'est faux|ne marche pas|sbagliat|non funziona|klopt niet|fout|werkt niet|неправильно|не работает|違います|間違|不对|错了/iu
}

export type ReviewTurn = {
  turnId: string
  roomId: string
  userId: string
  status: string
  isRetry: boolean
  failedTools: number
  createdAt: Date
  question: string
  answer: string
  /** The message after the answer, which often says what was wrong with it. */
  reply: string | null
  person: Array<string | null>
}

export function reviewReasons(turn: ReviewTurn) {
  const reasons: string[] = []
  if (turn.status !== 'COMPLETED') reasons.push('failed')
  if (turn.isRetry) reasons.push('retry')
  if (turn.failedTools > 0) reasons.push('tool')
  if (SIGNALS.safety!.test(turn.question)) reasons.push('safety')
  if (turn.reply && SIGNALS.complaint!.test(turn.reply)) reasons.push('complaint')
  if (turn.reply && turn.reply.trim().toLowerCase() === turn.question.trim().toLowerCase()) {
    reasons.push('repeated')
  }
  return reasons
}

/** Turns with signs of trouble first, then every n-th other one, without anything that names a person. */
export function buildReview(turns: ReviewTurn[], limit: number, sample: number) {
  const rated = turns.map((turn) => ({ turn, reasons: reviewReasons(turn) }))
  const flagged = rated
    .filter(({ reasons }) => reasons.length)
    .sort((a, b) => b.reasons.length - a.reasons.length)
    .slice(0, limit)
  const others = rated.filter(({ reasons }) => !reasons.length)
  const step = Math.max(1, Math.floor(others.length / Math.max(sample, 1)))
  const sampled = sample ? others.filter((_, index) => index % step === 0).slice(0, sample) : []

  const athletes = new Map<string, string>()
  const chats = [...flagged, ...sampled].map(({ turn, reasons }) => {
    if (!athletes.has(turn.userId)) athletes.set(turn.userId, `athlete ${athletes.size + 1}`)
    const terms = personalTerms(turn.person)
    const text = (value: string) => redactPersonalData(value, terms).slice(0, MAX_TEXT)
    return {
      // Finds the turn again in the database. It opens nothing without access to it.
      turn: turn.turnId.slice(0, 8),
      athlete: athletes.get(turn.userId),
      day: turn.createdAt.toISOString().slice(0, 10),
      reasons: reasons.length ? reasons : ['sample'],
      status: turn.status,
      question: text(turn.question),
      answer: text(turn.answer),
      reply: turn.reply === null ? null : text(turn.reply)
    }
  })
  return { turns: turns.length, flagged: rated.length - others.length, chats }
}

/** A coach or admin can write as the athlete. They haven't read the notice for themselves. */
const writtenByAthlete = (turn: string) =>
  `coalesce(${turn}.metadata #>> '{request,coachingContext,actorUserId}', ${turn}."userId") = ${turn}."userId"`

/** A retry copies an old message and keeps its first time. A later edit doesn't say who made it. */
const writtenAt = (message: string) =>
  `least(${message}."createdAt", (${message}.metadata->>'sentAt')::timestamptz AT TIME ZONE 'UTC')`
const isUnedited = (message: string, turn: string) =>
  `coalesce((${message}.metadata->>'editedAt')::timestamptz AT TIME ZONE 'UTC' <= ${turn}."createdAt", true)`

/**
 * Only athletes who have read the notice, and only what they wrote themselves afterwards. Left out
 * are coaches, whose chats can be about their athletes, rooms with more than one person, and
 * version 1 of the app's AI permission, which didn't cover the review.
 */
export const REVIEW_QUERY = `
  SELECT t.id AS "turnId", t."roomId", t."userId", t.status, t."retryOfTurnId" IS NOT NULL AS "isRetry",
    t."createdAt", q.content AS question, coalesce(a.content, '') AS answer,
    (SELECT count(*)::int FROM "ChatTurnToolExecution" x WHERE x."turnId" = t.id AND x.status = 'FAILED') AS "failedTools",
    (SELECT m.content FROM "ChatMessage" m JOIN "ChatTurn" rt ON rt."userMessageId" = m.id
      WHERE m."roomId" = t."roomId" AND m."senderId" = t."userId" AND ${writtenByAthlete('rt')}
      AND ${isUnedited('m', 'rt')} AND ${writtenAt('m')} > notice."updatedAt"
      AND m."createdAt" > coalesce(a."createdAt", q."createdAt") ORDER BY m."createdAt" LIMIT 1) AS reply,
    ARRAY[u.name, u.email, u.nickname, u."publicDisplayName", u."publicCoachingBrand", u."publicAuthorSlug",
      u."athleteProfileSlug", u."coachProfileSlug", u.city, u."publicLocation"]
      || ARRAY(SELECT c.name FROM "CoachingRelationship" r JOIN "User" c ON c.id = r."coachId" WHERE r."athleteId" = u.id)
      AS person
  FROM "ChatTurn" t
  JOIN "User" u ON u.id = t."userId"
  JOIN "ChatRoom" room ON room.id = t."roomId" AND room."deletedAt" IS NULL
  JOIN "ChatMessage" q ON q.id = t."userMessageId" AND q."senderId" = t."userId"
  JOIN "UserNotification" notice ON notice."userId" = u.id AND notice.link = $2 AND notice.read
    AND notice."updatedAt" < ${writtenAt('q')}
  LEFT JOIN "ChatMessage" a ON a.id = t."assistantMessageId"
  WHERE t."createdAt" > now() - $1 * interval '1 hour'
    AND t.status IN ('COMPLETED', 'FAILED', 'INTERRUPTED')
    AND ${writtenByAthlete('t')} AND ${isUnedited('q', 't')}
    AND u."aiConsentGranted" IS DISTINCT FROM false
    AND u."aiConsentVersion" IS DISTINCT FROM '1'
    AND NOT EXISTS (SELECT 1 FROM "CoachingRelationship" k WHERE k."coachId" = u.id)
    AND NOT EXISTS (SELECT 1 FROM "AuditLog" o WHERE o."userId" = u.id AND o.action = $3)
    AND NOT EXISTS (SELECT 1 FROM "ChatParticipant" p WHERE p."roomId" = t."roomId"
      AND p."userId" <> t."userId" AND EXISTS (SELECT 1 FROM "User" other WHERE other.id = p."userId"))
  ORDER BY t."createdAt"`

const chatReviewCommand = new Command('chat-review')
  .description('Chats with signs of trouble, without names, for the nightly quality review')
  .option('--prod', 'Use the production database')
  .option('--hours <hours>', 'How far back to look', '24')
  .option('--limit <count>', 'Most chats with signs of trouble to show', '25')
  .option('--sample <count>', 'Other chats to add', '5')
  .option('--opt-out <userId>', 'Leave out the chats of this athlete from now on')
  .action(async (options) => {
    const connectionString = options.prod ? process.env.DATABASE_URL_PROD : process.env.DATABASE_URL
    if (!connectionString) {
      console.error(chalk.red('The database connection is not set.'))
      process.exitCode = 1
      return
    }
    const client = new pg.Client({ connectionString })
    try {
      await client.connect()
      if (options.optOut !== undefined) {
        if (!options.optOut) throw new Error('--opt-out needs a user id')
        const { rowCount } = await client.query(
          `INSERT INTO "AuditLog" (id, "userId", action) SELECT $1, id, $2 FROM "User" WHERE id = $3`,
          [randomUUID(), OPT_OUT_ACTION, options.optOut]
        )
        console.log(rowCount ? 'The chats of this athlete are left out.' : 'No such athlete.')
        return
      }
      const [hours, limit, sample] = [options.hours, options.limit, options.sample].map(Number)
      if (![hours, limit, sample].every((value) => Number.isInteger(value) && value! >= 0)) {
        throw new Error('--hours, --limit and --sample take whole numbers')
      }
      await client.query(
        `SET default_transaction_read_only = on; SET statement_timeout = '60s'; SET lock_timeout = '3s'`
      )
      const { rows } = await client.query<ReviewTurn>(REVIEW_QUERY, [
        hours,
        CHAT_REVIEW_NOTICE_LINK,
        OPT_OUT_ACTION
      ])
      console.log(JSON.stringify(buildReview(rows, limit!, sample!), null, 2))
    } catch (error: any) {
      console.error(chalk.red(error.message))
      process.exitCode = 1
    } finally {
      await client.end().catch(() => undefined)
    }
  })

export default chatReviewCommand
