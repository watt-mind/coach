import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { pickMealScheduledTime } from '../../../server/utils/nutrition/meal-pattern'
import { mealTypeForSlotName } from '../../../shared/meal-slot'

it.each(['de', 'en', 'es', 'fr', 'hu', 'it', 'ja', 'nl', 'ru', 'zh'])(
  'knows the slots that the nutrition settings start with in %s',
  (language) => {
    const texts = JSON.parse(readFileSync(`app/i18n/${language}/profile.json`, 'utf8'))
    const names = ['breakfast', 'lunch', 'dinner', 'snack'].map(
      (meal) => texts[`nutrition_meal_${meal}`]
    )
    expect(names.map(mealTypeForSlotName)).toEqual(['breakfast', 'lunch', 'dinner', 'snacks'])

    // An upload finds its meal by these times, also when the slots are in the order of the day
    const [breakfast, lunch, dinner, snack] = names
    const pattern = [
      { name: breakfast, time: '07:00' },
      { name: lunch, time: '12:00' },
      { name: snack, time: '16:30' },
      { name: dinner, time: '20:00' }
    ]
    expect(pickMealScheduledTime('snacks', pattern)).toBe('16:30')
  }
)
