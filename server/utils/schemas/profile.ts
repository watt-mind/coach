import { validProfileHeight, validProfileWeight } from '../../../shared/profile-measurements'
import { z } from 'zod/v3'

function emptyStringToNull(value: unknown) {
  return value === '' ? null : value
}

function emptyStringToUndefined(value: unknown) {
  return value === '' ? undefined : value
}

function finiteNumberOrNull(value: unknown) {
  if (typeof value === 'number' && !Number.isFinite(value)) return null
  return value
}

function isSupportedTimezone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}

const profileFields = z.object({
  // Basic Settings
  name: z.preprocess(emptyStringToNull, z.string().min(2).nullable().optional()),
  nickname: z.string().max(50).nullable().optional(),
  language: z.string().optional(),
  uiLanguage: z.string().optional(),
  weight: z.preprocess(finiteNumberOrNull, z.number().nullable().optional()),
  weightUnits: z.enum(['Kilograms', 'Pounds']).optional(),
  weightSourceMode: z.enum(['AUTO', 'PROFILE_LOCK']).optional(),
  height: z.preprocess(
    finiteNumberOrNull,
    z.number().refine(validProfileHeight).nullable().optional()
  ),
  heightUnits: z.enum(['cm', 'ft/in']).optional(),
  distanceUnits: z.enum(['Kilometers', 'Miles']).optional(),
  temperatureUnits: z.enum(['Celsius', 'Fahrenheit']).optional(),
  defaultWorkoutStartTime: z.preprocess(
    emptyStringToNull,
    z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use HH:mm')
      .nullable()
      .optional()
  ),
  restingHr: z.number().nullable().optional(),
  maxHr: z.number().nullable().optional(),
  lthr: z.number().nullable().optional(),
  ftp: z.number().nullable().optional(),
  visibility: z.enum(['Private', 'Public', 'Followers Only']).optional(),
  teamVisibility: z.enum(['COACHES_ONLY', 'TEAMMATES']).optional(),
  sex: z.enum(['Male', 'Female', 'Other', 'M', 'F']).nullable().optional(),
  dob: z.string().nullable().optional(), // YYYY-MM-DD
  city: z.string().nullable().optional(),
  state: z.string().nullable().optional(),
  country: z.string().nullable().optional(),
  timezone: z.preprocess(
    emptyStringToNull,
    z.string().refine(isSupportedTimezone, 'Unsupported timezone').nullable().optional()
  ),
  publicAuthorSlug: z.string().max(80).nullable().optional(),
  publicDisplayName: z.string().max(120).nullable().optional(),
  publicBio: z.string().max(4000).nullable().optional(),
  publicLocation: z.string().max(160).nullable().optional(),
  publicWebsiteUrl: z.preprocess(emptyStringToNull, z.string().url().nullable().optional()),
  publicCoachingBrand: z.string().max(160).nullable().optional(),
  publicSocialLinks: z
    .array(
      z.object({
        label: z.string().max(60),
        url: z.preprocess(emptyStringToUndefined, z.string().url())
      })
    )
    .max(6)
    .nullable()
    .optional(),

  // AI Context
  aiContext: z.string().nullable().optional(),

  // Deprecated: Custom Zones (handled via Sport Settings now)
  hrZones: z.any().nullable().optional(),
  powerZones: z.any().nullable().optional(),

  // Sport profiles to remove. Omitting a profile from sportSettings keeps it.
  deletedSportSettingIds: z.array(z.string()).optional(),

  // Sport Specific Settings
  sportSettings: z
    .array(
      z.object({
        id: z.string().optional(),
        name: z.string().nullable().optional(),
        // Required for a new profile; a stored one keeps what is left out
        types: z.array(z.string()).optional(),
        isDefault: z.boolean().optional(),

        // Power
        ftp: z.number().nullable().optional(),
        indoorFtp: z.number().nullable().optional(),
        wPrime: z.number().nullable().optional(),
        powerZones: z.any().optional(),
        eFtp: z.number().nullable().optional(),
        eWPrime: z.number().nullable().optional(),
        pMax: z.number().nullable().optional(),
        ePMax: z.number().nullable().optional(),
        powerSpikeThreshold: z.number().nullable().optional(),
        eftpMinDuration: z.number().nullable().optional(),

        // HR
        lthr: z.number().nullable().optional(),
        maxHr: z.number().nullable().optional(),
        hrZones: z.any().optional(),
        restingHr: z.number().nullable().optional(),
        hrLoadType: z.string().nullable().optional(),

        // Pace
        thresholdPace: z.number().nullable().optional(),
        paceZones: z.any().optional(),

        // Display choices of the sport form; other stored keys are kept
        zoneConfiguration: z
          .object({
            paceDisplayUnit: z.enum(['PER_KM', 'PER_MILE', 'PER_500M', 'PER_250M']).optional()
          })
          .passthrough()
          .nullable()
          .optional(),

        // General
        warmupTime: z.number().nullable().optional(),
        cooldownTime: z.number().nullable().optional(),
        loadPreference: z.string().nullable().optional(),
        targetPolicy: z
          .object({
            primaryMetric: z.enum(['heartRate', 'power', 'pace', 'rpe']).optional(),
            fallbackOrder: z
              .array(z.enum(['heartRate', 'power', 'pace', 'rpe']))
              .min(1)
              .max(4)
              .optional(),
            strictPrimary: z.boolean().optional(),
            allowMixedTargetsPerStep: z.boolean().optional(),
            defaultTargetStyle: z.enum(['value', 'range']).optional(),
            preferRangesForSteady: z.boolean().optional()
          })
          .nullable()
          .optional(),
        targetFormatPolicy: z
          .object({
            heartRate: z
              .object({
                mode: z.enum(['percentLthr', 'percentMaxHr', 'zone', 'bpm']).optional(),
                preferRange: z.boolean().optional()
              })
              .optional(),
            power: z
              .object({
                mode: z.enum(['percentFtp', 'zone', 'watts']).optional(),
                preferRange: z.boolean().optional()
              })
              .optional(),
            pace: z
              .object({
                mode: z.enum(['percentPace', 'zone', 'absolutePace']).optional(),
                preferRange: z.boolean().optional()
              })
              .optional(),
            cadence: z
              .object({
                mode: z.enum(['none', 'rpm', 'rpmRange']).optional()
              })
              .optional()
          })
          .nullable()
          .optional(),

        // Metadata
        source: z.string().optional(),
        externalId: z.string().nullish()
      })
    )
    .refine((settings) => settings.every((setting) => setting.id || setting.types), {
      message: 'A new sport profile needs its types'
    })
    .optional()
})

export const profileUpdateSchema = profileFields.refine(
  ({ weight, weightUnits }) =>
    weight == null || validProfileWeight(weight, weightUnits === 'Pounds'),
  { path: ['weight'] }
)
