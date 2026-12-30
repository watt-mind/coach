import { refuseWrite } from './write-refusal'
import { tool } from 'ai'
import { z } from 'zod/v3'
import { userRepository } from '../repositories/userRepository'
import { sportSettingsRepository } from '../repositories/sportSettingsRepository'
import { dispatchTask } from '../task-dispatcher'
import { prisma } from '../../utils/db'
import {
  getStartOfDaysAgoUTC,
  getEndOfDayUTC,
  getUserLocalDate,
  formatDateUTC,
  formatUserDate,
  parseCalendarDate,
  parseDateTimeInTimezone
} from '../../utils/date'
import { LBS_TO_KG } from '../number'
import { formatPromptHeight, formatPromptWeight } from '../ai-prompt-format'
import { profileUpdateService } from '../services/profileUpdateService'
import { findUnmovedZones, movePaceZones, resolveZonesForUpdate } from '../sport-zone-update'
import type { AiSettings } from '../ai-user-settings'
import { bodyMetricResolver } from '../services/bodyMetricResolver'
import type { McpToolRuntimeContext } from '../mcp/types'
import type { ChatToolExecutionContext } from '../chat/turns'

/** Tells the coach which zones did not follow a new threshold. */
function unmovedZonesNote(before: any, after: any) {
  const zones = findUnmovedZones(before, after)
  if (zones.length === 0) return {}
  return {
    zones_not_moved: zones,
    warning: `The ${zones.join(' and ')} zones did NOT follow the new threshold: they are custom, so they still have their old bounds. They can be recalculated in Settings under Sports.`
  }
}

/**
 * The preferred units can change while an approval is open, so the chat model has to name the unit.
 * MCP clients may not send it yet.
 */
const requiresUnits = <T extends z.ZodTypeAny>(
  mcpContext: McpToolRuntimeContext | undefined,
  schema: T
) =>
  (mcpContext
    ? schema
    : schema.superRefine((input, ctx) => {
        for (const field of ['weight', 'height'] as const) {
          const unitField = `${field}_unit`
          if (input[field] === undefined || input[unitField] !== undefined) continue
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [unitField],
            message: `${field} needs ${unitField}: the unit of the number you pass`
          })
        }
      })) as unknown as T

const effectiveDateInput = z
  .string()
  .optional()
  .describe(
    'YYYY-MM-DD. Pass it only when the athlete says the new value applies from a day other than today ("from last Monday"); leave it out otherwise. Values can only be changed as of today, so such a call saves nothing.'
  )

/** There is no history to write a value into, so another day is refused rather than saved as today. */
function refuseOtherDay(effectiveDate: string | undefined, timezone: string) {
  const today = formatDateUTC(getUserLocalDate(timezone))
  const day = effectiveDate?.trim().toLowerCase()
  if (!day || day === 'today' || day.slice(0, 10) === today) return null
  return refuseWrite({
    success: false,
    error: `Profile values and thresholds can only be changed as of today (${today}), not from ${effectiveDate}. Nothing was saved. Ask the athlete whether to apply the new value from today instead.`
  })
}

const chatContext = (options: unknown) =>
  (options as { context?: Partial<ChatToolExecutionContext> } | undefined)?.context

/** An action that waited for approval was for the day it was prepared on, which can be over by now. */
const isApproved = (options: unknown) => !!chatContext(options)?.isApproved

/** The earlier day that a weight on its own is for. Weigh-ins have a history, unlike the other values. */
function earlierWeighInDay(input: Record<string, unknown> | undefined, timezone: string) {
  const { effective_date, weight, weight_unit: _unit, ...others } = input ?? {}
  if (typeof weight !== 'number' || typeof effective_date !== 'string') return null
  if (Object.values(others).some((value) => value !== undefined)) return null
  const day = effective_date.trim().slice(0, 10)
  return parseCalendarDate(day) && day < formatUserDate(new Date(), timezone) ? day : null
}

/** When the athlete had this weight: on the day they named, else when they told it. */
const weighInTime = (day: string | null, preparedAt: Date | undefined, timezone: string) =>
  day && day !== formatUserDate(preparedAt ?? new Date(), timezone)
    ? { weighedAt: parseDateTimeInTimezone(`${day}T12:00`, timezone)!, isDayNamed: true }
    : { weighedAt: preparedAt }

export const profileTools = (
  userId: string,
  timezone: string,
  aiSettings: AiSettings,
  mcpContext?: McpToolRuntimeContext
) => ({
  get_user_profile: tool({
    description:
      'Get user profile details like FTP, Max HR, Weight, Age. `weight` is always in kilograms and `height` always in centimeters; `weightUnits` and `heightUnits` are only the units the athlete prefers to read. Quote `weight_display` and `height_display` to the athlete.',
    inputSchema: z.object({}),
    execute: async () => {
      const user = await prisma.user.findUnique({
        where: { id: userId },
        select: {
          name: true,
          ftp: true,
          maxHr: true,
          weight: true,
          dob: true,
          restingHr: true,
          sex: true,
          city: true,
          state: true,
          country: true,
          timezone: true,
          language: true,
          weightUnits: true,
          height: true,
          heightUnits: true,
          distanceUnits: true,
          temperatureUnits: true,
          aiPersona: true
        }
      })
      if (!user) return { error: 'Profile not found' }
      user.weight = (await bodyMetricResolver.resolveEffectiveWeight(userId)).value
      return {
        name: user.name,
        ftp: user.ftp,
        maxHr: user.maxHr,
        weight: user.weight,
        weight_unit: 'kg',
        weight_display: user.weight ? formatPromptWeight(user.weight, user.weightUnits) : undefined,
        dob: user.dob,
        restingHr: user.restingHr,
        sex: user.sex,
        city: user.city,
        state: user.state,
        country: user.country,
        timezone: user.timezone,
        language: user.language,
        weightUnits: user.weightUnits,
        height: user.height,
        height_unit: 'cm',
        height_display: user.height ? formatPromptHeight(user.height, user.heightUnits) : undefined,
        heightUnits: user.heightUnits,
        distanceUnits: user.distanceUnits,
        temperatureUnits: user.temperatureUnits,
        aiPersona: user.aiPersona
      }
    }
  }),

  generate_athlete_profile: tool({
    description:
      'Start a new athlete profile report: a written assessment and scores (fitness, recovery, consistency) from the training data of the last 30 days. It does not change the FTP, thresholds or zones; use update_user_profile or update_sport_settings for those.',
    inputSchema: z.object({}),
    needsApproval: false,
    execute: async () => {
      const now = new Date()
      const report = await prisma.report.create({
        data: {
          userId,
          type: 'ATHLETE_PROFILE',
          status: 'PENDING',
          dateRangeStart: getStartOfDaysAgoUTC(timezone, 29, now),
          dateRangeEnd: getEndOfDayUTC(timezone, now)
        }
      })

      try {
        await dispatchTask(
          'generate-athlete-profile',
          {
            userId,
            reportId: report.id
          },
          {
            tags: [`user:${userId}`, 'manual-update', `report:${report.id}`],
            concurrencyKey: userId
          }
        )
        return {
          success: true,
          message:
            'A new athlete profile report has been started. It updates the written assessment and the scores, not the FTP or the zones.',
          job_type: 'report',
          job_id: report.id,
          report_id: report.id
        }
      } catch (e: any) {
        // Nothing will ever finish this report.
        await prisma.report.update({ where: { id: report.id }, data: { status: 'FAILED' } })
        return { error: `Failed to trigger profile update: ${e.message}` }
      }
    }
  }),

  update_user_profile: tool({
    description:
      'Update user profile details like weight, height, FTP, resting HR, max HR, and location settings. Use this when the user says "Change my weight to X" or "Update my FTP". Pass a `warning` in the result on to the athlete.',
    inputSchema: requiresUnits(
      mcpContext,
      z.object({
        weight: z
          .number()
          .optional()
          .describe(
            'Weight in `weight_unit`. Without that, it is read in the `weightUnits` of this call or else in the preferred `weightUnits` of the profile.'
          ),
        weight_unit: z
          .enum(['kg', 'lb'])
          .optional()
          .describe(
            'The unit of `weight`: always pass it with `weight`. If the athlete named no unit, it is the preferred one of the profile. It does not change the preferred unit.'
          ),
        height: z
          .number()
          .optional()
          .describe(
            'Height in `height_unit`, feet as total inches (5 ft 11 in = 71). Without that, it is read in inches if the preferred `heightUnits` of the profile are ft/in, else in centimeters.'
          ),
        height_unit: z
          .enum(['cm', 'in'])
          .optional()
          .describe('The unit of `height`: always pass it with `height`'),
        ftp: z.number().optional().describe('Functional Threshold Power in Watts'),
        maxHr: z.number().optional().describe('Maximum Heart Rate in bpm'),
        restingHr: z.number().optional().describe('Resting Heart Rate in bpm'),
        lthr: z.number().optional().describe('Lactate Threshold Heart Rate in bpm'),
        city: z.string().optional(),
        state: z.string().optional(),
        country: z.string().optional(),
        language: z.string().optional(),
        sex: z
          .enum(['Male', 'Female', 'Other', 'M', 'F'])
          .optional()
          .describe('Sex assigned at birth / profile sex value'),
        gender: z
          .enum(['Male', 'Female', 'Other', 'M', 'F'])
          .optional()
          .describe('Alias for sex to support natural user wording'),
        aiPersona: z
          .string()
          .optional()
          .describe('Desired personality of the AI (e.g. Supportive, Aggressive, Professional)'),
        distanceUnits: z.enum(['Kilometers', 'Miles']).optional(),
        weightUnits: z.enum(['Kilograms', 'Pounds']).optional(),
        temperatureUnits: z.enum(['Celsius', 'Fahrenheit']).optional(),
        effective_date: z
          .string()
          .optional()
          .describe(
            'YYYY-MM-DD. Pass it only when the athlete says the new value is from a day other than today; leave it out otherwise. A weight on its own is saved on that earlier day ("I weighed 70 kg yesterday"). All other values can only be changed as of today, so such a call saves nothing.'
          )
      })
    ),
    needsApproval: async (input) =>
      (!!earlierWeighInDay(input, timezone) || !refuseOtherDay(input?.effective_date, timezone)) &&
      aiSettings.aiRequireToolApproval,
    execute: async (data, options) => {
      const weighInDay = earlierWeighInDay(data, timezone)
      const refusal =
        weighInDay || isApproved(options) ? null : refuseOtherDay(data.effective_date, timezone)
      if (refusal) return refusal

      try {
        const { gender, sex, weight_unit, height_unit, effective_date, ...rest } = data
        const normalizedSex = sex ?? gender
        const payload: any = normalizedSex ? { ...rest, sex: normalizedSex } : { ...rest }
        if (Object.values(payload).every((value) => value === undefined)) {
          return refuseWrite({ error: 'No profile field given. Nothing was saved.' })
        }

        for (const key of ['ftp', 'maxHr', 'restingHr', 'lthr'] as const) {
          if (typeof payload[key] === 'number' && Number.isFinite(payload[key])) {
            payload[key] = Math.round(payload[key])
          }
        }

        // Metric Conversion Handling
        if (payload.weight !== undefined || payload.height !== undefined) {
          const user = await userRepository.getById(userId)

          // Convert Weight to KG if provided in Pounds
          if (payload.weight !== undefined) {
            const preferred = payload.weightUnits || user?.weightUnits
            if (weight_unit ? weight_unit === 'lb' : preferred === 'Pounds') {
              payload.weight = payload.weight * LBS_TO_KG
            }
          }

          // Convert Height to CM if provided in Feet
          if (payload.height !== undefined) {
            if (height_unit ? height_unit === 'in' : user?.heightUnits === 'ft/in') {
              payload.height = payload.height * 2.54
            }
          }
        }

        const changesThreshold = [payload.ftp, payload.lthr, payload.maxHr].some((v) => v != null)
        const before = changesThreshold ? await sportSettingsRepository.getDefault(userId) : null
        // Other MCP clients can send a whole profile back, with the weight they read in it.
        const isWholeProfile =
          mcpContext && Object.keys(payload).some((key) => !['weight', 'weightUnits'].includes(key))
        const earlierWeighIn = await profileUpdateService.updateProfile(userId, payload, {
          isWeighIn: payload.weight !== undefined && !isWholeProfile,
          ...weighInTime(weighInDay, chatContext(options)?.preparedAt, timezone)
        })
        const after = before
          ? await sportSettingsRepository.getDefault(userId).catch(() => null)
          : null
        return {
          success: true,
          message: !earlierWeighIn
            ? 'Profile updated successfully.'
            : `Weight saved on ${earlierWeighIn.day}.${earlierWeighIn.isCurrentWeight ? '' : ' A newer weight exists, so the current weight stays as it is.'}`,
          updated_fields: Object.keys(payload),
          ...(earlierWeighIn && {
            weight_date: earlierWeighIn.day,
            is_current_weight: earlierWeighIn.isCurrentWeight
          }),
          ...(before && !after
            ? { warning: 'Profile saved. The updated training zones could not be verified.' }
            : unmovedZonesNote(before, after))
        }
      } catch (e: any) {
        return { error: `Failed to update profile: ${e.message}` }
      }
    }
  }),

  get_sport_settings: tool({
    description:
      'Get sport-specific profiles (e.g. Cycling vs Running FTP/Zones). Use this when the user asks about their sport settings or zones. `ftp` is in watts, `max_hr` and `lthr` in bpm, `threshold_pace` in meters per second.',
    inputSchema: z.object({}),
    execute: async () => {
      const settings = await sportSettingsRepository.getByUserId(userId)
      return {
        count: settings.length,
        profiles: (settings as any[]).map((s) => ({
          id: s.id,
          name: s.name,
          is_default: s.isDefault,
          sports: s.types,
          ftp: s.ftp,
          max_hr: s.maxHr,
          lthr: s.lthr,
          threshold_pace: s.thresholdPace,
          power_zones_watts: s.powerZones,
          hr_zones_bpm: s.hrZones,
          pace_zones_mps: s.paceZones,
          source: s.source
        }))
      }
    }
  }),

  update_sport_settings: tool({
    description:
      'Update or create a sport-specific profile. Use this to change FTP, heart rate thresholds, or threshold pace for a specific sport like Cycling or Running. Calculated zones follow the thresholds; `zones_not_moved` in the result names the zones that did not: tell the athlete about them.',
    inputSchema: z.object({
      id: z.string().optional().describe('Profile ID if updating existing, omit for new'),
      name: z.string().optional().describe('Name of the profile (e.g. Cycling, Running)'),
      types: z.array(z.string()).optional().describe('Activity types using this profile'),
      ftp: z.number().optional(),
      maxHr: z.number().optional(),
      lthr: z.number().optional(),
      thresholdPace: z.number().optional().describe('Pace in m/s'),
      restingHr: z.number().optional(),
      effective_date: effectiveDateInput
    }),
    needsApproval: async (input) =>
      !refuseOtherDay(input?.effective_date, timezone) && aiSettings.aiRequireToolApproval,
    execute: async ({ effective_date, ...data }, options) => {
      const refusal = isApproved(options) ? null : refuseOtherDay(effective_date, timezone)
      if (refusal) return refusal
      if (Object.entries(data).every(([key, value]) => key === 'id' || value === undefined)) {
        return refuseWrite({ error: 'No sport profile field given. Nothing was saved.' })
      }

      try {
        const existing = data.id
          ? (await sportSettingsRepository.getByUserId(userId)).find((s: any) => s.id === data.id)
          : undefined
        if (data.id && !existing) {
          return refuseWrite({
            error: 'No sport profile has this ID. Get the IDs with get_sport_settings.'
          })
        }

        const newPace =
          data.thresholdPace &&
          Math.abs(data.thresholdPace - (existing?.thresholdPace ?? 0)) > 0.001
            ? data.thresholdPace
            : null
        const paceZones = newPace ? movePaceZones(existing ?? {}, newPace) : undefined

        const roundedData = { ...data }
        for (const key of ['ftp', 'maxHr', 'lthr', 'restingHr'] as const) {
          if (typeof roundedData[key] === 'number' && Number.isFinite(roundedData[key])) {
            roundedData[key] = Math.round(roundedData[key])
          }
        }

        const payload = {
          ...roundedData,
          // The Settings form sends zones; here they have to follow the thresholds.
          ...(existing ? {} : resolveZonesForUpdate({}, roundedData)),
          ...(paceZones ? { paceZones } : {}),
          source: data.id ? undefined : 'manual' // Mark as manual if new
        }

        const [updated] = await profileUpdateService.updateSportSettings(userId, [payload])

        if (!updated) {
          return { error: 'Failed to update sport settings: no result returned' }
        }

        return {
          success: true,
          message: `Sport profile "${updated.name}" updated successfully.`,
          profile: {
            id: updated.id,
            name: updated.name,
            ftp: updated.ftp,
            max_hr: updated.maxHr
          },
          ...unmovedZonesNote(existing, updated)
        }
      } catch (e: any) {
        return { error: `Failed to update sport settings: ${e.message}` }
      }
    }
  })
})
