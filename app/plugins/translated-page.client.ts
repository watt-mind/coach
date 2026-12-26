import { keepTranslatedPagesWorking } from '~/utils/translated-page'

export default defineNuxtPlugin({
  name: 'translated-page',
  enforce: 'pre',
  setup() {
    keepTranslatedPagesWorking()
  }
})
