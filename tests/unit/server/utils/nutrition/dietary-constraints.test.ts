import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { namesExcludedFood } from '../../../../../server/utils/nutrition/dietary-constraints'

const seed = readFileSync('cli/nutrition/seed-catalog.ts', 'utf8')
const catalog = [...new Set([...seed.matchAll(/item: '([^']+)'/g)].map((match) => match[1]!))]

const settingsPage = readFileSync('app/components/profile/NutritionSettings.vue', 'utf8')
const offered = [
  'dietaryOptions',
  'lifestyleOptions',
  'allergyOptions',
  'intoleranceOptions'
].flatMap((name) => {
  const start = settingsPage.indexOf(`const ${name} = computed`)
  const block = settingsPage.slice(start, settingsPage.indexOf('])', start))
  return [...block.matchAll(/value: '([A-Z_]+)'/g)].map((match) => match[1]!)
})

// Seeded catalog ingredients each settings value rejects.
const table: Record<string, string[]> = {
  PEANUTS: ['Peanut Butter'],
  TREE_NUTS: ['Water/Almond Milk'],
  MILK: ['Whey Protein', 'Skim Milk', 'Greek Yoghurt', 'Chocolate Milk'],
  EGGS: [],
  WHEAT: ['White Bread', 'Pasta', 'Soy Sauce', 'Bagel'],
  SOY: ['Soy Sauce'],
  FISH: ['Salmon Fillet'],
  SHELLFISH: [],
  SESAME: [],
  MUSTARD: [],
  CELERY: [],
  LACTOSE: ['Whey Protein', 'Skim Milk', 'Greek Yoghurt', 'Chocolate Milk'],
  FRUCTOSE: ['Honey', 'Strawberry Jam'],
  HISTAMINE: [
    'Strawberry Jam',
    'Tomato Sauce',
    'Greek Yoghurt',
    'Spinach',
    'Soy Sauce',
    'Chocolate Milk'
  ],
  NIGHTSHADES: ['Tomato Sauce'],
  SULFITES: [],
  YEAST: ['White Bread', 'Soy Sauce', 'Bagel'],
  LEGUMES: ['Peanut Butter', 'Cooked Lentils', 'Soy Sauce'],
  SWEETENERS: [],
  NO_ALCOHOL: [],
  NO_CAFFEINE: [],
  NO_REFINED_SUGAR: ['Strawberry Jam', 'Energy Gel', 'Carbohydrate Drink Powder', 'Chocolate Milk'],
  NO_SEED_OILS: [],
  NO_PROCESSED_FOODS: ['Energy Gel', 'Carbohydrate Drink Powder'],
  NO_SWEETENERS: [],
  NO_SODA: [],
  NO_PORK: [],
  NO_RED_MEAT: [],
  VEGAN: [
    'Honey',
    'Whey Protein',
    'Skim Milk',
    'Chicken Breast',
    'Greek Yoghurt',
    'Salmon Fillet',
    'Chocolate Milk'
  ],
  VEGETARIAN: ['Chicken Breast', 'Salmon Fillet'],
  GLUTEN_FREE: ['White Bread', 'Pasta', 'Soy Sauce', 'Bagel'],
  DAIRY_FREE: ['Whey Protein', 'Skim Milk', 'Greek Yoghurt', 'Chocolate Milk'],
  LOW_FODMAP: [
    'Honey',
    'White Bread',
    'Whey Protein',
    'Skim Milk',
    'Pasta',
    'Greek Yoghurt',
    'Cooked Lentils',
    'Soy Sauce',
    'Bagel',
    'Chocolate Milk'
  ],
  KETO: [],
  PALEO: [
    'Rolled Oats',
    'White Bread',
    'Whey Protein',
    'Skim Milk',
    'Pasta',
    'Rice Cake',
    'Peanut Butter',
    'Greek Yoghurt',
    'White Rice',
    'Cooked Lentils',
    'Soy Sauce',
    'Bagel',
    'Chocolate Milk'
  ],
  MEDITERRANEAN: [],
  HALAL: [],
  KOSHER: []
}

describe('namesExcludedFood', () => {
  it('has a case for every value the settings page offers', () => {
    expect(offered.length).toBeGreaterThan(30)
    expect(Object.keys(table).sort()).toEqual([...offered].sort())
  })

  it.each(Object.entries(table))('%s against the seeded catalog', (value, expected) => {
    expect(catalog.filter((name) => namesExcludedFood([name], [value]))).toEqual(expected)
  })

  it.each([
    ['EGGS', 'Egg'],
    ['EGGS', 'Fried Eggs'],
    ['PEANUTS', 'peanuts'],
    ['TREE_NUTS', 'Flaked Almonds'],
    ['FISH', 'Anchovies'],
    ['WHEAT', 'Wholewheat Penne'],
    ['WHEAT', 'Gluten-free wheat starch'],
    ['MILK', 'Lactose-Free Milk'],
    ['MILK', 'Almond milk or cow’s milk'],
    ['MILK', 'Oats, Milk'],
    ['NIGHTSHADES', 'Roast Potatoes'],
    ['NO_RED_MEAT', 'Sirloin Steak'],
    ['PALEO', 'Peanut Butter'],
    ['PALEO', 'Rice Cakes'],
    ['VEGETARIAN', 'Salmon Burger'],
    ['VEGETARIAN', 'Turkey Burger'],
    ['VEGAN', 'Goat Cheese'],
    ['kiwi', 'Kiwifruit'],
    ['FISH', 'Smoked Whitefish Bagel'],
    ['FISH', 'Fishcakes'],
    ['FISH', 'Codfish'],
    ['WHEAT', 'Wheatgerm'],
    ['WHEAT', 'Wheatberries'],
    ['SOY', 'Soyabeans'],
    ['MILK', 'Goatmilk'],
    ['MILK', 'Milksolids'],
    ['EGGS', 'Eggwhites'],
    ['PEANUTS', 'Peanutbutter'],
    ['GLUTEN_FREE', 'Wheatbran'],
    ['WHEAT', 'White bread, gluten-free oats'],
    ['TREE_NUTS', 'Nut-free almond cake'],
    ['TREE_NUTS', 'Granola (not nut-free)'],
    ['TREE_NUTS', 'Cashewmilk'],
    ['TREE_NUTS', 'Almondbutter'],
    ['SHELLFISH', 'Crabsticks'],
    ['GLUTEN_FREE', 'Udon noodles with tamari (gluten-free)'],
    ['GLUTEN_FREE', 'Pasta + sauce (gluten free)'],
    ['GLUTEN_FREE', 'Pasta & sauce (gluten free)'],
    ['GLUTEN_FREE', 'Bread (not gluten-free)'],
    ['GLUTEN_FREE', 'Not gluten-free bread'],
    ['GLUTEN_FREE', 'Breadsticks'],
    ['WHEAT', 'Cheeseburger'],
    ['MILK', 'Cheese with crackers (dairy-free)'],
    ['MILK', 'Yogurt (not dairy-free)'],
    ['MILK', 'Buttercream'],
    ['LACTOSE', 'Milk with cocoa (lactose-free)'],
    ['EGGS', 'Omelette (not egg-free)'],
    ['VEGETARIAN', 'Hamburger']
  ])('%s rejects %s', (value, name) => {
    expect(namesExcludedFood([name], [value])).toBe(true)
  })

  it.each([
    ['MILK', 'Almond Milk'],
    ['MILK', 'Dairy-Free Yoghurt'],
    ['MILK', 'Vegan Cheese'],
    ['LACTOSE', 'Lactose-Free Milk'],
    ['WHEAT', 'Gluten-Free Pasta'],
    ['WHEAT', 'Buckwheat'],
    ['WHEAT', 'Rice Cakes'],
    ['TREE_NUTS', 'Coconut and Butternut Squash'],
    ['EGGS', 'Eggplant'],
    ['FISH', 'Shellfish'],
    ['MILK', 'Soymilk'],
    ['MILK', 'Almond Milk Yogurt'],
    ['LACTOSE', 'Lactose-free low-fat yogurt'],
    ['LACTOSE', 'Lactose-Free Whole Milk'],
    ['LACTOSE', 'Yogurt (lactose-free)'],
    ['WHEAT', 'Pasta (gluten-free)'],
    ['WHEAT', 'Oats, brown bread (gluten-free)'],
    ['MILK', 'Butternut Squash'],
    ['TREE_NUTS', 'Nut-Free Granola'],
    ['KETO', 'Banana'],
    ['VEGAN', 'Plant-Based Sausages'],
    ['NO_CAFFEINE', 'Peppermint Tea']
  ])('%s accepts %s', (value, name) => {
    expect(namesExcludedFood([name], [value])).toBe(false)
  })
})
