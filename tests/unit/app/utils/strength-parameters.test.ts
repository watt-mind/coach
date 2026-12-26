import { expect, it } from 'vitest'
import {
  changeStrengthLoad,
  canOfferStrengthParameter,
  type StrengthLoadMode
} from '../../../../app/utils/strengthWorkout'
it('converts whole and per-side weights to half units, clearing incompatible loads', () => {
  const target = {
    loadMode: 'weight_lb' as StrengthLoadMode,
    setRows: [{ index: 1, id: '1', loadValue: '125' }]
  }
  changeStrengthLoad(target, 'weight_kg')
  expect(target.setRows[0]!.loadValue).toBe('56.5')
  changeStrengthLoad(target, 'weight_per_side_kg')
  expect(target.setRows[0]!.loadValue).toBe('')
  target.setRows[0]!.loadValue = '10,5'
  changeStrengthLoad(target, 'weight_per_side_lb')
  expect(target.setRows[0]!.loadValue).toBe('23')
})
it('offers only rest once a load is selected', () => {
  const options = ['load:generic', 'load:weight_kg', 'rest']
  expect(options.filter((v) => canOfferStrengthParameter(['load:generic'], v))).toEqual(['rest'])
  expect(options.filter((v) => canOfferStrengthParameter(['load:generic', 'rest'], v))).toEqual([])
})
