import { FormatIcu } from '@tolgee/format-icu'
import { Tolgee } from '@tolgee/web'
import { computed } from 'vue'
import serverErrors from '../../../app/i18n/en/server-errors.json'
import chat from '../../../app/i18n/en/chat.json'
import common from '../../../app/i18n/en/common.json'
import nutrition from '../../../app/i18n/en/nutrition.json'
import share from '../../../app/i18n/en/share.json'

/** `useTranslate` backed by the English texts, for components mounted without the plugin. */
const tolgee = Tolgee()
  .use(FormatIcu())
  .init({
    language: 'en',
    staticData: {
      'en:server-errors': serverErrors,
      'en:chat': chat,
      'en:common': common,
      'en:nutrition': nutrition,
      'en:share': share
    }
  })
// Not started: run() looks for the Tolgee browser extension on a timer that outlives the test.

export const useTolgee = () => computed(() => tolgee)

export const useTranslate = (ns: string) => {
  const translate = (key: string, params?: Record<string, any>) =>
    String(tolgee.t({ key, ns, params }))
  return { t: Object.assign(translate, { value: translate }), isLoading: computed(() => false) }
}
