import { useTranslate } from '@tolgee/vue'
import { zoneLabel } from '~~/shared/zone-label'

/** Translates the names of calculated zones. A name that the athlete typed stays as it is. */
export function useZoneLabel() {
  const { t } = useTranslate('workout')

  return (name: string | null | undefined) => zoneLabel(name, (key) => t.value(key))
}
