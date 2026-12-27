import type { UiLocale } from './ui-locale'

/** In free text, a time, distance marker or step number can precede a separate amount. */
const labels = {
  en: 'at by time distance h m meter meters metre metres hour hours hr hrs minute minutes min second seconds sec km kms mi mile miles kilometer kilometers kilometre kilometres day week ride run lap round set rep step lane zone rpe block interval part drill exercise stage segment',
  de: 'um zeit strecke uhr stunde stunden minute minuten kilometer meile tag woche fahrt lauf runde satz bahn teil übung abschnitt intervall',
  es: 'a las tiempo distancia hora horas minuto minutos kilómetro kilómetros milla día semana vuelta ronda serie calle paso zona bloque parte ejercicio etapa intervalo',
  fr: 'à temps heure heures minute minutes kilomètre kilomètres jour semaine tour série couloir étape partie exercice bloc intervalle',
  hu: 'idő táv méter óra órakor perc kilométer mérföld nap hét kör sorozat pálya rész gyakorlat szakasz blokk',
  it: 'alle tempo distanza ore ora minuto minuti chilometro chilometri miglio giorno settimana giro serie corsia fase parte esercizio blocco intervallo',
  ja: '時間 距離 時 分 キロ キロメートル マイル 日 日目 週 周 回 セット ドリル パート ブロック レーン ステップ 区間',
  nl: 'om tijd afstand uur minuut minuten kilometer mijl dag week rit ronde baan stap deel oefening blok interval',
  ru: 'в на время дистанция час часа часов мин минута минут км километр километре день неделя круг этап серия дорожка часть упражнение блок интервал',
  zh: '第 在 时间 距离 点 时 分 公里 千米 英里 天 周 圈 组 趟 段 部分 练习 区间 泳道'
} satisfies Record<UiLocale, string>

const numberLabels = new Set(Object.values(labels).flatMap((words) => words.split(' ')))

export function followsNumberLabel(before: string) {
  const word = before.match(/(?<![\p{L}\p{N}])(\p{L}+)[\s.:#：]*$/u)?.[1]
  return word !== undefined && numberLabels.has(word.toLowerCase())
}
