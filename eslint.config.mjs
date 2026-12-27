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
  {
    // The public pages under server/api/public predate the rule and read the plain session.
    files: ['server/api/**/*.ts', 'server/routes/**/*.ts'],
    ignores: ['server/api/public/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '#auth',
              importNames: ['getServerSession'],
              message:
                'Import getServerSession from server/utils/session. It handles impersonation and blocks deactivated users.'
            }
          ]
        }
      ]
    }
  },
  {
    files: ['server/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'MemberExpression[object.type="MemberExpression"][object.object.name="event"][object.property.name="context"][property.name="params"]',
          message: "Use getRouterParam(event, 'param') from h3 instead of event.context.params."
        }
      ]
    }
  },
  eslintConfigPrettier,
  // Nuxt's preset ignores every folder called `public`. Only the one with static files should be.
  { ignores: ['!**/public', 'public/**'] }
)
