import { describe, expect, it } from 'vitest'
import { isConcerningAnswer, isConcerningNote } from '../../../../server/utils/checkin-concerns'

describe('check-in answers that speak against the advice (CW-1540)', () => {
  it.each([
    ['Do you have any pain or soreness today?', 'YES'],
    ['Are you still feeling tired from yesterday?', 'YES'],
    ['Do you feel rested and ready to train?', 'NO'],
    ['Did you sleep well?', 'NO'],
    ['Did you sleep well without waking up?', 'NO'],
    ['Is your knee pain gone?', 'NO'],
    ['Have you recovered from the flu?', 'NO'],
    ['Do you have less energy than usual?', 'YES'],
    ['Hast du heute Knieschmerzen?', 'YES'],
    ['Fühlst du dich heute gut erholt?', 'NO'],
    ['¿Sientes dolor en las piernas?', 'YES'],
    ['As-tu bien dormi cette nuit ?', 'NO'],
    ['Fáradtnak érzed magad?', 'YES'],
    ['Ti senti stanco oggi?', 'YES'],
    ['Heb je last van spierpijn?', 'YES'],
    ['Чувствуете ли вы боль в колене?', 'YES'],
    ['筋肉痛はありますか？', 'YES'],
    ['よく眠れましたか？', 'NO'],
    ['你有没有感到疼痛？', 'YES'],
    ['你昨晚睡得好吗？', 'NO']
  ])('"%s" %s', (question, answer) => {
    expect(isConcerningAnswer(question, answer)).toBe(true)
    expect(isConcerningAnswer(question, answer === 'YES' ? 'NO' : 'YES')).toBe(false)
  })

  it.each([
    'Do you have 90 minutes for the ride today?',
    'Did you take an energy gel yesterday?',
    'Do your legs feel fresh or still sore?',
    '痛みはありませんか？',
    'Нет ли у вас боли?'
  ])('leaves "%s" open', (question) => {
    expect(isConcerningAnswer(question, 'YES')).toBe(false)
    expect(isConcerningAnswer(question, 'NO')).toBe(false)
  })

  it.each([
    'Fever, feeling terrible',
    'Slept fine but my knee hurts',
    'Not feeling well',
    'Bin krank und habe Fieber',
    'Me duele la rodilla',
    'Je suis épuisé',
    'Lázas vagyok',
    'Ho la febbre',
    'Ben erg moe',
    'Я заболел',
    '風邪をひいた',
    '今天发烧了'
  ])('sees "%s"', (note) => expect(isConcerningNote(note)).toBe(true))

  it.each([
    'All fine',
    'Slept well, no pain',
    'Feeling rested and recovered, ready to go',
    'Coach reaches out tomorrow',
    'Keine Schmerzen, alles gut',
    'Sin dolor',
    'Pas fatigué du tout',
    'Nem vagyok fáradt',
    'Geen pijn',
    '疲れはない',
    '不累'
  ])('has nothing against "%s"', (note) => expect(isConcerningNote(note)).toBe(false))
})

describe('words for less that also name a part of the body', () => {
  it.each([
    'Severe lower back pain',
    'Pain in my lower leg',
    'Lower abdominal cramps',
    'Lower-back pain',
    'Pain in my lower right leg',
    'Lower Achilles pain',
    'Jobb derekam fáj',
    'Jobb térdem fáj',
    'Fáj a jobb lábam'
  ])('"%s" tells of a concern', (note) => {
    expect(isConcerningNote(note)).toBe(true)
  })

  it('takes a yes about lower back pain as a concern', () => {
    expect(isConcerningAnswer('Do you have lower back pain?', 'YES')).toBe(true)
  })

  it.each([
    'Lower back feels better',
    'Pain is lower today',
    'My lower back pain is gone',
    'Soreness in my lower legs is lower',
    'A fájdalom jobb'
  ])('"%s" stays an improvement', (note) => {
    expect(isConcerningNote(note)).toBe(false)
  })
})
