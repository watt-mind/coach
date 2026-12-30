import { describe, expect, it } from 'vitest'

import { deniesInjury, namesInjury } from '../../../../server/utils/injury-notes'
import { withConfirmation } from '../../../../server/utils/chat/uncertain-changes'

const notes = (text: string) =>
  text
    .split('|')
    .map((note) => note.trim())
    .filter(Boolean)

describe('deniesInjury (CW-1650)', () => {
  it.each(
    notes(`none | No complaints | no concerns | no soreness | no niggles | no aches or pains
      | no new injuries | no known injuries | No active injury | no injuries at this time
      | no injuries, feeling great | no injury, no illness | no injury/pain | nothing new
      | nothing serious | none reported | None known | none 👍 | not applicable | no longer injured
      | keine | keine Probleme | keine aktuellen Verletzungen | keine Verletzung vorhanden
      | keine bekannt | derzeit keine | aucun problème | aucune gêne | aucune blessure aujourd'hui
      | RAS | ninguno | ninguna molestia | ningún problema | no tengo lesiones | nada que reportar
      | nessuno | nessuna lesione | nessun problema | nessun fastidio | geen klachten | geen letsel
      | geen last | nee hoor | nem fáj | nem sérültem meg | nincs panasz | nincs semmi | nincsen
      | nincs jelenleg | нет жалоб | нет болей | травм нет | нету | なし。 | 特にありません
      | no aches and pains | no injury and no pain | no injury & no illness | none whatsoever
      | Keine Schmerzen und keine Verletzungen | pas de douleur et pas de blessure | nil
      | sin dolor y sin lesiones | geen pijn en geen blessures | nessun dolore e nessuna lesione
      | no knee pain | No pain in knee | no back pain
      | no pain or discomfort | no injuries, just tired | No injuries this week | no acute injury
      | No physical issues | no big issues | None atm | none that I know of | none, thanks | no injury at present | Injury: none | nothing at all
      | kein ernsthaftes Problem | rien de particulier | ничего не болит | none right now
      | 怪我はありません | 問題なし | 没有不适 | 暂无 | 没有。
      | Aucune blessure en ce moment | ninguna lesión actualmente | ninguna lesión en este momento
      | nessun problema fisico | No injuries, legs heavy | no injury, feeling strong
      | no injury, tired legs | no pain, legs good`)
  )('"%s"', (note) => expect(deniesInjury(note)).toBe(true))

  it.each(
    notes(`not healed | not recovered from injury | No running, calf is torn | not good | no change
      | no better | not yet healed | no pain at rest, hurts running | no pain today but knee swollen
      | no - knee pain | Not sick - injured | Not injured and sick | not injured sick | no injury, sick
      | hurt not better | no power in left leg | nicht verheilt | keine Besserung | noch nicht gesund
      | non guarito | pas guéri | nem gyógyult | nincs jobban | не прошло | 没有好转 | 治っていない
      | no sleep due to pain | No, knee pain | no running, knee hurts | not right | not at all right | not active
      | aucune blessure en ce moment, genou gonflé | no injury, legs hurt | no back pain, just legs | nope, legs | sin lesión en la rodilla
      | no injury and ill | no injury but sick | feeling fine | good`)
  )('not "%s"', (note) => expect(deniesInjury(note)).toBe(false))
})

describe('namesInjury (CW-1650)', () => {
  it.each(
    notes(`stress fracture in my shin | knee pain, had to stop | can't walk, bone pain | torn calf
      | No sleep, knee pain | Knieschmerzen seit gestern | mal au genou | me duele la rodilla
      | fáj a térdem | dolore al ginocchio | kniepijn | болит колено | 膝が痛い | 膝盖疼
      | shin splints | back pain | my back is tight | stiff back | Plantar fasciitis again | Achilles flared up | dislocated my shoulder
      | Knee is sore | IT band syndrome | Knie tut weh | kuitblessure | сломал ногу | broken wrist
      | peesontsteking | eltört a kezem | me torcí el tobillo | my knee is bad | twisted my ankle
      | calf is tight | I fainted yesterday | chest tightness | no pain unless I run
      | strong pain in my knee | stress fracture is not better | Knieschmerzen werden nicht besser
      | fáj a jobb térdem | fáj a jobb lábam | knee isn't better | no está mejor la rodilla
      | le genou ne va pas mieux | broken leg | knee is not good
      | strong lower back pain | jobb hátsó combom fáj | la rodilla no está mucho mejor
      | knee is not really any better | no este dolor otra vez | not this pain again | a térdem nincs rendben
      | no pain except when running | no pain until km 5 | knee ok until km 5`)
  )('"%s"', (note) => expect(namesInjury(note)).toBe(true))

  it.each(
    notes(`Slept well, legs feel good | No pain today | pain free | none | ohne Schmerzen
      | schmerzfrei | easy ride with friends | sin dolor | nem fáj | broke my 5k record
      | Feeling sharp | pulled an all-nighter | Strained relationship at work | Abbruch wegen Regen
      | температура воздуха 30 | recovered from injury | knee pain is gone | no knee pain
      | knee is better | jobb a térdem | no knee pain, legs strong | strong legs, no pain | no pain feeling good
      | knee never felt better | my knee couldn't be better | knee no pain good run
      | Knie keine Schmerzen gut | rodilla sin molestias bien | genou sans douleur bien
      | a jobb térdem rendben | a jobb térdem már nem fáj
      | no pain or swelling | it didn't hurt | боли нет | tired legs | Back to training today
      | Back on the bike, felt good | feeling back to normal | bring back the intervals | no back pain
      | Sore quads after gym | chest strap was broken | on the other hand | sleep diagnosis | 痛みなし | 没有疼痛`)
  )('not "%s"', (note) => expect(namesInjury(note)).toBe(false))
})

it('adds the confirmation of a saved change once', () => {
  expect(withConfirmation('Hi', 'Saved.')).toBe('Hi\n\nSaved.')
  expect(withConfirmation('Hi\n\nSaved.', 'Saved.')).toBe('Hi\n\nSaved.')
  expect(withConfirmation(' ', 'Saved.')).toBe('Saved.')
})
