/**
 * Reads the injury field of a day and the comment next to it, in any language of the app. A real
 * complaint must never be overlooked, so a denial only counts when every word of it is known.
 * (CW-1650)
 */

const MAX_LENGTH = 80

const words = (text: string) => new Set(text.trim().split(/\s+/))

const NOT = words(`
  no not none nope never without nothing zero nein nicht nichts kein keine keinen keiner keinerlei ohne
  non pas sans aucun aucune rien ras sin ningún ninguno ninguna nada nessun nessuno nessuna niente senza
  geen niet nee niks zonder nem nincs nincsen nincsenek semmi нет нету не без ничего`)
const COMPLAINT = words(`
  injury injuries injured ill illness illnesses sick sickness hurt hurts pain pains issue issues problem
  problems complaint complaints concern concerns symptom symptoms soreness niggle niggles ache aches
  verletzt verletzung verletzungen krank krankheit schmerz schmerzen beschwerden problem probleme
  blessé blessée blessure blessures malade maladie douleur douleurs gêne problème problèmes
  lesión lesiones lesionado lesionada enfermo enferma enfermedad dolor dolores molestia molestias
  problema problemas lesione lesioni infortunio infortuni infortunato infortunata malato malata malattia
  dolore dolori fastidio fastidi problemi geblesseerd blessure letsel ziek ziekte pijn klacht klachten
  last problemen sérülés sérülésem sérült sérültem beteg betegség fáj fájdalom fájdalmam panasz panaszom
  gond probléma травм травма травмы боли болей жалоб болезни болезней проблем повреждений`)
const DETAIL = words(`
  new known serious active major current currently recent real really particular significant special
  specific further more longer any anymore today now right at the moment this time so far all to report
  reported of a i m have there is applicable
  neue neuen aktuell aktuelle aktuellen derzeit bekannt bekannte bekannten ernsthafte ernsthaften mehr
  heute vorhanden zu melden ich habe bin besonderes
  de d aujourd hui nouvelle nouvelles actuelle actuellement connue à signaler je j ai suis plus en ce moment
  tengo hoy ahora nueva nuevas actual actuales que reportar ninguna más estoy
  oggi nuova nuove attuale attuali più ho sono da segnalare al momento
  nieuwe huidige vandaag nu bekend bekende hoor meer ik heb ben te melden op dit
  ma most jelenleg új meg van semmi vagyok
  сегодня сейчас новых новая серьезных серьёзных у меня`)
const FINE = words(`
  feeling feel all i m good great fine well ok okay healthy fit alles gut gesund tout va bien bueno todo
  tutto bene goed prima minden jó jól rendben всё все хорошо`)
const OR = /\s+(?:or|nor|oder|noch|ou|ni|o|né|of|noch|vagy|sem|или|ни)\s+/

const CJK_DENIAL =
  /^(?:特に|とくに|怪我|けが|ケガ|痛み|問題|異常|は|も|今日|目前|现在|暂时|暂)*(?:なし|ない|無し|ありません|无|無|没有|沒有)(?:受伤|受傷|伤病|伤痛|伤|疼痛|不适|不適|问题|問題)?$/

const simplify = (note: string) =>
  note
    .toLowerCase()
    .replace(/\p{Extended_Pictographic}|\p{Emoji_Modifier}|\u{FE0F}/gu, ' ')
    .replace(/(\p{L})\/(?=\p{L})/gu, '$1 or ')
    // A line break or a dash between words can start another complaint.
    .replace(/\n|\r|\s-+\s?|-+\s|[.;!。！]/g, ',')
    .replace(/[\s_'’-]+/g, ' ')
    .trim()

/** Every word is known, and there is one complaint at most: "not injured sick" can be both. */
function isDenial(clause: string, isNegated: boolean) {
  const list = clause.split(' ')
  if (!list.every((word) => NOT.has(word) || COMPLAINT.has(word) || DETAIL.has(word))) return false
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
    const [first, ...others] = clause.split(OR)
    if (isDenial(first!, false) && others.every((other) => isDenial(other, true)))
      return (hasDenial = true)
    return clause.split(' ').every((word) => FINE.has(word))
  })
  return isKnown && hasDenial
}

const HARM = [
  'fractur\\p{L}*|broken?|broke|torn|tear|tore|pulled|strain\\p{L}*|sprain\\p{L}*|ruptur\\p{L}*|swollen|swelling|limp(?:ing|ed)?|pains?|painful|hurts?|hurting|injur\\p{L}*|tendin\\p{L}*|tendon\\p{L}*|inflam\\p{L}*|numb\\p{L}*|stabbing|sharp|popped|concussion|fever|dizz\\p{L}*',
  '(?:can ?not|can t|cant|could ?n t|could not|unable to|hardly|barely) (?:even )?(?:walk|run|stand|ride|bend|move|train|put)|(?:had|have) to (?:stop|quit|abort)',
  '\\p{L}*(?:schmerz|bruch|zerrung|riss|verletz|entzünd)\\p{L}*|gerissen|gebrochen|geschwollen|humpel\\p{L}*|fraktur|verstaucht|fieber|musste (?:abbrechen|aufhören)',
  'fractura\\p{L}*|rotura|rot[oa]|desgarro|esguince|dolor\\p{L}*|duele\\p{L}*|hinchad\\p{L}*|lesi[oó]n\\p{L}*|fiebre',
  'cassée?|déchir\\p{L}*|entorse|douleur\\p{L}*|douloureu\\p{L}*|mal (?:au|à|aux)|gonflée?|blessure\\p{L}*|fièvre',
  '\\p{L}*tör(?:és|ött)\\p{L}*|\\p{L}*szakad\\p{L}*|\\p{L}*húzód\\p{L}*|\\p{L}*rándul\\p{L}*|\\p{L}*fáj\\p{L}*|\\p{L}*dagad\\p{L}*|sérül\\p{L}*|láz\\p{L}*|sántít\\p{L}*',
  'frattur\\p{L}*|rott[oa]|strapp\\p{L}*|stiramento|distorsion\\p{L}*|dolor\\p{L}*|mal di|gonfi\\p{L}*|lesion\\p{L}*|febbre',
  '\\p{L}*breuk|gebroken|gescheurd|\\p{L}*scheur\\p{L}*|verrekt|verstuikt|\\p{L}*pijn\\p{L}*|gezwollen|koorts|blessure\\p{L}*',
  'перелом\\p{L}*|разрыв\\p{L}*|растя\\p{L}*|вывих\\p{L}*|бол(?:ь|и|ит|ят|ело)|отек\\p{L}*|опух\\p{L}*|травм\\p{L}*|температур\\p{L}*'
].join('|')
const HARM_CJK = /骨折|断裂|肉離れ|捻挫|痛|腫|撕裂|拉伤|扭伤|疼|肿|炎症|発熱|发烧/
const NAMES_HARM = new RegExp(`(?<!\\p{L})(?:${HARM})(?!\\p{L})`, 'u')
/** "No pain today", "ohne Schmerzen", "pain free". Not "no walking, pain". */
const DENIED_HARM = new RegExp(
  `(?<!\\p{L})(?:${[...NOT].join('|')})(?: (?:${[...DETAIL].join('|')}))* (?:${HARM})(?!\\p{L})(?! (?:only|when|but))|(?<!\\p{L})(?:pain|injury) free(?!\\p{L})|(?:schmerz|verletzungs)frei|fájdalommentes\\p{L}*|pijnvrij`,
  'gu'
)
const DENIED_HARM_CJK =
  /(?:没有|沒有|无|無|不)\S{0,3}(?:痛|疼|肿)|痛\S{0,3}(?:なし|ない|ありません)/g

/** Whether a comment names an injury or illness. The comment of a day can be about anything. */
export function namesInjury(comment: string | null | undefined) {
  if (!comment) return false
  const text = comment
    .toLowerCase()
    .replace(/[\s_'’-]+/g, ' ')
    .replace(DENIED_HARM, ' ')
    .replace(DENIED_HARM_CJK, ' ')
  return NAMES_HARM.test(text) || HARM_CJK.test(text)
}
