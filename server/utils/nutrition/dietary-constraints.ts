/**
 * Screens meal text against the athlete's saved allergies, intolerances, exclusions and diet.
 *
 * Every value the nutrition settings page offers maps to ingredient terms, matched on whole words
 * in singular and plural. Missing a food is worse than rejecting a safe one, so the lists lean
 * towards rejecting. Other (free-text) values keep a literal match.
 */

interface Rule {
  /** Words or phrases that mean the food is present, in the singular. */
  terms: string[]
  /** Phrases that contain a term but are something else. */
  safe?: string[]
  /** "vegan cheese", "gluten free pasta": a qualifier that turns a term into a substitute. */
  qualifiers?: string[]
  /** Terms no qualifier can excuse ("gluten free wheat starch"). */
  always?: string[]
  /** Regular expressions for whole words that contain the food ("whitefish", "wheatgerm"). */
  stems?: string[]
}

const list = (value: string) => value.split(',').map((entry) => entry.trim())

const pairs = (first: string, second: string) =>
  list(first).flatMap((a) => list(second).map((b) => `${a} ${b}`))

/** The same kind of food with more terms. Use a list of rules for different kinds of food. */
function extend(base: Rule, extra: Rule): Rule {
  return {
    terms: [...base.terms, ...extra.terms],
    safe: [...(base.safe || []), ...(extra.safe || [])],
    qualifiers: [...(base.qualifiers || []), ...(extra.qualifiers || [])],
    always: [...(base.always || []), ...(extra.always || [])],
    stems: [...(base.stems || []), ...(extra.stems || [])]
  }
}

const PLANT = list('vegan, plant based, veggie, vegetarian, meatless, meat free')

const PEANUT: Rule = {
  terms: list(
    'peanut, groundnut, ground nut, monkey nut, nut, nut butter, peanutbutter, satay, trail mix, pad thai'
  ),
  safe: list('pine nut, brazil nut, tiger nut'),
  stems: ['peanut\\p{L}*']
}

const TREE_NUT: Rule = {
  terms: list(
    'nut, tree nut, almond, almondmilk, walnut, cashew, pecan, pistachio, hazelnut, macadamia, chestnut, marzipan, praline, nutella, gianduja, nougat, frangipane, pesto, trail mix, granola, muesli'
  ),
  safe: list('water chestnut, tiger nut'),
  qualifiers: ['nut free'],
  stems: ['(?:almond|cashew|hazelnut|walnut|pistachio|pecan|macadamia)\\p{L}*'],
  always: list(
    'nut, tree nut, almond, almondmilk, walnut, cashew, pecan, pistachio, hazelnut, macadamia, chestnut, marzipan, praline, nutella, gianduja, nougat, frangipane'
  )
}

const DAIRY: Rule = {
  terms: list(
    'milk, dairy, butter, buttermilk, cream, cheese, cheesecake, yoghurt, yogurt, yoghourt, whey, casein, ghee, curd, kefir, milkshake, parmesan, mozzarella, cheddar, feta, ricotta, halloumi, mascarpone, paneer, quark, skyr, labneh, gouda, brie, camembert, pecorino, gruyere, emmental, provolone, burrata, fromage, queso, custard, pudding, gelato, creme fraiche, latte, cappuccino, white chocolate, tzatziki, raita, alfredo, bechamel, pesto'
  ),
  safe: [
    ...pairs(
      'almond, soy, soya, oat, rice, coconut, cashew, hazelnut, hemp, pea, macadamia',
      'milk, yoghurt, yogurt, cream, cheese, butter, ice cream, milk yoghurt, milk yogurt'
    ),
    ...pairs(
      'peanut, almond, cashew, nut, seed, sunflower seed, pumpkin seed, hazelnut, pistachio, apple, cocoa, cacao, shea',
      'butter'
    ),
    ...list(
      'butter bean, butter lettuce, cream of tartar, almondmilk, soymilk, soyamilk, oatmilk, ricemilk, coconutmilk, cashewmilk, hempmilk'
    )
  ],
  qualifiers: list('dairy free, non dairy, vegan, plant based'),
  always: list('whey, casein'),
  stems: ['\\p{L}*milk\\p{L}*', '(?:cheese|buttercream)\\p{L}*']
}

const LACTOSE = extend(DAIRY, { terms: ['lactose'], qualifiers: ['lactose free'] })

const EGG: Rule = {
  terms: list(
    'egg, eggwhite, eggnog, mayonnaise, mayo, aioli, meringue, omelette, omelet, frittata, quiche, custard, hollandaise, albumen, brioche, french toast, pancake, waffle, crepe'
  ),
  safe: list('flax egg, chia egg'),
  qualifiers: list('egg free, vegan, plant based'),
  stems: ['egg(?!plant)\\p{L}*']
}

const WHEAT: Rule = {
  terms: list(
    'wheat, wholewheat, wholemeal, flour, bread, breadcrumb, pasta, spaghetti, penne, macaroni, fusilli, linguine, fettuccine, tagliatelle, lasagne, lasagna, ravioli, tortellini, rigatoni, vermicelli, soba, orzo, gnocchi, noodle, udon, ramen, couscous, semolina, durum, bulgur, spelt, farro, freekeh, kamut, einkorn, seitan, bagel, baguette, ciabatta, focaccia, sourdough, brioche, croissant, bun, roll, toast, sandwich, burger, wrap, tortilla, burrito, quesadilla, pita, pitta, naan, chapati, roti, flatbread, pizza, cracker, crouton, panko, pretzel, biscuit, cookie, cake, brownie, muffin, pancake, waffle, crepe, crumpet, scone, pastry, pie, doughnut, donut, dumpling, granola, muesli, cereal, soy sauce, teriyaki'
  ),
  safe: [
    ...list('lettuce wrap, rice paper wrap, corn tortilla, corn cake'),
    ...pairs('rice', 'cake, flour, noodle, pasta, cracker'),
    ...pairs(
      'almond, coconut, oat, corn, maize, chickpea, gram, buckwheat, potato, tapioca, cassava, quinoa',
      'flour'
    ),
    ...pairs('chickpea, lentil, corn', 'pasta')
  ],
  qualifiers: list('gluten free, wheat free'),
  always: list('wheat, wholewheat'),
  stems: ['(?:whole)?wheat\\p{L}*', '\\p{L}*bread\\p{L}*', '\\p{L}*burger\\p{L}*']
}

const GLUTEN = extend(WHEAT, {
  terms: list('gluten, barley, rye, malt, beer'),
  always: list('gluten, barley, rye, malt')
})

const SOY: Rule = {
  terms: list(
    'soy, soya, soybean, soymilk, tofu, tempeh, edamame, miso, tamari, natto, teriyaki, soy sauce'
  ),
  stems: ['soy\\p{L}*']
}

const FISH: Rule = {
  terms: list(
    'fish, salmon, tuna, cod, haddock, trout, mackerel, sardine, anchovy, herring, kipper, tilapia, basa, halibut, sea bass, seabass, bass, bream, snapper, mahi mahi, swordfish, pollock, hake, sole, plaice, flounder, carp, catfish, perch, pike, monkfish, barramundi, branzino, sprat, whitebait, eel, surimi, roe, caviar, worcestershire, caesar, sushi'
  ),
  // Shellfish is a separate allergy
  safe: list('shellfish, crayfish, crawfish, cuttlefish'),
  qualifiers: PLANT,
  stems: ['\\p{L}*fish\\p{L}*']
}

const SHELLFISH: Rule = {
  terms: list(
    'shellfish, seafood, shrimp, prawn, crab, lobster, crayfish, crawfish, langoustine, scampi, mussel, clam, oyster, scallop, squid, calamari, octopus, cuttlefish, krill, cockle, whelk'
  ),
  safe: list('oyster mushroom'),
  qualifiers: PLANT,
  stems: ['crab(?!apple)\\p{L}*']
}

const SESAME: Rule = {
  terms: list(
    'sesame, tahini, hummus, houmous, halva, halvah, zaatar, za atar, gomasio, baba ganoush, falafel'
  )
}

const MUSTARD: Rule = { terms: list('mustard, dijon, mayonnaise, mayo') }

const CELERY: Rule = { terms: list('celery, celeriac, stock, broth, bouillon') }

const FRUCTOSE: Rule = {
  terms: list(
    'fructose, honey, agave, apple, pear, mango, watermelon, cherry, date, fig, raisin, sultana, fruit, juice, jam, corn syrup'
  )
}

const HISTAMINE: Rule = {
  terms: list(
    'parmesan, cheddar, gouda, blue cheese, brie, camembert, yoghurt, yogurt, kefir, sauerkraut, kimchi, kombucha, miso, tempeh, soy sauce, vinegar, wine, beer, salami, ham, bacon, sausage, pepperoni, prosciutto, chorizo, tuna, mackerel, sardine, anchovy, smoked, tomato, spinach, eggplant, aubergine, avocado, strawberry, chocolate, cocoa'
  )
}

const NIGHTSHADE: Rule = {
  terms: list(
    'nightshade, tomato, potato, pepper, capsicum, chilli, chili, paprika, cayenne, jalapeno, eggplant, aubergine, goji, ketchup, salsa, marinara, harissa, sriracha'
  ),
  safe: list('sweet potato, black pepper, white pepper, sichuan pepper, salt and pepper')
}

const SULFITE: Rule = {
  terms: list(
    'sulfite, sulphite, wine, beer, cider, vinegar, raisin, sultana, dried fruit, dried apricot, molasses, pickle, sausage'
  )
}

const YEAST: Rule = {
  terms: list(
    'yeast, bread, bagel, bun, roll, toast, sandwich, pizza, brioche, sourdough, croissant, pita, pitta, naan, baguette, ciabatta, focaccia, crumpet, doughnut, donut, beer, wine, marmite, vegemite, soy sauce'
  ),
  safe: list('soda bread')
}

const LEGUME: Rule = {
  terms: list(
    'legume, bean, butterbean, soybean, lentil, chickpea, chick pea, pea, peanut, soy, soya, tofu, tempeh, edamame, hummus, houmous, miso, falafel, dal, dhal, lupin'
  ),
  safe: list('jelly bean, coffee bean, vanilla bean, cocoa bean')
}

const SWEETENER: Rule = {
  terms: list(
    'sweetener, aspartame, sucralose, saccharin, acesulfame, stevia, cyclamate, neotame, erythritol, xylitol, sorbitol, maltitol, diet soda, diet cola, diet drink, zero sugar, sugar free'
  ),
  safe: ['sweetener free']
}

const ALCOHOL: Rule = {
  terms: list(
    'alcohol, wine, beer, lager, ale, stout, cider, rum, vodka, whisky, whiskey, bourbon, gin, brandy, tequila, liqueur, champagne, prosecco, sherry, vermouth, sake, mirin, cocktail'
  ),
  safe: [
    ...list('ginger beer, ginger ale, root beer, wine vinegar, cider vinegar'),
    ...pairs('non alcoholic, alcohol free', 'beer, wine, cider, lager, ale, cocktail')
  ]
}

const CAFFEINE: Rule = {
  terms: list(
    'caffeine, caffeinated, coffee, espresso, latte, cappuccino, americano, mocha, matcha, tea, cola, energy drink, guarana, yerba mate'
  ),
  safe: [
    ...pairs('herbal, rooibos, peppermint, chamomile, mint, ginger', 'tea'),
    ...pairs('decaf, decaffeinated, caffeine free', 'coffee, espresso, latte, tea, cola')
  ]
}

const REFINED_SUGAR: Rule = {
  terms: list(
    'sugar, glucose, dextrose, sucrose, corn syrup, golden syrup, candy, sweets, jelly, gummy, gummies, jam, marmalade, soda, cola, lemonade, gel, sports drink, drink powder, chocolate, biscuit, cookie, doughnut, donut'
  ),
  safe: list('sugar snap pea, no added sugar')
}

const SEED_OIL: Rule = {
  terms: [
    ...pairs(
      'seed, vegetable, canola, rapeseed, sunflower, safflower, soybean, corn, grapeseed, cottonseed, rice bran, sesame',
      'oil'
    ),
    ...list('margarine, mayonnaise, mayo')
  ]
}

const PROCESSED: Rule = {
  terms: list(
    'processed, gel, protein bar, energy bar, sports drink, drink powder, protein powder, candy, sweets, gummy, gummies, chips, crisps, instant noodle, hot dog, deli meat, nugget, sausage, salami, ham, bacon, soda, margarine, ready meal'
  )
}

const SODA: Rule = {
  terms: list(
    'soda, cola, carbonated, sparkling, fizzy, lemonade, tonic water, soft drink, seltzer, ginger ale, ginger beer, energy drink'
  ),
  safe: list('baking soda, bicarbonate of soda, soda bread')
}

const PORK: Rule = {
  terms: list(
    'pork, ham, bacon, prosciutto, pancetta, guanciale, mortadella, salami, chorizo, pepperoni, sausage, hot dog, lard, gelatin, gelatine'
  ),
  safe: pairs('turkey, chicken, beef', 'bacon, sausage, ham, salami, chorizo, pepperoni, hot dog'),
  qualifiers: PLANT
}

const OTHER_RED_MEAT: Rule = {
  terms: list(
    'meat, beef, steak, lamb, veal, venison, bison, goat, mutton, meatball, mince, burger'
  ),
  safe: [
    ...pairs('turkey, chicken', 'burger, meatball, mince'),
    ...pairs('tuna, salmon, swordfish, cauliflower', 'steak'),
    ...pairs('goat, goats', 'cheese, milk, yoghurt, yogurt'),
    ...list('salmon burger, fish burger, bean burger, beef tomato, white meat')
  ],
  qualifiers: PLANT,
  stems: ['(?:ham|cheese|beef)burger\\p{L}*']
}

const RED_MEAT = [PORK, OTHER_RED_MEAT]

const POULTRY: Rule = { terms: list('chicken, turkey, duck, goose, poultry'), qualifiers: PLANT }

// Lists of rules are matched one by one, so a phrase that is safe for one kind of food ("salmon
// burger" is not red meat) cannot hide it from another.
const VEGETARIAN = [...RED_MEAT, POULTRY, FISH, SHELLFISH]

const VEGAN = [...VEGETARIAN, DAIRY, EGG, { terms: list('honey, collagen') }]

const OTHER_GRAIN: Rule = {
  terms: list('rice, oat, oatmeal, porridge, corn, maize, quinoa, millet, buckwheat')
}

const RULES: Record<string, Rule | Rule[]> = {
  // Allergies
  PEANUTS: PEANUT,
  TREE_NUTS: TREE_NUT,
  MILK: DAIRY,
  EGGS: EGG,
  WHEAT,
  SOY,
  FISH,
  SHELLFISH,
  SESAME,
  MUSTARD,
  CELERY,
  // Intolerances
  LACTOSE,
  FRUCTOSE,
  HISTAMINE,
  NIGHTSHADES: NIGHTSHADE,
  SULFITES: SULFITE,
  YEAST,
  LEGUMES: LEGUME,
  SWEETENERS: SWEETENER,
  // Lifestyle exclusions
  NO_ALCOHOL: ALCOHOL,
  NO_CAFFEINE: CAFFEINE,
  NO_REFINED_SUGAR: REFINED_SUGAR,
  NO_SEED_OILS: SEED_OIL,
  NO_PROCESSED_FOODS: PROCESSED,
  NO_SWEETENERS: SWEETENER,
  NO_SODA: SODA,
  NO_PORK: PORK,
  NO_RED_MEAT: RED_MEAT,
  // Dietary profile
  VEGAN,
  VEGETARIAN,
  GLUTEN_FREE: GLUTEN,
  DAIRY_FREE: DAIRY,
  LOW_FODMAP: [
    WHEAT,
    LACTOSE,
    {
      terms: list(
        'rye, barley, onion, garlic, honey, agave, apple, pear, mango, watermelon, bean, lentil, chickpea, cauliflower, mushroom, asparagus, cashew, pistachio'
      )
    }
  ],
  // Not screened: workout fueling needs carbs, and without them no meal can hit its target.
  KETO: { terms: [] },
  PALEO: [GLUTEN, OTHER_GRAIN, DAIRY, LEGUME, { terms: list('sugar') }],
  MEDITERRANEAN: { terms: [] },
  HALAL: [PORK, ALCOHOL],
  KOSHER: [PORK, SHELLFISH, { terms: list('catfish, eel') }]
}

/** Every constraint value with rules of its own. */
export const DIETARY_CONSTRAINT_VALUES = Object.keys(RULES)

/**
 * One food of up to three words with a "free from" label in parentheses. Longer or combined names
 * don't match, because the label may not cover all of it.
 */
const LABELLED_FOOD =
  /(?<=^|[,;|]\s*)(?!\S*\s*(?:with|and|plus|in|on|or|not)\b)((?:[\p{L}-]+\s+(?!(?:with|and|plus|in|on|or|not)\b)){0,2}[\p{L}-]+)\s*\(((?:gluten|wheat|dairy|lactose|egg|nut)[\s-]free)\)/giu

/** Lower case, no accents; punctuation becomes a `|` so phrases cannot match across it. */
function normalize(text: string): string {
  return (
    text
      // "Yogurt (lactose-free)" reads as "lactose-free Yogurt"
      .replace(LABELLED_FOOD, '$2 $1')
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[-_]/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' | ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

const wholeWord = (forms: string[]) => `(?<![\\p{L}\\p{N}])(?:${forms.join('|')})(?![\\p{L}\\p{N}])`

/** Alternation matching any of the phrases, longest first, with the last word singular or plural. */
function anyOf(phrases: string[]): string {
  const forms = [...phrases]
    .sort((a, b) => b.length - a.length)
    .map((phrase) =>
      phrase.endsWith('y') ? `${phrase.slice(0, -1)}(?:y|ys|ies)` : `${phrase}(?:es|s)?`
    )
  return wholeWord(forms)
}

function compile(rule: Rule): (text: string) => boolean {
  if (rule.terms.length === 0) return () => false

  const removals: RegExp[] = []
  if (rule.safe?.length) removals.push(new RegExp(anyOf(rule.safe), 'gu'))

  if (rule.qualifiers?.length) {
    const excusable = rule.terms.filter((term) => !rule.always?.includes(term))
    removals.push(
      new RegExp(
        `(?<!not )${anyOf(rule.qualifiers)} (?:(?:brown|white|whole|whole grain|greek|dark|plain|natural|vanilla|low fat|reduced fat|fat free|full fat|skim|skimmed|semi skimmed) )*(?:${anyOf(excusable)} ?)+`,
        'gu'
      )
    )
  }

  // "nut free", "dairy free"
  removals.push(new RegExp(`(?<!not )${anyOf(rule.terms)} free(?! range)`, 'gu'))

  const present = new RegExp(
    [anyOf(rule.terms), ...(rule.stems?.length ? [wholeWord(rule.stems)] : [])].join('|'),
    'u'
  )

  return (text) => present.test(removals.reduce((rest, safe) => rest.replace(safe, ' | '), text))
}

const MATCHERS = new Map(
  Object.entries(RULES).map(([value, rules]) => [value, [rules].flat().map(compile)])
)

/**
 * Whether any of the texts (a title, ingredient names) names a food that one of the saved
 * constraint values excludes.
 */
export function namesExcludedFood(texts: unknown[], values: string[]): boolean {
  const text = texts
    .filter((entry): entry is string => typeof entry === 'string')
    .map(normalize)
    .join(' | ')

  return values.some((value) => {
    const key = value
      .trim()
      .toUpperCase()
      .replace(/[\s-]+/g, '_')
    const matchers = MATCHERS.get(key)
    if (matchers) return matchers.some((matches) => matches(text))

    const literal = normalize(value)
    return literal.length >= 3 && text.includes(literal)
  })
}

const CONSTRAINT_FIELDS = [
  'dietaryProfile',
  'foodAllergies',
  'foodIntolerances',
  'lifestyleExclusions'
] as const

/** The saved values of every constraint field, as `namesExcludedFood` takes them. */
export function dietaryConstraintValues(settings: any): string[] {
  return CONSTRAINT_FIELDS.flatMap((field) => {
    const values: unknown = settings?.[field]
    return Array.isArray(values)
      ? values.filter(
          (value): value is string => typeof value === 'string' && value.trim().length > 0
        )
      : []
  })
}

/** Whether a meal's title or ingredients name an excluded food. */
export function mealNamesExcludedFood(meal: any, values: string[]): boolean {
  const ingredients = [meal?.ingredients, meal?.items].find(Array.isArray) || []

  return namesExcludedFood(
    [meal?.title, meal?.name, ...ingredients.map((i: any) => i?.item || i?.name)],
    values
  )
}

/**
 * Sets `namesExcludedFood` on a saved meal that no longer fits, and drops an out-of-date mark.
 * Nothing else about the meal changes.
 */
export function markExcludedMeal<T>(meal: T, values: string[]): T {
  if (!meal || typeof meal !== 'object') return meal

  const { namesExcludedFood: previous, ...rest } = meal as Record<string, unknown>
  if (mealNamesExcludedFood(meal, values)) return { ...rest, namesExcludedFood: true } as T
  return previous === undefined ? meal : (rest as T)
}
