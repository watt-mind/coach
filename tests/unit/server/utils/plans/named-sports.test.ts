import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

const { namedPlanSports } = await import('../../../../../server/utils/plans/named-sports')

describe('sports named in instructions (CW-1516)', () => {
  it.each([
    ['Prefer mornings, three days in a row', []],
    ['One easy ride a week', ['Ride']],
    ['No running, one swim a week', ['Swim']],
    ['Eine Radausfahrt und Krafttraining', ['Ride', 'Gym']],
    ['Una carrera a pie', ['Run']],
    ['Une sortie vélo', ['Ride']],
    ['Heti egy úszás és jóga', ['Swim', 'Yoga']],
    ['Una nuotata', ['Swim']],
    ['Een keer hardlopen', ['Run']],
    ['Одна лыжная тренировка, бег', ['Run', 'NordicSki']],
    ['週1回ロングライド', ['Ride']],
    ['ライトな練習、サポート', []],
    ['每周骑一次车', ['Ride']],
    [null, []]
  ])('reads %s', (text, expected) => {
    expect(namedPlanSports(text)).toEqual(expected)
  })
})
