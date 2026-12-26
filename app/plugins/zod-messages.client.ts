import { z } from 'zod'
import { zodMessage } from '~/utils/zod-messages'

/** One place for the words of form checks, read in the language of the moment they are shown. */
export default defineNuxtPlugin(() => {
  const { t } = useAppTranslate('common')
  z.config({ customError: (issue) => zodMessage(issue, t) })
})
