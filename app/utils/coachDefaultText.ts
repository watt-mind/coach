import { buildDefaultCoachPublicProfile } from '~~/shared/public-presence'

// New coaches get English texts that are saved as their own. While a text is still
// that default, the public pages show it in the visitor's language.
const { startPage, joinPage } = buildDefaultCoachPublicProfile()

const toKey = (id: string, field: string) => `default_${id}_${field}`.replace(/-/g, '_')

export const COACH_DEFAULT_TEXTS = new Map<string, string>()

function add(id: string, field: string, text?: string | null) {
  if (text) COACH_DEFAULT_TEXTS.set(toKey(id, field), text)
}

for (const step of [...startPage.steps, ...joinPage.steps]) {
  add(step.id, 'title', step.title)
  add(step.id, 'description', step.description)
}
add('coach-start-form', 'title', startPage.form.title)
add('coach-start-form', 'intro', startPage.form.intro)
for (const field of startPage.form.fields) {
  add(field.id, 'label', field.label)
  add(field.id, 'placeholder', field.placeholder)
  // Yes/no choices are always translated by the form itself.
  if (field.type === 'singleSelect') {
    for (const option of field.options || []) add(`${field.id}-${option.id}`, 'label', option.label)
  }
}
add('no-commitment', 'body', startPage.noCommitmentBody)
startPage.noCommitmentBullets.forEach((bullet, index) =>
  add('no-commitment', `bullet-${index + 1}`, bullet)
)

/** The translation of `text` if it is the untouched default for this place, else `text`. */
export function coachDefaultText<T extends string | null | undefined>(
  translate: (key: string) => string,
  id: string,
  field: string,
  text: T
): T | string {
  const key = toKey(id, field)
  return text && COACH_DEFAULT_TEXTS.get(key) === text ? translate(key) : text
}

/** Bullets have no id, so a default one is recognised wherever it stands in the list. */
export function coachDefaultBullet(translate: (key: string) => string, text: string) {
  const index = startPage.noCommitmentBullets.indexOf(text)
  return index < 0
    ? text
    : coachDefaultText(translate, 'no-commitment', `bullet-${index + 1}`, text)
}
