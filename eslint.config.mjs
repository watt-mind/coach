// @ts-check
import withNuxt from './.nuxt/eslint.config.mjs'
import eslintConfigPrettier from 'eslint-config-prettier'

export default withNuxt({
  rules: {
    '@typescript-eslint/no-explicit-any': 'off',
    '@typescript-eslint/no-unused-vars': 'off',
    'vue/multi-word-component-names': 'off',
    'vue/no-multiple-template-root': 'off'
  }
}).append(
  {
    // Optional email props are declared in TypeScript and must stay undefined when omitted
    files: ['app/emails/**/*.vue'],
    rules: { 'vue/require-default-prop': 'off' }
  },
  eslintConfigPrettier
)
