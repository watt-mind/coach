/**
 * Whether a tag or an injury note says that there is no complaint, such as "No injury", "Recovered
 * from illness", "good" or "slight tightness". A real complaint must never be overlooked, so only
 * notes of which every word is known count, and all others are a complaint. (CW-1635)
 */

const MAX_LENGTH = 80

const COMPLAINT =
  '(?:injur(?:y|ies|ed)|ill(?:ness)?|sick(?:ness)?|hurt|pain|issues?|problems?|symptoms?|verletz(?:t|ung|ungen)|krank(?:heit)?|schmerz(?:en)?|bless(?:é|ée|ure|ures)|malad(?:e|ie)|douleurs?|lesi(?:ón|ones|onado|onada)|enferm(?:o|a|edad)|dolor|infortun(?:io|ato|ata|i)|malat(?:o|a|tia)|dolore|geblesseerd|blessures?|ziek(?:te)?|pijn|sérül(?:és|t)|beteg(?:ség)?|fájdalom)'
const NEGATION =
  '(?:no|not|never|without|kein|keine|keinen|nicht|ohne|sans|pas|pas de|sin|senza|non|geen|niet|zonder|nem|nincs)'
const LINK = '(?:from|of|the|a|an|my|von|vom|der|einer|de|du|d|la|le|l|une?|el|dal?|dalla|van|een)'
const FULLY =
  '(?:fully|completely|totally|all|now|vollständig|komplett|ganz|wieder|jetzt|complètement|totalement|totalmente|completamente|del todo|volledig|helemaal|teljesen|már)'
const OVER =
  '(?:recovered|healed|cured|better now|genesen|geheilt|ausgeheilt|verheilt|gesund|guérie?|rétablie?|recuperad[oa]|curad[oa]|guarit[oa]|hersteld|genezen|gyógyult|meggyógyult|felépült)'

const NONE = `${NEGATION} (?:(?:more|longer|current|recent|any|mehr|plus|más|più|meer) )?${COMPLAINT}`
const HARMLESS = [
  // "No injury", "No illness or injury", "Not injured anymore"
  `${NONE}(?: or ${COMPLAINT})*(?: (?:today|now|anymore|any more|heute|mehr))?`,
  `(?:injury|illness|pain|verletzungs|schmerz) ?(?:free|frei)|verletzungsfrei|schmerzfrei`,
  // "good", "I'm fine", "alles gut"
  `(?:(?:i m|i am|all|very|feeling|feel|feels|alles|sehr|très|ça va|muy|todo|molto|tutto|heel|nagyon|minden) )?(?:good|fine|great|well|perfect|excellent|okay|gut|super|bien|bueno|bene|goed|prima|jó|jól|rendben|хорошо|良好)`,
  'ça va',
  // "Recovered from illness", "fully healed, no pain"
  `(?:${FULLY} )*${OVER}(?: ${LINK}(?: ${LINK})*(?: ${FULLY})? ${COMPLAINT})?(?: ${NONE})?`,
  // "Injury prevention", "prehab"
  '(?:injury |illness )?(?:prevention|prehab)(?: (?:work|exercises|training|routine|session))?|verletzungs(?:prävention|vorbeugung)|prévention(?: des? blessures?)?|prevención(?: de lesiones)?|prevenzione(?: infortuni)?|blessurepreventie|sérülésmegelőzés'
].map((pattern) => new RegExp(`^(?:${pattern})$`, 'u'))

const wordSet = (words: string) => new Set(words.split(' '))
const SLIGHT = wordSet(
  'mild mildly slight slightly minor little light leicht leichte leichter leichtes légère léger légères légers leve leves ligera ligero ligeras ligeros lieve lievi licht lichte enyhe'
)
/** Tight or sore muscles are part of training. Joints, bones, tendons and pain are not. */
const TIGHT = wordSet(
  'niggle niggles tight tightness tension stiff stiffness soreness doms muskelkater verspannt verspannung courbature courbatures agujetas indolenzimento spierpijn izomláz'
)
const FILLER = wordSet(
  'a bit of some just only ein bisschen etwas nur un une peu de des petite petites algo unas po een beetje egy kis'
)
/** "Minor left calf" can be an injury, so a muscle also needs a word such as "tight". */
const MUSCLE = wordSet(
  'muscle muscles muscular left right both calf calves quad quads hamstring hamstrings glute glutes legs in my the wade waden beine den der mollet mollets cuisses en las los piernas gemelos muscolare kuit kuiten'
)

/** "None", "Not really", "Aucune blessure", "нет травм": an answer to the question for an injury. */
const NOTHING =
  '(?:none|nope|nothing|nein|nichts|nada|ninguna?|ningún|nessuna?|niente|aucune?|rien|nee|niks|нет|без)'
const NO_COMPLAINT = new RegExp(
  `^(?:(?:${NOTHING}|${NEGATION}|keiner|keinerlei)(?: (?:${COMPLAINT}|sérülésem|fájdalmam|panaszom|beschwerden|травмы?|болезни|боли))?(?: (?:today|now|right now|at the moment|currently|anymore|any more|at all|really|to report|heute|mehr|aktuell|derzeit))?|${NONE}(?: or ${COMPLAINT})*(?: (?:today|now|anymore|any more))?|(?:特に|怪我|けが|痛み)?(?:なし|ない)|(?:无|没有|沒有)(?:受伤|伤病|伤|疼痛)?)$`,
  'u'
)

/** Marks, and numbers such as "80%", stay, so that a longer text is no known note. */
const normalizeNote = (note: string) =>
  note
    .toLowerCase()
    .trim()
    // A line break or a dash between words can start another complaint.
    .replace(/\n|\r|\s-+\s?|-+\s/g, ' / ')
    .replace(/[\s_'’-]+/g, ' ')
    .replace(/, (?=no |without )/g, ' ')
    .replace(/[.!]+ ?$/, '')
    .trim()

/** Whether an injury field that starts with a word such as "no" says that there is no injury. */
export const deniesInjury = (note: string) =>
  note.length <= MAX_LENGTH && NO_COMPLAINT.test(normalizeNote(note))

/** Whether a note is only a severity, such as "mild", so that a comment tells what it is about. */
export function isBareSeverity(note: string) {
  const words = normalizeNote(note).split(' ')
  return (
    words.some((word) => SLIGHT.has(word)) &&
    words.every((word) => SLIGHT.has(word) || FILLER.has(word))
  )
}

export function isHarmlessNote(note: string) {
  if (note.length > MAX_LENGTH) return false
  const text = normalizeNote(note)
  if (HARMLESS.some((pattern) => pattern.test(text))) return true
  const words = text.split(' ')
  return (
    words.some((word) => TIGHT.has(word) || SLIGHT.has(word)) &&
    words.every(
      (word) => TIGHT.has(word) || SLIGHT.has(word) || FILLER.has(word) || MUSCLE.has(word)
    ) &&
    (words.some((word) => TIGHT.has(word)) || !words.some((word) => MUSCLE.has(word)))
  )
}
