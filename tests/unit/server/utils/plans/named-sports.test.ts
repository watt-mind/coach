import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../../../server/utils/db', () => ({ prisma: {} }))

const { namedPlanSports } = await import('../../../../../server/utils/plans/named-sports')

describe('sports named in instructions (CW-1516)', () => {
  it.each([
    ['Prefer mornings, three days in a row', []],
    ['One easy ride a week', ['Ride']],
    ['No running, one swim a week', ['Swim']],
    ['Instead of cycling, swim on Tuesday', ['Swim']],
    ['Swim rather than ride', ['Swim']],
    ['Swim instead of riding but keep one run', ['Run', 'Swim']],
    ['A run instead of the ride on Tuesday and a swim on Friday', ['Run', 'Swim']],
    ['Instead of the ride on Tuesday I want to run', ['Run']],
    ['Rather than ride I would like to swim', ['Swim']],
    ['run instead of the ride on Tuesday', ['Run']],
    ['swim, not only ride', ['Ride', 'Swim']],
    ['No running but swim instead', ['Swim']],
    ['No running, instead try cycling', ['Ride']],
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
    ['Swim on my rest day', ['Swim']],
    ['Schwimmen statt am Ruhetag', ['Swim']],
    ['休息日游泳', ['Swim']],
    ['I cannot run but swim on Tuesday', ['Swim']],
    ['No more than two swims', ['Swim']],
    ['Nicht nur Radfahren', ['Ride']],
    ['No swimming on my rest day', []],
    ['Sin natación', []],
    ['Tempolauf am Dienstag', ['Run']],
    ['週2回ラン', ['Run']],
    ['プランとバランス', []],
    [null, []]
  ])('reads %s', (text, expected) => {
    expect(namedPlanSports(text)).toEqual(expected)
  })
})
