import tokens from './tokens.json'

type Values = Record<string, string>

const lines = (prefix: string, values: Values) =>
  Object.entries(values).map(([name, value]) => `  --${prefix}${name}: ${value};`)

/** The names Nuxt UI gives to our roles: `card` is its plain background, `default` its bare name. */
const NUXT_SURFACE: Values = {
  canvas: 'canvas',
  card: 'bg',
  muted: 'bg-muted',
  elevated: 'bg-elevated',
  accented: 'bg-accented'
}

const surfaces = (values: Values) =>
  Object.entries(values).map(([name, value]) => `  --ui-${NUXT_SURFACE[name]}: ${value};`)

const roles = (role: 'border' | 'text', values: Values) =>
  Object.entries(values).map(
    ([name, value]) => `  --ui-${role}${name === 'default' ? '' : `-${name}`}: ${value};`
  )

const glyphs = (values: Values) =>
  Object.entries(values).map(([name, value]) => `  --color-sport-${name}-glyph: ${value};`)

const data = (theme: 'light' | 'dark') => [
  ...lines('color-data-', tokens[theme].data),
  ...lines('color-line-', tokens[theme].line)
]

const theme = (name: 'light' | 'dark') => [
  ...surfaces(tokens[name].surface),
  ...roles('border', tokens[name].border),
  ...roles('text', tokens[name].text),
  ...lines('ui-', tokens[name].status)
]

const block = (selector: string, content: string[]) => `${selector} {\n${content.join('\n')}\n}\n`

/** The content of app/assets/css/tokens.css. Write it with `pnpm colors`. */
export const colorTokensCss = () =>
  [
    '/* Generated from shared/colors/tokens.json by `pnpm colors`. Change the colours there. */\n',
    block('@theme static', [
      ...lines('color-green-', tokens.green),
      ...data('light'),
      ...lines('color-sport-', tokens.sport),
      ...glyphs(tokens.light.sportGlyph)
    ]),
    block(':root', theme('light')),
    '/* Same specificity as the dark block of Nuxt UI, which the light values would otherwise beat. */',
    block('.dark', [...theme('dark'), ...data('dark'), ...glyphs(tokens.dark.sportGlyph)]),
    '/* The green menu and the green top of the public pages: dark surfaces in both modes. */',
    block('html:not(.dark) .app-sidebar,\n.brand-surface', [
      ...surfaces(tokens.menu.surface),
      ...roles('border', tokens.menu.border),
      ...roles('text', tokens.menu.text),
      `  --ui-primary: ${tokens.menu.primary};`,
      ...data('dark'),
      '  color: var(--ui-text);'
    ]),
    '/* In dark mode the menu stands one shade away from the page. */',
    block('.dark .app-sidebar', [`  --ui-canvas: ${tokens.menu.canvasInDarkMode};`])
  ].join('\n')
