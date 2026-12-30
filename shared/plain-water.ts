const PLAIN_WATER = new RegExp(
  `^(?:(?:a )?(?:glass|bottle|cup) of )?(?:(?:plain|still|sparkling|tap|mineral|drinking|cold|warm|hot) )*(?:${[
    'water',
    '(?:(?:leitungs|mineral|sprudel|trink|tafel)|stilles )?wasser',
    'agua(?: (?:mineral|con gas|sin gas|del grifo))?',
    'água(?: (?:mineral|com gás|sem gás))?',
    'eau(?: (?:plate|gazeuse|minérale|du robinet))?',
    'acqua(?: (?:naturale|frizzante|minerale|del rubinetto))?',
    '(?:(?:ásvány|csap|szóda)?víz)',
    '(?:kraan|spa |bruisend )?water',
    '(?:минеральная |питьевая )?вода',
    'お?水',
    '矿泉水',
    '白开水'
  ].join('|')})$`,
  'u'
)

/** Whether a name says nothing but water: "Coconut water" or "Water melon" are something else. */
export function namesPlainWater(text: string): boolean {
  const name = text
    .normalize('NFC')
    .toLowerCase()
    // The athlete's own meal slot, and an amount beside the name
    .replace(/^\s*\[[^\]]*\]/, '')
    .replace(/\d+(?:[.,]\d+)?\s*(?:ml|cl|dl|l|oz)(?![\p{L}])(?: of)?/gu, '')
    // Other words in brackets can name what is in the water
    .replace(/\(\s*\)/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  return PLAIN_WATER.test(name)
}
