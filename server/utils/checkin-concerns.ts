import { plain } from './plans/interruptions'

/**
 * Words per language of the app: `*` stands for any letters. The questions of a check-in are
 * written in the athlete's language, and notes can be in any.
 */
const UNWELL = [
  'sick|sickness|ill|illness*|unwell|injury|injuries|injured|hurt*|pain|pains|painful|ache|aches|achy|aching|headache*|backache*|stomachache*|sore|soreness|flu|fever*|migraine*|covid|a cold(?! (shower|plunge|bath|day|morning|room|ride))|cold symptoms|nausea*|vomit*|dizz*|cough*|tired*|fatigue*|exhaust*|drained|worn out|burn* out|sluggish*|letharg*|heavy legs|heaviness|under the weather|run down|(feel|feeling|felt) (\\p{L}+ )?(terrible|awful|bad|rough)|stiff*|niggle*|swollen|swelling|cramp*|discomfort|infection*|insomnia|symptoms|slept badly|slept poorly|trouble sleeping|low energy|energy low|lack of energy|low on energy',
  '*krank|krankheit*|kranke*|erkrank*|*verletz*|*schmerz*|muskelkater|erkalt*|grippe*|fieber*|migrane*|ubelkeit|schwindel*|husten|mude|mudigkeit|erschopf*|schlapp*|ausgelaugt|unwohl|schwere beine|schlecht geschlafen',
  'enferm*|lesion*|dolor*|duele*|gripe|fiebre|resfriad*|cansad*|cansancio|agotad*|agotamiento|mareo*|mareado*|molestias|agujetas|piernas pesadas|dormi mal|dormido mal',
  "malade*|maladie*|blesse*|blessure*|douleur*|fievre|rhume|fatigue*|epuise*|courbatur*|vertige*|j['’]ai mal|jambes lourdes|mal dormi",
  'beteg*|serul*|faj|fajt|fajnak|fajdal*|lazas|lazam|influenza*|megfaz*|nathas|faradt*|kimerul*|izomlaz*|hanyinger*|szedul*|rosszul|sajog*|kohog*',
  'malato|malata|malattia|infortun*|dolor*|febbre|raffreddat*|raffreddore|stanco|stanca|stanchezza|affatica*|esaust*|indolenzi*|mal di *|gambe pesanti|dormito male',
  'ziek|ziekte|geblesseerd|*pijn|pijnlijk*|griep*|koorts*|verkouden*|moe|vermoeid*|uitgeput*|misselijk*|duizelig*|zware benen|slecht geslapen',
  'болен|больна|болею|болезн*|заболе*|боль|боли|болит|болят|травм*|грипп*|простуд*|устал|устала|усталость|усталости|утомл*|измотан*|тошнот*|головокруж*|плохо спал*|плохо себя'
]
const UNWELL_CJK =
  '病気|風邪|発熱|熱がある|怪我|ケガ|痛|疲|だるい|だるさ|吐き気|めまい|インフル|体調不良|体調が悪|寝不足|生病|感冒|发烧|發燒|受伤|受傷|疼|恶心|头晕|不舒服|没睡好|很累|劳累'

/** What an athlete who is fine says yes to. */
const WELL = [
  'rested|refreshed|fresh(?! (air|food|fruit))|recovered|ready|energy(?! (gel|bar|drink|intake))|energi[sz]ed|energetic|healthy(?! (\\p{L}+ )?(meal|food|breakfast|lunch|dinner))|(feel|feeling|sleep|slept) (\\p{L}+ )?(well|good|great|strong|ok|okay|fine|normal|better)',
  'erholt|ausgeruht|frisch|bereit|fit|gesund|gut geschlafen|fuhlst du dich (\\p{L}+ )?(gut|wohl)|gut gefuhlt',
  'descansad*|recuperad*|fresc[oa]s?|list[oa]|san[oa]|dormi bien|dormiste bien|dormido bien|sientes bien|siento bien',
  'repose*|recupere|frais|fraiche|fraiches|pret|prete|en forme|bien dormi|sens bien',
  'kipihen*|friss*|egeszseges*|jol alud*|jol erz*|keszen all*',
  'riposat*|recuperat*|fresc[oahei]*|pront[oa]|san[oa]|dormito bene|sent[io] bene',
  'uitgerust*|hersteld|fris|frisse|gezond|goed geslapen|voel* (je |me )?goed',
  'отдохну*|восстанов*|бодр*|свеж*|готов|готова|здоров*|хорошо себя|хорошо спал*|выспал*'
]
const WELL_CJK = '元気|回復|よく眠|調子が良|調子はい|恢复好|休息好|睡得好|睡好|精力充沛|准备好'

const NOT = [
  "no|not|never|without|none|\\p{L}+n['’]t|cannot|less",
  'nicht|kein\\p{L}*|nie|ohne|weniger',
  'nunca|sin|ningun\\p{L}*|menos',
  'ne|pas|jamais|sans|aucun\\p{L}*|moins',
  'nem|nincs\\p{L}*|sem|nelkul|kevesbe',
  'non|senza|nessun\\p{L}*|meno',
  'niet|geen|nooit|zonder|minder',
  'не|нет|без|меньше'
]
const NOT_CJK = 'ない|なし|なく|ません|不|没|沒|无|無'

/** Words for what is over: "the pain is gone", "recovered from the flu", "less sore". */
const RELIEVED = [
  // Not "my lower back hurts"
  'free|gone|resolved|recovered|despite|subsided|cleared up|painless|better|improved|improving|eased|easing|lower(?![ -]((left|right) )?(back|leg|limb|body|half|ab|abs|abdom\\p{L}*|stomach|tummy|belly|spine|lumbar|hip|glute|knee|calf|calves|shin|achilles|ankle|foot|feet|quad|hamstring|arm|neck|trap|rib|side|extremit\\p{L}*)s?(?!\\p{L}))|reduced',
  'weg|trotz|abgeklungen|\\p{L}*frei|besser|nachgelassen',
  'desaparecido|recuperad\\p{L}*|mejor\\p{L}*',
  'disparu\\p{L}*|remis|remise|mieux',
  // "jobb" is also the right side: "jobb térdem fáj"
  'elmult|felepult\\p{L}*|\\p{L}+(mentes|mentesen)|jobb(?! (terd|lab|vall|boka|comb|vadli|kar|kez|csipo|oldal|konyok|csuklo|talp|sark|sarok|achilles|hatam|hatfaj|derek|farizm|farizom|ujj)\\p{L}*)\\p{L}*|javul\\p{L}*',
  'passat\\p{L}*|guarit\\p{L}*|meglio|migliorat\\p{L}*',
  '\\p{L}+vrij|hersteld|beter',
  'прошл\\p{L}*|прошел|лучше'
]
const RELIEVED_CJK = '治|减轻|好转|軽く|良くな'

const anyOf = (words: string[], cjk: string) =>
  new RegExp(
    `(?<!\\p{L})(${words.map((list) => plain(list).replaceAll('\\p{l}', '\\p{L}')).join('|')})(?!\\p{L})|${plain(cjk)}`,
    'gu'
  )
const withEndings = (lists: string[]) =>
  lists.map((list) => list.replace(/(?<![\])}])\*/g, '\\p{L}*'))

const UNWELL_PATTERN = anyOf(withEndings(UNWELL), UNWELL_CJK)
const WELL_PATTERN = anyOf(withEndings(WELL), WELL_CJK)
const TURNED_PATTERN = anyOf([...NOT, ...RELIEVED], `${NOT_CJK}|${RELIEVED_CJK}`)
/** A negation elsewhere belongs to something else: "slept well without waking up". */
const NOT_WELL_PATTERN = new RegExp(
  `(${anyOf(NOT, '不|没|沒').source})(\\P{L}+\\p{L}+){0,3}?\\P{L}*(${WELL_PATTERN.source})|` +
    `(${plain(WELL_CJK)}).{0,6}(ない|なく|ません)`,
  'u'
)
/** Questions such as "нет ли боли?" and "痛みはありませんか" ask whether there is any. */
const NEGATIVE_QUESTION = /(нет|не \p{L}+) ли(?!\p{L})|(ません|ない(です|でしょう)?)か/u

/** Whether a statement, or a yes to a question, says that the athlete is unwell. Null when unclear. */
function saysUnwell(text: string): boolean | null {
  if (NEGATIVE_QUESTION.test(text)) return null
  // Some words for being unwell hold a negation or a word for being well themselves.
  const rest = text.replace(UNWELL_PATTERN, ' ')
  const isWell = rest.search(WELL_PATTERN) >= 0
  if (rest === text) return isWell ? NOT_WELL_PATTERN.test(rest) : null
  if (rest.search(TURNED_PATTERN) >= 0) return false
  return isWell ? null : true
}

/** In Chinese a question repeats its verb around a negation: 有没有, 累不累. */
const normalize = (text: string) => plain(text).replace(/(\p{Script=Han})[不没沒]\1/gu, '$1')

/** Whether the athlete's own words tell of an illness, an injury or fatigue. */
export function isConcerningNote(note: string): boolean {
  return normalize(note)
    .split(/[.,;:!?()\n。、，；：！？]|(?<!\p{L})(?:but|aber|pero|mais|ma|maar|но)(?!\p{L})/u)
    .some((clause) => saysUnwell(clause) === true)
}

/** Whether a yes or no to this question speaks against training as planned. */
export function isConcerningAnswer(question: string, answer: string): boolean {
  const isYes = answer.toUpperCase() === 'YES'
  if (!isYes && answer.toUpperCase() !== 'NO') return false
  return saysUnwell(normalize(question)) === isYes
}
