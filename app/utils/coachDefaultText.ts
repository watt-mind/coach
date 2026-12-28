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

// Earlier wordings that coaches still have saved. Add the old text here when a default changes.
const FORMER_DEFAULT_TEXTS: Record<string, string> = {
  default_coach_start_step_account_title: 'Create your account or log in',
  default_coach_start_step_request_description:
    'Answer the short intake questions so the coach understands your goals and context.',
  default_coach_start_step_account_description:
    'Finish with a Coach Watts account so your request and future coaching context live in one place.',
  default_coach_join_step_account_description:
    'Start with a Coach Watts account so your training, messaging, and progress all live in one place.',
  default_coach_join_step_connect_description:
    'We will connect your athlete account to this coach using their current public join link.',
  default_coach_join_step_start_description:
    'Finish onboarding and begin training with the context, plans, and communication your coach has set up.',
  default_coach_start_form_intro:
    'Share a few details so the coach knows how to follow up with you.',
  default_no_commitment_body:
    'Sending a request is free, it does not start billing, and it does not lock you into coaching. This is simply the first step to see if there is a fit on both sides.',
  default_no_commitment_bullet_4: 'The coach reviews fit first'
}

const isDefault = (key: string, text: string) =>
  COACH_DEFAULT_TEXTS.get(key) === text || FORMER_DEFAULT_TEXTS[key] === text

/** The translation of `text` if it is the untouched default for this place, else `text`. */
export function coachDefaultText<T extends string | null | undefined>(
  translate: (key: string) => string,
  id: string,
  field: string,
  text: T
): T | string {
  const key = toKey(id, field)
  return text && isDefault(key, text) ? translate(key) : text
}

const ACCOUNT_STEP_IDS = new Set(['coach-start-step-account', 'coach-join-step-account'])

/**
 * The untouched default step that asks to create an account, which is left out for a signed-in
 * visitor. A step the coach rewrote is their own text and stays.
 */
export function isDefaultAccountStep(step: { id: string; title: string; description?: string }) {
  return (
    ACCOUNT_STEP_IDS.has(step.id) &&
    isDefault(toKey(step.id, 'title'), step.title) &&
    isDefault(toKey(step.id, 'description'), step.description || '')
  )
}

/** Bullets have no id, so a default one is recognised wherever it stands in the list. */
export function coachDefaultBullet(translate: (key: string) => string, text: string) {
  const index = startPage.noCommitmentBullets.findIndex((_, position) =>
    isDefault(toKey('no-commitment', `bullet-${position + 1}`), text)
  )
  return index < 0
    ? text
    : coachDefaultText(translate, 'no-commitment', `bullet-${index + 1}`, text)
}
