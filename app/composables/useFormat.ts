import { dateForFormat } from '../../shared/clock-time'
import { format, toZonedTime, fromZonedTime } from 'date-fns-tz'
import { formatDistanceToNow, type Locale } from 'date-fns'
import { currentDateLocale, localizedPattern } from '~/utils/date-locale'
import { LBS_TO_KG } from '~/utils/metrics'
import { formatActivityType } from '~/utils/enum-label'
import { ageOn } from '../../shared/age'

/**
 * Format a date in UTC without timezone shifting.
 * Useful for @db.Date columns which are stored as UTC midnight.
 */
export const formatDateUTC = (
  date: string | Date,
  formatStr: string = 'MMM d, yyyy',
  options?: { locale?: Locale }
) => {
  if (!date) return ''
  try {
    // Explicitly convert to UTC zone first to ensure format respects it
    // regardless of environment fallback behavior
    const utcDate = toZonedTime(new Date(date), 'UTC')
    const locale = options?.locale ?? currentDateLocale()
    return format(utcDate, localizedPattern(formatStr, locale), {
      ...options,
      locale,
      timeZone: 'UTC'
    })
  } catch (e) {
    return ''
  }
}

/**
 * Format a date with a specific timezone (manual override)
 */
export const formatUserDate = (
  date: string | Date,
  tz: string,
  formatStr: string = 'yyyy-MM-dd'
) => {
  if (!date) return ''
  try {
    const locale = currentDateLocale()
    const local = dateForFormat(new Date(date), tz, formatStr)
    return format(local, localizedPattern(formatStr, locale), { locale })
  } catch (e) {
    return ''
  }
}

/**
 * Format a day kept in a plain timestamp column, such as a goal's target or event date.
 * Some clients store UTC midnight and others the user's local midnight or end of day.
 */
export const formatStoredDay = (
  date: string | Date,
  tz: string,
  formatStr: string = 'MMM d, yyyy'
) => {
  if (!date) return ''
  const isUtcMidnight = new Date(date).getTime() % (24 * 60 * 60 * 1000) === 0
  return formatUserDate(date, isUtcMidnight ? 'UTC' : tz, formatStr)
}

export const calculateAge = (dob: Date | string | null | undefined): number => {
  const now = new Date()
  const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
  return ageOn(dob, today) ?? 0
}

export const formatDuration = (seconds: number) => {
  if (!seconds) return '-'
  const totalMinutes = Math.round(seconds / 60)
  const hours = Math.floor(totalMinutes / 60)
  const mins = totalMinutes % 60

  if (hours > 0) {
    return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
  }
  return `${mins}m`
}

export { formatActivityType }

export const TIMEZONE_COOKIE_NAME = 'cw_tz'

export const useFormat = (zone?: Ref<string>) => {
  const { data } = useAuth()
  const userStore = useUserStore()
  const tzCookie = useCookie<string | null>(TIMEZONE_COOKIE_NAME, {
    maxAge: 60 * 60 * 24 * 365,
    sameSite: 'lax'
  })

  // Reactive timezone shared between SSR and client: user profile timezone, then detected cookie,
  // falling back to UTC until the client plugin writes the browser timezone after hydration.
  const knownZone = () => zone?.value || (data.value?.user as any)?.timezone || tzCookie.value
  const timezone = computed(() => knownZone() || 'UTC')

  // "Today" is mostly read once, in setup, so it can't wait for the cookie like the formatted dates do.
  const currentZone = () => {
    const known = knownZone()
    const browser = !known && import.meta.client && Intl.DateTimeFormat().resolvedOptions().timeZone
    return known || browser || 'UTC'
  }

  const formatDate = (
    date: string | Date,
    formatStr: string | any = 'MMM d, yyyy',
    options?: { locale?: Locale }
  ) => {
    if (!date) return ''
    try {
      // If formatStr is an object (legacy Intl options), ignore it or map it.
      if (typeof formatStr === 'object') {
        return new Date(date).toLocaleDateString(currentDateLocale().code, {
          ...(formatStr as any),
          timeZone: timezone.value
        })
      }

      const locale = options?.locale ?? currentDateLocale()
      const local = dateForFormat(new Date(date), timezone.value, formatStr)
      return format(local, localizedPattern(formatStr, locale), { ...options, locale })
    } catch (e) {
      return ''
    }
  }

  const formatShortDate = (date: string | Date) => {
    return formatDate(date, 'MMM d')
  }

  const formatDateTime = (date: string | Date, formatStr: string = 'MMM d, yyyy h:mm a') => {
    return formatDate(date, formatStr)
  }

  const formatTime = (value: string | Date, formatStr: string = 'h:mm a') => {
    if (!value) return ''
    try {
      if (typeof value === 'string') {
        const trimmed = value.trim()
        if (/^\d{1,2}:\d{2}(:\d{2})?$/.test(trimmed)) {
          const normalized = trimmed.length === 5 ? `${trimmed}:00` : trimmed
          const locale = currentDateLocale()
          return format(new Date(`2000-01-01T${normalized}`), localizedPattern(formatStr, locale), {
            locale
          })
        }
      }

      return formatDate(value, formatStr)
    } catch (e) {
      return ''
    }
  }

  const formatRelativeTime = (date: string | Date) => {
    if (!date) return ''
    try {
      return formatDistanceToNow(new Date(date), { addSuffix: true, locale: currentDateLocale() })
    } catch (e) {
      return ''
    }
  }

  /**
   * Get the user's current local date as a Date object set to UTC midnight.
   * Useful for comparing with DB dates stored at UTC midnight.
   */
  const getUserLocalDate = (): Date => {
    try {
      const dateStr = format(toZonedTime(new Date(), currentZone()), 'yyyy-MM-dd')
      return new Date(`${dateStr}T00:00:00Z`)
    } catch (e) {
      const now = new Date()
      return new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()))
    }
  }

  /**
   * Get the user's current local time as a string (HH:mm)
   */
  const getUserLocalTime = (): string => {
    try {
      return format(dateForFormat(new Date(), currentZone(), 'HH:mm'), 'HH:mm')
    } catch (e) {
      const now = new Date()
      return `${now.getHours().toString().padStart(2, '0')}:${now.getMinutes().toString().padStart(2, '0')}`
    }
  }

  /**
   * Construct a Date object from a local date string (YYYY-MM-DD) and time string (HH:mm:ss)
   * interpreted in the user's timezone. Returns a standard Date object (which renders as UTC in ISO string).
   */
  const getUserDateFromLocal = (dateStr: string, timeStr: string = '00:00:00'): Date => {
    try {
      return fromZonedTime(`${dateStr}T${timeStr}`, timezone.value)
    } catch (e) {
      // Fallback to simple UTC construction if invalid
      return new Date(`${dateStr}T${timeStr}Z`)
    }
  }

  /**
   * Format weight based on user preference.
   * Assumes input weight is always in Kilograms.
   */
  const formatWeight = (
    weightKg: number | null | undefined,
    includeUnit: boolean = true,
    overrideUnits?: string
  ) => {
    if (weightKg === null || weightKg === undefined) return '-'

    const unit = overrideUnits || userStore.profile?.weightUnits || 'Kilograms'
    let value = weightKg

    if (unit === 'Pounds') {
      value = weightKg / LBS_TO_KG
    }

    const formatted = formatNumber(value, 1)
    return includeUnit ? `${formatted} ${unit === 'Pounds' ? 'lbs' : 'kg'}` : formatted
  }

  return {
    formatDate,
    formatDateUTC,
    formatShortDate,
    formatDateTime,
    formatTime,
    formatRelativeTime,
    formatUserDate,
    getUserLocalDate,
    getUserLocalTime,
    getUserDateFromLocal,
    calculateAge,
    formatDuration,
    formatWeight,
    timezone
  }
}
