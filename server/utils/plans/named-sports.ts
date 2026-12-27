import { NEGATION, plain } from './interruptions'

/**
 * How athletes write the sports of `PLAN_SPORTS` in the languages of the app. A word stands for all
 * that begin with it, or for itself alone with a dot at its end.
 */
const SPORT_WORDS: Record<string, string> = {
  Ride: 'ride.|rides.|riding|bike|biking|bicycl|cycling|mtb.|zwift|rad.|radfahr|radausfahrt|radtour|radtraining|radeinheit|fahrrad|rennrad|mountainbik|bici|ciclis|pedal|vélo|cyclis|vtt.|bringá|kerékpár|teker|fiets|wielren|вело|骑|自行车|单车|自転車|バイク|サイクリング|ライド',
  Run: 'run.|runs.|running|jog.|jogs.|jogging|joggen|treadmill|lauf.|laufen.|läufe|laufeinheit|lauftraining|laufband|dauerlauf|waldlauf|correr|trote|trotar|carrera a pie|carrera continua|courir|course à pied|footing|futás|futni|futok.|corsa|correre|hardlo|lopen.|looptraining|duurloop|бег|пробеж|跑|走る|走り|ランニング|ジョギング|ジョグ|ロング走',
  Swim: 'swim|schwimm|nadar|natación|nage.|nager|natation|úszás|úszni|úszok|nuot|zwem|плава|泳|スイム|プール',
  Gym: 'gym.|strength|weights.|weight training|weightlifting|weight lifting|krafttraining|krafteinheit|kraftübung|gimnasio|fuerza|pesas|musculation|renforcement|salle de sport|edzőterem|konditerem|kondi.|erősít|súlyzó|palestra|forza|pesi.|krachttraining|krachtoefening|sportschool|силов|тренажерн|筋トレ|ウエイト|ジム|力量|健身|举重',
  Walk: 'walk|spazier|camina|marche.|marcher|promenade|camminat|camminare|passeggiat|séta|sétál|gyalog|wandel|ходьб|прогул|散歩|ウォーキング|歩く|歩き|散步|步行|走路|健走',
  Hike: 'hike|hiking|wandern|wanderung|bergtour|senderis|excursi|randonn|túráz|gyalogtúra|kirándul|escursion|trekking|поход|ハイキング|登山|徒步|爬山|远足',
  Rowing:
    'rowing|rower.|rudern|rudereinheit|rudergerät|ruderergometer|remo.|remar.|aviron|rameur|evez|canottaggio|vogatore|roeien|roeitraining|roeimachine|гребл|гребн|ローイング|ボート|划船',
  NordicSki:
    'cross country ski|cross-country ski|nordic ski|xc ski|langlauf|skilanglauf|esquí de fondo|esquí nórdico|ski de fond|ski nordique|sífutás|sci di fondo|sci nordico|langlaufen|лыж|クロスカントリースキー|越野滑雪',
  Yoga: 'yoga|jóga|йог|ヨガ|瑜伽',
  Pilates: 'pilates|пилатес|ピラティス|普拉提',
  Elliptical:
    'elliptical|cross trainer|crosstrainer|ellipsentrainer|elíptic|elliptique|ellipszis|elliptikus|ellittic|эллип|エリプティカル|椭圆机',
  Wheelchair:
    'wheelchair|rollstuhl|silla de ruedas|fauteuil roulant|kerekesszék|sedia a rotelle|carrozzina|rolstoel|инвалидн|車椅子|車いす|轮椅',
  Handcycle: 'handcycl|handbike|handbik|ハンドサイクル|手摇'
}

/** Japanese and Chinese have no spaces between words. */
const isUnspaced = (word: string) => /[\u3040-\u30ff\u4e00-\u9fff]/u.test(word)

const SPORT_PATTERNS = Object.entries(SPORT_WORDS).map(([sport, words]) => {
  const all = words.split('|')
  const spaced = all
    .filter((word) => !isUnspaced(word))
    .map((word) => `(?<!\\p{L})${plain(word).replace(/\.$/, '(?!\\p{L})')}`)
  // `plain` would turn a Japanese ride (ライド) into a light one (ライト).
  const unspaced = all.filter(isUnspaced).map((word) => word.normalize('NFC'))
  return {
    sport,
    isIn: (text: string) =>
      new RegExp(spaced.join('|'), 'u').test(plain(text)) ||
      unspaced.some((word) => text.normalize('NFC').includes(word))
  }
})

/**
 * The plan sports that the athlete's words ask for. A part of a sentence with a negation asks for
 * none.
 */
export function namedPlanSports(instructions: string | null | undefined): string[] {
  const parts = (instructions ?? '')
    .split(/[.!?;,:()\n。！？；，、：]/u)
    .filter((part) => !NEGATION.test(plain(part)))
  return SPORT_PATTERNS.filter(({ isIn }) => parts.some(isIn)).map(({ sport }) => sport)
}
