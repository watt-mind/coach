/**
 * Screens meal text against the athlete's saved allergies, intolerances, exclusions and diet.
 *
 * Every value the nutrition settings page offers maps to ingredient terms, matched on whole words
 * in singular and plural. Missing a food is worse than rejecting a safe one, so the lists lean
 * towards rejecting. Other (free-text) values keep a literal match. The terms of the other app
 * languages are in `dietary-terms.ts`; all languages are screened together.
 */

import * as t from './dietary-terms'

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
  /** The food in other languages. */
  local?: t.LocalTerms[]
  /** "Free from" and "vegan" labels of other languages. */
  labels?: t.Label[]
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
    stems: [...(base.stems || []), ...(extra.stems || [])],
    local: [...(base.local || []), ...(extra.local || [])],
    labels: [...(base.labels || []), ...(extra.labels || [])]
  }
}

const PLANT = list('vegan, plant based, veggie, vegetarian, meatless, meat free')

const PEANUT: Rule = {
  local: [t.PEANUT_TERMS],
  terms: list(
    'peanut, groundnut, ground nut, monkey nut, nut, nut butter, peanutbutter, satay, trail mix, pad thai, gado gado, kung pao'
  ),
  safe: list('pine nut, brazil nut, tiger nut'),
  stems: ['peanut\\p{L}*']
}

const TREE_NUT: Rule = {
  local: [t.TREE_NUT_TERMS],
  labels: [t.NUT_FREE_LABELS],
  terms: list(
    'nut, tree nut, almond, almondmilk, walnut, cashew, pecan, pistachio, hazelnut, macadamia, chestnut, marzipan, praline, nutella, gianduja, nougat, frangipane, pesto, trail mix, granola, muesli, baklava, amaretto, amaretti, korma, bakewell'
  ),
  safe: list('water chestnut, tiger nut'),
  qualifiers: ['nut free'],
  stems: ['(?:almond|cashew|hazelnut|walnut|pistachio|pecan|macadamia)\\p{L}*'],
  always: list(
    'nut, tree nut, almond, almondmilk, walnut, cashew, pecan, pistachio, hazelnut, macadamia, chestnut, marzipan, praline, nutella, gianduja, nougat, frangipane'
  )
}

const DAIRY: Rule = {
  local: [t.DAIRY_TERMS],
  labels: [t.DAIRY_FREE_LABELS, t.PLANT_LABELS],
  terms: list(
    'milk, dairy, butter, buttermilk, cream, cheese, cheesecake, yoghurt, yogurt, yoghourt, whey, casein, ghee, curd, kefir, milkshake, parmesan, mozzarella, cheddar, feta, ricotta, halloumi, mascarpone, paneer, quark, skyr, labneh, gouda, brie, camembert, pecorino, gruyere, emmental, provolone, burrata, fromage, queso, custard, pudding, gelato, creme fraiche, latte, cappuccino, white chocolate, tzatziki, raita, alfredo, bechamel, pesto, roquefort, stilton, gorgonzola, manchego, comte, raclette, havarti, taleggio, fontina, panna cotta, tiramisu, half and half, lassi, ghi'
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
      'butter bean, butter lettuce, cream of tartar, cream of rice, cream of wheat, almondmilk, soymilk, soyamilk, oatmilk, ricemilk, coconutmilk, cashewmilk, hempmilk'
    )
  ],
  qualifiers: list('dairy free, non dairy, vegan, plant based'),
  always: list('whey, casein'),
  stems: ['\\p{L}*milk\\p{L}*', '(?:cheese|buttercream)\\p{L}*']
}

const LACTOSE = extend(DAIRY, {
  terms: ['lactose'],
  qualifiers: ['lactose free'],
  local: [t.LACTOSE_TERMS],
  labels: [t.LACTOSE_FREE_LABELS]
})

const EGG: Rule = {
  local: [t.EGG_TERMS],
  labels: [t.EGG_FREE_LABELS, t.PLANT_LABELS],
  terms: list(
    'egg, eggwhite, eggnog, mayonnaise, mayo, aioli, meringue, omelette, omelet, frittata, quiche, custard, hollandaise, albumen, brioche, french toast, pancake, waffle, crepe, yolk, shakshuka, carbonara, tamagoyaki, pavlova, souffle, tiramisu, tartar sauce, bearnaise, remoulade'
  ),
  safe: list('flax egg, chia egg'),
  qualifiers: list('egg free, vegan, plant based'),
  stems: ['egg(?!plant)\\p{L}*']
}

const WHEAT: Rule = {
  local: [t.WHEAT_TERMS],
  labels: [t.GLUTEN_FREE_LABELS],
  terms: list(
    'wheat, wholewheat, wholemeal, flour, bread, breadcrumb, pasta, spaghetti, penne, macaroni, fusilli, linguine, fettuccine, tagliatelle, lasagne, lasagna, ravioli, tortellini, rigatoni, vermicelli, soba, orzo, gnocchi, noodle, udon, ramen, couscous, semolina, durum, bulgur, spelt, farro, freekeh, kamut, einkorn, seitan, bagel, baguette, ciabatta, focaccia, sourdough, brioche, croissant, bun, roll, toast, sandwich, burger, wrap, tortilla, burrito, quesadilla, pita, pitta, naan, chapati, roti, flatbread, pizza, cracker, crouton, panko, pretzel, biscuit, cookie, cake, brownie, muffin, pancake, waffle, crepe, crumpet, scone, pastry, pie, doughnut, donut, dumpling, granola, muesli, cereal, soy sauce, teriyaki, hoisin, ponzu, shoyu, filo, phyllo, tabbouleh, tempura, wonton, gyoza, samosa, empanada, strudel, triticale, farfalle, conchiglie, pappardelle, cannelloni, bucatini'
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
  terms: list('gluten, barley, rye, malt, beer, cornflake, corn flake'),
  always: list('gluten, barley, rye, malt'),
  local: [t.GLUTEN_TERMS]
})

const SOY: Rule = {
  local: [t.SOY_TERMS],
  labels: [t.SOY_FREE_LABELS],
  terms: list(
    'soy, soya, soybean, soymilk, tofu, tempeh, edamame, miso, tamari, natto, teriyaki, soy sauce, hoisin, ponzu, shoyu, okara, tvp, textured vegetable protein'
  ),
  stems: ['soy\\p{L}*']
}

const FISH: Rule = {
  local: [t.FISH_TERMS],
  labels: [t.PLANT_LABELS, t.VEGETARIAN_LABELS],
  terms: list(
    'fish, salmon, tuna, cod, haddock, trout, mackerel, sardine, anchovy, herring, kipper, tilapia, basa, halibut, sea bass, seabass, bass, bream, snapper, mahi mahi, swordfish, pollock, hake, sole, plaice, flounder, carp, catfish, perch, pike, monkfish, barramundi, branzino, sprat, whitebait, eel, surimi, roe, caviar, worcestershire, caesar, sushi, sashimi, lox, gravlax, bonito, unagi, ikura, dashi, nam pla, bouillabaisse, ceviche, poke bowl, arctic char, turbot, pilchard, pollack, hoki, grouper, sturgeon, whiting, marlin, mullet, taramasalata'
  ),
  // Shellfish is a separate allergy
  safe: list('shellfish, crayfish, crawfish, cuttlefish'),
  qualifiers: PLANT,
  stems: ['\\p{L}*fish\\p{L}*']
}

const SHELLFISH: Rule = {
  local: [t.SHELLFISH_TERMS],
  labels: [t.PLANT_LABELS, t.VEGETARIAN_LABELS],
  terms: list(
    'shellfish, seafood, shrimp, prawn, crab, lobster, crayfish, crawfish, langoustine, scampi, mussel, clam, oyster, scallop, squid, calamari, octopus, cuttlefish, krill, cockle, whelk, surimi, abalone, conch, periwinkle, cioppino, bouillabaisse, paella, bisque, ebi, xo sauce'
  ),
  safe: list('oyster mushroom'),
  qualifiers: PLANT,
  stems: ['crab(?!apple)\\p{L}*']
}

const SESAME: Rule = {
  local: [t.SESAME_TERMS],
  terms: list(
    'sesame, tahini, hummus, houmous, halva, halvah, zaatar, za atar, gomasio, baba ganoush, falafel, furikake, dukkah, benne seed'
  )
}

const MUSTARD: Rule = {
  local: [t.MUSTARD_TERMS],
  terms: list('mustard, dijon, mayonnaise, mayo, remoulade, piccalilli')
}

const CELERY: Rule = {
  local: [t.CELERY_TERMS],
  terms: list('celery, celeriac, stock, broth, bouillon, mirepoix')
}

const FRUCTOSE: Rule = {
  local: [t.FRUCTOSE_TERMS],
  terms: list(
    'fructose, honey, agave, apple, pear, mango, watermelon, cherry, date, fig, raisin, sultana, fruit, juice, jam, corn syrup'
  )
}

const HISTAMINE: Rule = {
  local: [t.HISTAMINE_TERMS],
  terms: list(
    'parmesan, cheddar, gouda, blue cheese, brie, camembert, yoghurt, yogurt, kefir, sauerkraut, kimchi, kombucha, miso, tempeh, soy sauce, vinegar, wine, beer, salami, ham, bacon, sausage, pepperoni, prosciutto, chorizo, tuna, mackerel, sardine, anchovy, smoked, tomato, spinach, eggplant, aubergine, avocado, strawberry, chocolate, cocoa'
  )
}

const NIGHTSHADE: Rule = {
  local: [t.NIGHTSHADE_TERMS],
  terms: list(
    'nightshade, tomato, potato, pepper, capsicum, chilli, chili, paprika, cayenne, jalapeno, eggplant, aubergine, goji, ketchup, salsa, marinara, harissa, sriracha'
  ),
  safe: list('sweet potato, black pepper, white pepper, sichuan pepper, salt and pepper')
}

const SULFITE: Rule = {
  local: [t.SULFITE_TERMS],
  terms: list(
    'sulfite, sulphite, wine, beer, cider, vinegar, raisin, sultana, dried fruit, dried apricot, molasses, pickle, sausage'
  )
}

const YEAST: Rule = {
  local: [t.YEAST_TERMS],
  terms: list(
    'yeast, bread, bagel, bun, roll, toast, sandwich, pizza, brioche, sourdough, croissant, pita, pitta, naan, baguette, ciabatta, focaccia, crumpet, doughnut, donut, beer, wine, marmite, vegemite, soy sauce'
  ),
  safe: list('soda bread')
}

const LEGUME: Rule = {
  local: [t.LEGUME_TERMS],
  terms: list(
    'legume, bean, butterbean, soybean, lentil, chickpea, chick pea, pea, peanut, soy, soya, tofu, tempeh, edamame, hummus, houmous, miso, falafel, dal, dhal, lupin'
  ),
  safe: list('jelly bean, coffee bean, vanilla bean, cocoa bean')
}

const SWEETENER: Rule = {
  local: [t.SWEETENER_TERMS],
  terms: list(
    'sweetener, aspartame, sucralose, saccharin, acesulfame, stevia, cyclamate, neotame, erythritol, xylitol, sorbitol, maltitol, diet soda, diet cola, diet drink, zero sugar, sugar free'
  ),
  safe: ['sweetener free']
}

const ALCOHOL: Rule = {
  local: [t.ALCOHOL_TERMS],
  labels: [t.ALCOHOL_FREE_LABELS],
  terms: list(
    'alcohol, wine, beer, lager, ale, stout, cider, rum, vodka, whisky, whiskey, bourbon, gin, brandy, tequila, liqueur, champagne, prosecco, sherry, vermouth, sake, mirin, cocktail, cognac, schnapps, kirsch, kahlua, baileys, amaretto, limoncello, grappa, soju, calvados, sangria'
  ),
  safe: [
    ...list('ginger beer, ginger ale, root beer, wine vinegar, cider vinegar'),
    ...pairs('non alcoholic, alcohol free', 'beer, wine, cider, lager, ale, cocktail')
  ]
}

const CAFFEINE: Rule = {
  local: [t.CAFFEINE_TERMS],
  labels: [t.CAFFEINE_FREE_LABELS],
  terms: list(
    'caffeine, caffeinated, coffee, espresso, latte, cappuccino, americano, mocha, matcha, tea, cola, energy drink, guarana, yerba mate'
  ),
  safe: [
    ...pairs('herbal, rooibos, peppermint, chamomile, mint, ginger', 'tea'),
    ...pairs('decaf, decaffeinated, caffeine free', 'coffee, espresso, latte, tea, cola')
  ]
}

const REFINED_SUGAR: Rule = {
  local: [t.SUGAR_TERMS],
  labels: [t.SUGAR_FREE_LABELS],
  terms: list(
    'sugar, glucose, dextrose, sucrose, corn syrup, golden syrup, candy, sweets, jelly, gummy, gummies, jam, marmalade, soda, cola, lemonade, gel, sports drink, drink powder, chocolate, biscuit, cookie, doughnut, donut'
  ),
  safe: list('sugar snap pea, no added sugar')
}

const SEED_OIL: Rule = {
  local: [t.SEED_OIL_TERMS],
  terms: [
    ...pairs(
      'seed, vegetable, canola, rapeseed, sunflower, safflower, soybean, corn, grapeseed, cottonseed, rice bran, sesame',
      'oil'
    ),
    ...list('margarine, mayonnaise, mayo')
  ]
}

const PROCESSED: Rule = {
  local: [t.PROCESSED_TERMS],
  terms: list(
    'processed, gel, protein bar, energy bar, sports drink, drink powder, protein powder, candy, sweets, gummy, gummies, chips, crisps, instant noodle, hot dog, deli meat, nugget, sausage, salami, ham, bacon, soda, margarine, ready meal'
  )
}

const SODA: Rule = {
  local: [t.SODA_TERMS],
  terms: list(
    'soda, cola, carbonated, sparkling, fizzy, lemonade, tonic water, soft drink, seltzer, ginger ale, ginger beer, energy drink'
  ),
  safe: list('baking soda, bicarbonate of soda, soda bread')
}

const PORK: Rule = {
  local: [t.PORK_TERMS],
  labels: [t.PLANT_LABELS, t.VEGETARIAN_LABELS],
  terms: list(
    'pork, ham, bacon, prosciutto, pancetta, guanciale, mortadella, salami, chorizo, pepperoni, sausage, hot dog, lard, lardo, lardon, gammon, nduja, soppressata, frankfurter, carbonara, gelatin, gelatine'
  ),
  safe: pairs('turkey, chicken, beef', 'bacon, sausage, ham, salami, chorizo, pepperoni, hot dog'),
  qualifiers: PLANT
}

const OTHER_RED_MEAT: Rule = {
  local: [t.RED_MEAT_TERMS],
  labels: [t.PLANT_LABELS, t.VEGETARIAN_LABELS],
  terms: list(
    'meat, beef, steak, lamb, veal, venison, bison, goat, mutton, meatball, meatloaf, mince, burger, sirloin, brisket, ribeye, rib eye, tenderloin, filet mignon, rib, oxtail, jerky, kebab, gyros, doner, pastrami, bresaola, rabbit, liver, haggis, bone broth, bolognese'
  ),
  safe: [
    ...pairs(
      'turkey, chicken',
      'burger, meatball, meatloaf, mince, tenderloin, jerky, kebab, liver'
    ),
    ...pairs('lentil, mushroom, soy', 'bolognese'),
    ...pairs('tuna, salmon, swordfish, cauliflower', 'steak'),
    ...pairs('goat, goats', 'cheese, milk, yoghurt, yogurt'),
    ...list(
      'salmon burger, fish burger, bean burger, beef tomato, white meat, celery rib, pork tenderloin, pork rib'
    )
  ],
  qualifiers: PLANT,
  stems: ['(?:ham|cheese|beef)burger\\p{L}*']
}

const RED_MEAT = [PORK, OTHER_RED_MEAT]

const POULTRY: Rule = {
  local: [t.POULTRY_TERMS],
  labels: [t.PLANT_LABELS, t.VEGETARIAN_LABELS],
  terms: list('chicken, turkey, duck, goose, poultry, quail, pheasant, foie gras'),
  safe: list('chicken egg, duck egg, quail egg'),
  qualifiers: PLANT
}

// Lists of rules are matched one by one, so a phrase that is safe for one kind of food ("salmon
// burger" is not red meat) cannot hide it from another.
const VEGETARIAN = [...RED_MEAT, POULTRY, FISH, SHELLFISH]

const VEGAN = [
  ...VEGETARIAN,
  DAIRY,
  EGG,
  { terms: list('honey, collagen'), local: [t.HONEY_TERMS] }
]

const OTHER_GRAIN: Rule = {
  local: [t.OTHER_GRAIN_TERMS],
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
      ),
      local: [t.FODMAP_TERMS]
    }
  ],
  // Not screened: workout fueling needs carbs, and without them no meal can hit its target.
  KETO: { terms: [] },
  PALEO: [
    GLUTEN,
    OTHER_GRAIN,
    DAIRY,
    LEGUME,
    { terms: list('sugar'), local: [t.PALEO_SUGAR_TERMS], labels: [t.SUGAR_FREE_LABELS] }
  ],
  MEDITERRANEAN: { terms: [] },
  HALAL: [PORK, ALCOHOL],
  KOSHER: [PORK, SHELLFISH, { terms: list('catfish, eel'), local: [t.EEL_TERMS] }]
}

/** Every constraint value with rules of its own. */
export const DIETARY_CONSTRAINT_VALUES = Object.keys(RULES)

const stripAccents = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    // Puts back the marks of other scripts, such as the voicing of Japanese kana
    .normalize('NFC')

/** The entries of comma separated lists of `dietary-terms.ts`, as regular expressions. */
const fragments = (...lists: (string | undefined)[]) =>
  lists.flatMap((entries) =>
    entries
      ? list(stripAccents(entries))
          .filter(Boolean)
          .map((entry) => entry.replace(/\*/g, '\\p{L}*'))
      : []
  )

const ALL_LABELS = Object.values(t).filter(
  (entry): entry is t.Label => 'before' in entry || 'after' in entry
)

const labelPattern = (side: 'before' | 'after') =>
  fragments(...ALL_LABELS.map((label) => label[side]))
    .sort((a, b) => b.length - a.length)
    .join('|')

const CONNECTORS = 'with|and|plus|in|on|or|not|mit|und|avec|et|con|y|e|met|en|és|с|и'
const FOOD_WORDS = `(?<=^|[,;|]\\s*)(?!\\S*\\s*(?:${stripAccents(CONNECTORS)})(?![\\p{L}]))((?:[\\p{L}-]+\\s+(?!(?:${stripAccents(CONNECTORS)})(?![\\p{L}]))){0,2}[\\p{L}-]+)\\s*`

/**
 * One food of up to three words with a "free from" label in parentheses. Longer or combined names
 * don't match, because the label may not cover all of it.
 */
const labelledFood = (label: string) => new RegExp(`${FOOD_WORDS}\\(\\s*(${label})\\s*\\)`, 'giu')

const LABELLED_BEFORE = labelledFood(
  `(?:gluten|wheat|dairy|lactose|egg|nut)[\\s-]free|${labelPattern('before')}`
)
const LABELLED_AFTER = labelledFood(labelPattern('after'))

/** Lower case, no accents; punctuation becomes a `|` so phrases cannot match across it. */
function normalize(text: string): string {
  return (
    stripAccents(text.normalize('NFKC'))
      // "Yogurt (lactose-free)" reads as "lactose-free Yogurt"
      .replace(LABELLED_BEFORE, '$2 $1')
      .replace(LABELLED_AFTER, '$1 $2')
      .toLowerCase()
      .replace(/œ/g, 'oe')
      // French and Italian elisions: "beurre d'arachide", "pasta all'uovo"
      .replace(/(?<!\p{L})(l|d|un|all|dell|nell|sull|dall|coll)['’`´ʼ](?=\p{L})/gu, '$1 ')
      .replace(/['’`´ʼ]/g, '')
      .replace(/&/g, ' and ')
      .replace(/[-_]/g, ' ')
      .replace(/[^\p{L}\p{N}\s]/gu, ' | ')
      .replace(/\s+/g, ' ')
      .trim()
  )
}

const wholeWord = (forms: string[]) => `(?<![\\p{L}\\p{N}])(?:${forms.join('|')})(?![\\p{L}\\p{N}])`

const longestFirst = (entries: string[]) => [...entries].sort((a, b) => b.length - a.length)

/** The phrases with the last word singular or plural. */
const englishForms = (phrases: string[]) =>
  longestFirst(phrases).map((phrase) =>
    phrase.endsWith('y') ? `${phrase.slice(0, -1)}(?:y|ys|ies)` : `${phrase}(?:es|s)?`
  )

/** Alternation matching any of the phrases, longest first, with the last word singular or plural. */
const anyOf = (phrases: string[]) => wholeWord(englishForms(phrases))

const NOT_NEGATED = '(?<!(?:not|nicht|non|no|pas|niet|nem|не) )'

const MODIFIERS =
  '(?:(?:brown|white|whole|whole grain|greek|dark|plain|natural|vanilla|low fat|reduced fat|fat free|full fat|skim|skimmed|semi skimmed) )*'

function compile(rule: Rule): (text: string) => boolean {
  const local = rule.local || []
  const words = fragments(...local.map((entry) => entry.words))
  const always = fragments(...local.map((entry) => entry.always))
  const cjk = fragments(...local.map((entry) => entry.cjk))
  if (rule.terms.length + words.length + cjk.length === 0) return () => false

  const labels = rule.labels || []
  const before = fragments(...labels.map((label) => label.before))
  const after = fragments(...labels.map((label) => label.after))
  const cjkLabels = fragments(...labels.map((label) => label.cjk))

  const removals: RegExp[] = []
  const remove = (pattern: string) => removals.push(new RegExp(pattern, 'gu'))

  if (rule.safe?.length) remove(anyOf(rule.safe))
  const localSafe = fragments(...local.map((entry) => entry.safe))
  if (localSafe.length) remove(wholeWord(longestFirst(localSafe)))
  const cjkSafe = fragments(...local.map((entry) => entry.cjkSafe))
  if (cjkSafe.length) remove(longestFirst(cjkSafe).join('|'))

  const excusable = rule.terms.filter((term) => !rule.always?.includes(term))
  const excused = [...words, ...(excusable.length ? englishForms(excusable) : [])]
  const qualifiers = [
    ...(rule.qualifiers?.length ? englishForms(rule.qualifiers) : []),
    ...longestFirst(before)
  ]
  if (excused.length) {
    const food = wholeWord(excused)
    if (qualifiers.length) {
      remove(`${NOT_NEGATED}${wholeWord(qualifiers)} ${MODIFIERS}(?:${food} ?)+`)
    }
    if (after.length) remove(`${food} ${NOT_NEGATED}${wholeWord(longestFirst(after))}`)
  }
  if (cjkLabels.length) {
    const label = `(?<![非不含])(?:${longestFirst(cjkLabels).join('|')})`
    if (cjk.length) remove(`${label}[的の]?(?:${longestFirst(cjk).join('|')})`)
    remove(label)
  }
  if (after.length) remove(`${NOT_NEGATED}${wholeWord(longestFirst(after))}`)
  if (before.length) remove(wholeWord(longestFirst(before)))

  // "nut free", "dairy free"
  if (rule.terms.length) remove(`(?<!not )${anyOf(rule.terms)} free(?! range)`)

  const whole = [
    ...(rule.terms.length ? englishForms(rule.terms) : []),
    ...(rule.stems || []),
    ...words,
    ...always
  ]
  const present = new RegExp([...(whole.length ? [wholeWord(whole)] : []), ...cjk].join('|'), 'u')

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
    // One Japanese or Chinese character can be a whole food
    const long =
      literal.length >= 3 || /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(literal)
    return long && text.includes(literal)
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
