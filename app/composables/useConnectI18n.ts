import { useTranslate } from '@tolgee/vue'
import { resolveTranslation } from './resolveTranslation'

export function useConnectI18n(provider: string) {
  const { t } = useTranslate('integrations')

  const tr = (key: string, fallback: string, params?: Record<string, string>) =>
    resolveTranslation(t.value, 'useConnectI18n', key, fallback, params)

  const p = (suffix: string, fallback: string, params?: Record<string, string>) =>
    tr(`connect_${provider}_${suffix}`, fallback, params)

  return {
    tr,
    p,
    back: () => tr('connect_back', 'Back'),
    cancel: () => tr('connect_cancel', 'Cancel'),
    failedTitle: () => tr('connect_failed_title', 'Connection Failed'),
    oauthTitle: () => tr('connect_oauth_title', 'OAuth Authorization'),
    secureOAuthTitle: () => tr('connect_secure_oauth_title', 'Secure OAuth Connection')
  }
}
