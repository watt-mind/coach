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

const NONE = `${NEGATION} (?:(?:more|longer|current|recent|new|any|mehr|plus|más|più|meer) )?${COMPLAINT}`
const HARMLESS = [
  // "No injury", "Not sick", "Not injured anymore"
  `${NONE}(?: (?:or|and|today|now|anymore|any more|heute|mehr|${COMPLAINT}))*`,
  `(?:injury|illness|pain|verletzungs|schmerz) ?(?:free|frei)|verletzungsfrei|schmerzfrei`,
  // "good", "I'm fine", "alles gut"
  `(?:(?:i m|i am|all|very|feeling|feel|feels|alles|sehr|très|ça va|muy|todo|molto|tutto|heel|nagyon|minden) )?(?:good|fine|great|well|perfect|excellent|okay|gut|super|bien|bueno|bene|goed|prima|jó|jól|rendben|хорошо|良好)`,
  'ça va',
  // "Recovered from illness", "fully healed, no pain"
  `(?:${FULLY} )*${OVER}(?: ${LINK}(?: ${LINK})*(?: ${FULLY})? ${COMPLAINT})?(?: ${NONE})?`,
  // "Injury prevention", "prehab"
  '(?:injury |illness )?(?:prevention|prehab)(?: (?:work|exercises|training|routine|session))?|verletzungs(?:prävention|vorbeugung)|prévention(?: des? blessures?)?|prevención(?: de lesiones)?|prevenzione(?: infortuni)?|blessurepreventie|sérülésmegelőzés'
].map((pattern) => new RegExp(`^(?:${pattern})$`, 'u'))

/** Tight or sore muscles are part of training. Joints, bones, tendons and pain are not. */
const SLIGHT = new Set(
  (
    'mild mildly slight slightly minor little light niggle niggles tight tightness tension stiff stiffness soreness doms ' +
    'leicht leichte leichter leichtes muskelkater verspannt verspannung légère léger légères légers courbature courbatures ' +
    'leve leves ligera ligero ligeras ligeros agujetas lieve lievi indolenzimento licht lichte spierpijn enyhe izomláz'
  ).split(' ')
)
const FILLER = new Set(
  (
    'a bit of some just only very muscle muscles muscular left right both calf calves quad quads hamstring hamstrings glute glutes ' +
    'legs in my the and still ein bisschen etwas nur wade waden beine in den der un une peu de des petite petites mollet mollets ' +
    'cuisses algo unas en las los piernas gemelos un po muscolare in een beetje kuit kuiten egy kis'
  ).split(' ')
)

export function isHarmlessNote(note: string) {
  if (note.length > MAX_LENGTH) return false
  // Marks, and numbers such as "80%", stay, so that a longer text is no known note.
  const text = note
    .toLowerCase()
    .replace(/[\s_'’-]+/g, ' ')
    .replace(/, (?=no |without )/g, ' ')
    .replace(/[.!]+ ?$/, '')
    .trim()
  if (HARMLESS.some((pattern) => pattern.test(text))) return true
  const words = text.split(' ')
  return (
    words.some((word) => SLIGHT.has(word)) &&
    words.every((word) => SLIGHT.has(word) || FILLER.has(word))
  )
}
