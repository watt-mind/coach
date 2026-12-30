/**
 * Whether a tag or an injury note says that there is no complaint, such as "No injury", "Recovered
 * from illness", "good" or "slight tightness". In doubt it is a complaint. (CW-1635)
 */

const word = (words: string) => new RegExp(`(?<!\\p{L})(?:${words})(?!\\p{L})`, 'iu')

const NEGATION =
  'no|not|never|without|kein\\p{L}*|nicht|ohne|sans|pas|sin|senza|geen|niet|zonder|ingen|utan|nem|nincs'
/** Only of a complaint: "Not recovered" and "No running, calf is torn" are complaints. */
const COMPLAINT =
  'injur|ill|sick|hurt|pain|verletz|krank|schmerz|bless|malad|douleur|lesi|enferm|dolor|infortun|malat|ferit|gebless|ziek|pijn|sérül|beteg|fáj'
const NEGATED = new RegExp(`^(?:${NEGATION})\\s+(?:\\p{L}+\\s+)?(?:${COMPLAINT})\\p{L}*$`, 'iu')
const STILL_THERE = word(
  `${NEGATION}|still|almost|nearly|partly|barely|half|noch|fast|kaum|encore|presque|casi|todavía|aún|ancora|quasi|nog|bijna|még|majdnem|but|aber|mais|pero|però|maar|\\p{L}+n['’]t`
)
const FINE =
  /^(?:(?:all|very|feeling|feel|alles|sehr|très|muy|molto|tutto|todo|heel|nagyon|minden)\s+)?(?:good|fine|great|well|perfect|okay|gut|super|bien|bueno|bene|goed|prima|bra|jól?|rendben|хорошо|良好)$/iu
const OVER = word(
  'recovered|healed|cured|(?:injury|illness|pain)[ -]free|genesen|geheilt|ausgeheilt|verheilt|schmerzfrei|guérie?|rétablie?|recuperad[oa]|curad[oa]|guarit[oa]|hersteld|genezen|gyógyult|meggyógyult'
)
const PREVENTION = word(
  'prevent\\p{L}*|prehab|vorbeug\\p{L}*|prävent\\p{L}*|prévent\\p{L}*|prevenci[oó]n|prevenzione|preventie\\p{L}*|megelőz\\p{L}*'
)
const SLIGHT = word(
  'mild(?:ly)?|slight(?:ly)?|minor|niggles?|tight(?:ness)?|stiff(?:ness)?|sore(?:ness)?|leichte?[nrs]?|muskelkater|légers?|légères?|courbatures?|leves?|ligera?o?s?|lieve|lievi|lichte?|enyhe|izomláz'
)
/** A slight one of these is still a complaint. */
const SERIOUS = word(
  '(?:sick|ill|fever|flu|covid|infect|concuss|fractur|broke|break|tear|tore|torn|ruptur|strain|sprain|swell|swollen|numb|chest|heart|bone|shin|stress|surg|gehirn|bruch|gebroch|riss|gerissen|zerr|fieber|knochen|brust|herz|entzünd|déchir|cass|entorse|fièvre|poitrine|rotur|fractura|desgarr|esguince|fiebre|pecho|strapp|frattur|distors|febbre|petto|breuk|gescheurd|koorts|borst|törés|törött|szakad|láz|mellkas)\\p{L}*'
)
const STRONG = word(
  'cannot|unable|very|really|severe\\p{L}*|sharp|bad\\p{L}*|wors\\p{L}*|extreme\\p{L}*|strong\\p{L}*|sehr|stark\\p{L}*|schlimm\\p{L}*|très|forte?|muy|fuerte|peor|molto|peggio|erg|hevig\\p{L}*|nagyon|erős\\p{L}*'
)
const NO_PAIN = /\b(?:no|without)(?: more)? (?:pain|injur\w*|symptoms?|issues?|problems?)\b/gi

export function isHarmlessNote(note: string) {
  const text = note
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/[\s.!]+$/, '')
  if (FINE.test(text) || NEGATED.test(text)) return true
  const rest = text.replace(NO_PAIN, '')
  if ((OVER.test(text) || PREVENTION.test(text)) && !STILL_THERE.test(rest)) return true
  return [SERIOUS, STILL_THERE, STRONG].every((words) => !words.test(rest)) && SLIGHT.test(text)
}
