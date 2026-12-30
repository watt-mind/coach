/**
 * Reads the injury field of a day and the comment next to it, in any language of the app. A real
 * complaint must never be overlooked, so a denial only counts when every word of it is known.
 * (CW-1650)
 */

const MAX_LENGTH = 80

const words = (text: string) => new Set(text.trim().split(/\s+/))

const NOT = words(`
  no not none nope never without nothing zero nil nah nein nicht nichts kein keine keinen keiner keinerlei ohne
  non pas sans aucun aucune rien ras sin ningún ninguno ninguna nada nessun nessuno nessuna niente senza
  geen niet nee niks niets zonder nem nincs nincsen nincsenek semmi нет нету не ни без ничего`)
const COMPLAINT = words(`
  injury injuries injured ill illness illnesses sick sickness hurt hurts pain pains issue issues problem
  problems complaint complaints discomfort concern concerns symptom symptoms soreness niggle niggles ache aches
  verletzt verletzung verletzungen krank krankheit schmerz schmerzen beschwerden problem probleme
  blessé blessée blessure blessures malade maladie douleur douleurs gêne problème problèmes
  lesión lesiones lesionado lesionada enfermo enferma enfermedad dolor dolores molestia molestias
  problema problemas lesione lesioni infortunio infortuni infortunato infortunata malato malata malattia
  dolore dolori fastidio fastidi problemi geblesseerd blessure letsel ziek ziekte pijn klacht klachten
  last problemen sérülés sérülésem sérült sérültem beteg betegség fáj fájdalom fájdalmam panasz panaszom
  gond baj bajom probléma болит травм травма травмы боли болей жалоб болезни болезней проблем повреждений`)
const DETAIL = words(`
  new known serious major current currently recent real really particular significant special specific
  further more longer any anymore today now whatsoever at the moment present this time so far that to
  report reported of a i m have know there is applicable acute big physical week atm in my currently presently
  neue neuen aktuell aktuelle aktuellen derzeit bekannt bekannte bekannten ernsthafte ernsthaften ernsthaftes mehr
  heute vorhanden zu melden ich habe bin besonderes
  de d particulier aujourd hui nouvelle nouvelles actuelle actuellement connue à signaler je j ai suis plus en ce moment physique
  tengo hoy ahora nueva nuevas actual actuales que reportar ninguna más estoy actualmente en este estos momento momentos física físico
  oggi nuova nuove attuale attuali più ho sono da segnalare al momento in questo attualmente fisico fisica fisici
  nieuwe huidige vandaag nu bekend bekende hoor meer ik heb ben te melden op dit
  ma most jelenleg új meg van semmi vagyok
  сегодня сейчас новых новая серьезных серьёзных у меня`)
const FINE = words(`
  feeling feel all i m good great fine well ok okay healthy fit alles gut gesund tout va bien bueno todo
  tutto bene goed prima minden jó jól rendben всё все хорошо
  strong fresh just tired thanks thank you danke merci gracias grazie bedankt köszönöm спасибо`)
const OR = /\s+(?:or|nor|oder|noch|ou|ni|o|né|of|noch|vagy|sem|или|ни)\s+/

/** What follows "and" needs a negation of its own: "no injury and sick". */
const AND = /\s+(?:and|&|und|et|y|e|en(?! (?:ce|este|estos) moment)|és|и)\s+/

const CJK_DENIAL =
  /^(?:特に|とくに|怪我|けが|ケガ|痛み|問題|異常|は|も|今日|目前|现在|暂时|暂)*(?:なし|ない|無し|ありません|无|無|没有|沒有)(?:受伤|受傷|伤病|伤痛|伤|疼痛|不适|不適|问题|問題)?$/

const simplify = (note: string) =>
  note
    .toLowerCase()
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{FE0F}/gu, ' ')
    .replace(/(\p{L})\/(?=\p{L})/gu, '$1 or ')
    // A line break or a dash between words can start another complaint.
    .replace(/\n|\r|\s-+\s?|-+\s|[.;!。！]/g, ',')
    .replace(/[\s_'’:-]+/g, ' ')
    .replace(/\bright now\b/g, 'now')
    .replace(/\bactive (?=injur)/g, '')
    .replace(/ at all\b/g, '')
    .replace(/\baches and pains\b/g, 'pains')
    // Tired legs are no complaint, but "no knee pain, legs" can be one.
    .replace(/\blegs (?:strong|fresh|heavy|tired|good|great|fine|ok)\b/g, 'fine')
    .replace(/\b(?:strong|fresh|heavy|tired) legs\b/g, 'fine')
    .trim()

/** Every word is known, and there is one complaint at most: "not injured sick" can be both. */
function isDenial(clause: string, isNegated: boolean) {
  const list = clause.split(' ')
  const hasComplaint = list.some((word) => COMPLAINT.has(word))
  const isKnown = (word: string) =>
    NOT.has(word) ||
    COMPLAINT.has(word) ||
    DETAIL.has(word) ||
    // "No knee pain", but not "no power in left leg"
    (hasComplaint && (word === 'back' || NAMES_BODY.test(word)))
  if (!list.every(isKnown)) return false
  const complaint = list.findIndex((word) => COMPLAINT.has(word))
  if (list.filter((word) => COMPLAINT.has(word)).length > 1) return false
  const not = list.findIndex((word) => NOT.has(word))
  if (not < 0) return isNegated
  // "травм нет", but not "hurt, not today"
  return complaint < 0 || not < complaint || not === list.length - 1
}

/** Whether an injury field with words says that there is no injury: "None", "Aucune blessure". */
export function deniesInjury(note: string) {
  if (note.length > MAX_LENGTH) return false
  const clauses = simplify(note)
    .split(/[,、，]/)
    .map((clause) => clause.trim())
    .filter(Boolean)
  let hasDenial = false
  const isKnown = clauses.every((clause) => {
    if (CJK_DENIAL.test(clause)) return (hasDenial = true)
    const isDenied = clause.split(AND).every((part) => {
      const [first, ...others] = part.split(OR)
      return isDenial(first!, false) && others.every((other) => isDenial(other, true))
    })
    if (isDenied) return (hasDenial = true)
    return clause.split(' ').every((word) => FINE.has(word))
  })
  return isKnown && hasDenial
}

/** Words for a complaint, whatever they are about. */
const HARM = [
  '\\p{L}*fractur\\p{L}*|sprain\\p{L}*|ruptur\\p{L}*|dislocat\\p{L}*|bruis\\p{L}*|swollen|swelling|limp(?:ing|ed)?|pains?|painful|hurts?|hurting|injur(?:y|ies|ed)|\\p{L}+itis|tendinosis|thrombosis|syndrome|splints?|broken (?:leg|arm|bone|nose)|inflam\\p{L}*|numb(?:ness)?|stabbing|concussion|fever|flu|faint(?:ed|ing)?|dizz(?:y|iness)|sick|ill',
  '\\p{L}*(?:schmerz|verletz|entzünd|zerrung|prellung)\\p{L}*|(?:knochen|bänder|muskel|sehnen|faser|ermüdungs|arm|bein|fuß|rippen|schlüsselbein)\\p{L}*(?:bruch|riss)|verstaucht|geschwollen|humpel\\p{L}*|fraktur\\p{L}*|fieber|krank|ohnmächtig|schwindel\\p{L}*',
  'rotura|desgarro|esguince|dolor(?:es)?|duele\\p{L}*|hinchad\\p{L}*|lesi[oó]n\\p{L}*|fiebre|contractura|torcí|enferm[oa]',
  'déchirure\\p{L}*|entorse|claquage|contracture|élongation|douleur\\p{L}*|douloureu\\p{L}*|mal (?:au|à|aux)|gonflée?|blessure\\p{L}*|blessée?|fièvre|malade',
  '\\p{L}*fáj\\p{L}*|eltör\\p{L}*|törés\\p{L}*|\\p{L}*szakadás\\p{L}*|elszakad\\p{L}*|húzódás\\p{L}*|\\p{L}*rándul\\p{L}*|\\p{L}*dagad\\p{L}*|\\p{L}*gyulladás\\p{L}*|sérül\\p{L}*|lázas|láz|sántít\\p{L}*|beteg',
  'frattur\\p{L}*|strappo|stiramento|distorsion\\p{L}*|dolore|dolori|mal di|gonfi\\p{L}*|lesion[ei]|febbre|malat[oa]|contrattura',
  '\\p{L}*(?:breuk|scheur|blessure|ontsteking|pijn)\\p{L}*|gescheurd|verrekt|verstuikt|gezwollen|koorts|ziek',
  'перелом\\p{L}*|разрыв\\p{L}*|порва\\p{L}*|слома\\p{L}*|растяж\\p{L}*|растян\\p{L}*|вывих\\p{L}*|бол(?:ь|и|ит|ят|ело|ен|ьна)|отек\\p{L}*|опух\\p{L}*|травм\\p{L}*'
].join('|')
const CANNOT =
  '(?:can ?not|can t|cant|could ?n t|could not|unable to|hardly|barely) (?:even )?(?:walk|run|stand|ride|bend|move|train|put)|(?:had|have) to (?:stop|quit|abort)|musste (?:abbrechen|aufhören)|nicht (?:laufen|gehen|auftreten)'
/** A part of the body is named for a reason next to an injury field. Legs are often just tired. */
const BODY =
  'knees?|shins?|cal(?:f|ves)|achilles|ankles?|heels?|foot|feet|toes?|hips?|groin|hamstrings?|quads?|glutes?|(?:my|lower|upper|mid|sore|stiff|tight|bad) back|back (?:is|was|feels?|felt|tight|stiff|sore|spasms?|tweaked|went|seized|locked)|spine|necks?|shoulders?|elbows?|wrists?|hands?|fingers?|ribs?|chest|collarbone|tendons?|ligaments?|meniscus|muscles?|plantar|it band|itb|piriformis|patella|' +
  'knie\\p{L}*|schienbein\\p{L}*|wade\\p{L}*|achillessehne|knöchel|ferse|fuß|füße|hüfte|leiste|rücken|schulter|handgelenk|rippen?|brust|sehne|' +
  'rodillas?|tibia|gemelos?|tobillos?|talón|cadera|ingle|espalda|hombros?|muñeca|costillas?|pecho|tendón|' +
  'genoux?|tibias?|mollets?|chevilles?|talon|hanche|aine|dos|épaules?|poignet|côtes?|poitrine|' +
  'térd\\p{L}*|sípcsont\\p{L}*|vádli\\p{L}*|boká\\p{L}*|sark\\p{L}*|csípő\\p{L}*|derek\\p{L}*|hát\\p{L}*am|váll\\p{L}*|csukló\\p{L}*|mellkas\\p{L}*|' +
  'ginocchi[oa]?|polpacci\\p{L}*|cavigli[ae]|tallone|anca|inguine|schiena|spall[ae]|polso|costole|petto|tendine|' +
  'scheen\\p{L}*|kuit\\p{L}*|enkels?|hiel|heup|lies|rug|schouders?|pols|ribben|borst|' +
  'колен\\p{L}*|голен\\p{L}*|икр\\p{L}*|ахилл\\p{L}*|лодыж\\p{L}*|пятк\\p{L}*|бедр\\p{L}*|спин\\p{L}*|плеч\\p{L}*|запяст\\p{L}*|ребр\\p{L}*|груд\\p{L}*'
const RELIEF =
  'good|great|fine|fresh|strong|better|gone|recovered|healed|resolved|free|ok|okay|gut|besser|weg|frei|bien|mejor|mieux|guérie?|bene|meglio|goed|beter|jó|jól|jobb|rendben|nem fáj|nem fájt|прошл\\p{L}*|прош[её]л|лучше|хорошо'
const CONDITION =
  'unless|except|until|till|if|when|while|during|after|only|but|yet|außer|wenn|bis|nur|beim|aber|salvo|cuando|hasta|sauf|quand|jusqu|ha|kivéve|amíg|tranne|quando|finché|behalve|als|tot|если|когда|кроме|пока'

const word = (pattern: string, flags = 'u') =>
  new RegExp(`(?<!\\p{L})(?:${pattern})(?!\\p{L})`, flags)
const NAMES_HARM = word(HARM)
const NAMES_BODY = word(BODY)
const NAMES_CANNOT = word(CANNOT)
const NAMES_RELIEF = word(RELIEF)
const NAMES_CONDITION = word(CONDITION)
/** "Not better", "nicht viel besser", "no está mejor", "strong pain", and "jobb" for the right side. */
const NOT_RELIEVED = [...NOT].filter((not) => not !== 'never').join('|')
const NO_RELIEF = word(
  `(?:${NOT_RELIEVED}|(?!could)\\p{L}+n t) (?:(?!(?:${HARM}|${[...COMPLAINT].join('|')}) )\\p{L}+ ){0,2}(?:${RELIEF})|strong(?= (?:\\p{L}+ ){0,2}(?:${HARM}))|jobb(?= (?:hátsó )?(?:${BODY}|láb\\p{L}*|kar\\p{L}*|kez\\p{L}*|kéz|comb\\p{L}*|oldal\\p{L}*|könyök\\p{L}*|talp\\p{L}*)(?!\\p{L}))`,
  'gu'
)
const DETAIL_OF_HARM = [...DETAIL].filter((detail) => !/^(?:this|este|estos|questo)$/.test(detail))
/** "No pain", "no knee pain", "didn't hurt", "боли нет". Not "no sleep because of pain". */
const DENIED_HARM = word(
  `(?:${[...NOT].join('|')}|\\p{L}+n t) (?:(?:${DETAIL_OF_HARM.join('|')}|${BODY}|(?:lower )?back) )*(?:${HARM}|${BODY})(?: (?:or|oder|ou|o|of|vagy|или) (?:${HARM}))*|(?:боли?|травм\\p{L}*) нет`,
  'gu'
)
/** Ordinary tired muscles, equipment and phrases that hold one of the words. */
const NO_COMPLAINT =
  /(?:sore|tired|heavy|tight) (?:quads|glutes|hamstrings|calves|muscles)|chest (?:day|strap)|wrist hr|on the other hand|foot of the|sick (?:ride|of|views?)/g
const FREE_OF_HARM =
  /(?:pain|injury) free|(?:schmerz|verletzungs)frei|fájdalommentes|pijnvrij|blessurevrij/g

const HARM_CJK =
  /骨折|断裂|肉離れ|捻挫|痛|腫|撕裂|拉伤|扭伤|疼|肿|炎|発熱|发烧|膝|脛|足首|腰|肩|膝盖|小腿|脚踝/
const DENIED_CJK = /没有|沒有|无|無|不[痛疼]|なし|ない|ありません|好了|治った|良好/

function isComplaint(clause: string) {
  if (NAMES_CANNOT.test(clause)) return true
  if (HARM_CJK.test(clause)) return !DENIED_CJK.test(clause)
  if (!NAMES_HARM.test(clause) && !NAMES_BODY.test(clause)) return false
  // "No pain unless I run", "knee is fine until km 5"
  if (NAMES_CONDITION.test(clause)) return true
  if (NAMES_RELIEF.test(clause.replace(NO_RELIEF, ' '))) return false
  const rest = clause.replace(FREE_OF_HARM, ' ').replace(DENIED_HARM, ' ')
  return NAMES_HARM.test(rest) || NAMES_BODY.test(rest)
}

/**
 * Whether the comment of a day names an injury or illness. It can be about anything, so it needs a
 * word for a complaint or a part of the body that is not said to be fine.
 */
export function namesInjury(comment: string | null | undefined) {
  if (!comment) return false
  return comment
    .toLowerCase()
    .replace(/[\t _'’-]+/g, ' ')
    .replace(NO_COMPLAINT, ' ')
    .split(/[.,;!?()\n。、，；！？]/)
    .some((clause) => isComplaint(clause.trim()))
}
