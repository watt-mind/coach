import { describe, expect, it } from 'vitest'
import { namesExcludedFood } from '../../../../../server/utils/nutrition/dietary-constraints'

// One case per language (de es fr hu it ja nl ru zh) for each constraint, as words apart by `|`
const rejected: Record<string, string> = {
  PEANUTS:
    'Erdnüsse|crema de cacahuete|beurre de cacahuètes|földimogyoró|burro di arachidi|ピーナッツ|pindakaas|арахисовая паста|花生酱',
  TREE_NUTS:
    'Mandeln|20 g Walnüsse|Haselnusscreme|Nussmix|Pinienkerne|leche de almendras|noix de cajou|beurre d’amande|mandulatej|diót|crema di nocciole|noci|アーモンドミルク|くるみ|amandelmelk|walnoten|миндаль|грецкий орех|核桃|腰果',
  MILK: 'Vollmilch|Frischkäse|Sahne|queso|lait entier|crème fraîche|tejföl|sajt|latticini|burro|牛乳|チーズ|karnemelk|roomboter|молоко|творог|сыр|酸奶|黄油',
  EGGS: '2 Eier|Rührei|huevos|œufs|tojás|uova|卵|たまご|eieren|яйца|鸡蛋',
  WHEAT:
    'Vollkornbrot|Weizenmehl|Nudeln|pan integral|farine de blé|teljes kiőrlésű kenyér|pane|パン|うどん|volkorenbrood|хлеб|макароны|面条|全麦面包',
  GLUTEN_FREE:
    'Gerste|Roggenbrot|cebada|orge|árpagyöngy|segale|大麦|gerst|перловка|啤酒|Gluten|glutine',
  SOY: 'Sojamilch|leche de soja|soja|szójaszósz|soia|大豆|sojasaus|соевый соус|豆腐',
  FISH: 'Lachsfilet|atún|saumon|lazac|salmone|鮭|サーモン|zalm|лосось|三文鱼',
  SHELLFISH: 'Garnelen|gambas|crevettes|garnéla|gamberetti|エビ|garnalen|креветки|虾仁',
  SESAME: 'Sesamöl|sésamo|sésame|szezámmag|sesamo|ごま|sesamzaad|кунжут|芝麻',
  MUSTARD: 'Senf|mostaza|moutarde|mustár|senape|マスタード|mosterd|горчица|芥末',
  CELERY: 'Knollensellerie|apio|céleri|zeller|sedano|セロリ|selderij|сельдерей|芹菜',
  LACTOSE: 'Milch|leche|lait|tej|latte intero|牛乳|melk|молоко|牛奶|Laktose',
  FRUCTOSE: 'Apfelsaft|miel|pomme|alma|miele|はちみつ|appelsap|яблоко|蜂蜜',
  HISTAMINE: 'Tomatensauce|jamón|vinaigre|paradicsom|pomodori|トマト|zuurkool|помидоры|番茄',
  NIGHTSHADES:
    'Kartoffeln|pimiento|poivron|burgonya|melanzane|じゃがいも|aardappelen|картофель|土豆',
  SULFITES: 'Rotwein|vinagre|raisins secs|aszalt szilva|uvetta|ワイン|rozijnen|изюм|葡萄干',
  YEAST: 'Hefeteig|levadura|levure|élesztő|lievito|イースト|gist|дрожжи|酵母',
  LEGUMES: 'Kidneybohnen|lentejas|pois chiches|lencse|fagioli|枝豆|kikkererwten|чечевица|红豆',
  SWEETENERS:
    'Süßstoff|edulcorante|édulcorant|édesítőszer|dolcificante|人工甘味料|zoetstof|подсластитель|代糖',
  NO_SWEETENERS:
    'Aspartam|sucralosa|stévia|stevia|aspartame|アスパルテーム|aspartaam|аспартам|阿斯巴甜',
  NO_ALCOHOL: 'Weißwein|cerveza|bière|vörösbor|birra|ビール|wijn|вино|料酒',
  NO_CAFFEINE: 'Kaffee|café|thé vert|kávé|caffè|コーヒー|koffie|кофе|咖啡|绿茶',
  NO_REFINED_SUGAR: 'Zucker|azúcar|sucre|cukor|zucchero|砂糖|suiker|сахар|白糖|エナジージェル',
  NO_SEED_OILS:
    'Rapsöl|aceite de girasol|huile de colza|repceolaj|olio di semi|サラダ油|zonnebloemolie|подсолнечное масло|菜籽油',
  NO_PROCESSED_FOODS:
    'Proteinriegel|salchichas|saucisson|virsli|salsicce|ソーセージ|rookworst|колбаса|香肠',
  NO_SODA: 'Limonade|refresco|boisson gazeuse|üdítő|bibita gassata|炭酸水|frisdrank|газировка|汽水',
  NO_PORK: 'Schweinefilet|cerdo|porc|sertéskaraj|maiale|豚肉|varkenshaas|свинина|猪肉',
  NO_RED_MEAT: 'Rindfleisch|ternera|bœuf haché|marhahús|manzo|牛肉|rundvlees|говядина|羊肉',
  VEGETARIAN: 'Hähnchenbrust|pollo|poulet|csirkemell|tacchino|鶏肉|kipfilet|курица|鸡肉',
  VEGAN: 'Honig|queso|oeufs|méz|miele|はちみつ|kwark|сметана|蜂蜜',
  DAIRY_FREE: 'Joghurt|yogur|fromage blanc|túró|mozzarella|ヨーグルト|kaas|кефир|奶酪',
  LOW_FODMAP: 'Zwiebeln|ajo|oignon|fokhagyma|cipolla|にんにく|knoflook|чеснок|洋葱',
  PALEO: 'Reis|avena|riz|rizs|riso|ご飯|rijst|овсянка|米饭',
  HALAL: 'Speck|vino|vin rouge|bor|prosciutto|ベーコン|spek|бекон|培根',
  KOSHER: 'Schinken|anguila|crevettes|angolna|gamberi|うなぎ|paling|бекон|虾'
}

const accepted: Record<string, string> = {
  PEANUTS: 'Muskatnuss|Kokosmilch|ココナッツミルク|мускатный орех|肉豆蔻',
  TREE_NUTS:
    'Muskatnuss|Muskatnüsse|Kokosnuss|Butternusskürbis|Erdnüsse|noix de muscade|noix de coco|nuez moscada|noce moscata|szerecsendió|nootmuskaat|kokosnoot|ココナッツ|мускатный орех|肉豆蔻|椰子|Muscheln|coconut|nutmeg|butternut squash',
  MILK: 'Hafermilch|leche de coco|lait de soja|kókusztej|latte di mandorla|豆乳|ピーナッツバター|pindakaas|amandelmelk|кокосовое молоко|椰奶|牛油果|veganer Käse|vegane Sahne|queso vegano|fromage végétal|растительное молоко|植物性ミルク|Butternusskürbis|Room temperature water|сырые овощи|milchfreie Margarine|chocolate sin leche',
  LACTOSE:
    'laktosefreie Milch|Joghurt (laktosefrei)|leche sin lactosa|lait sans lactose|laktózmentes tej|latte senza lattosio|безлактозное молоко|无乳糖牛奶',
  EGGS: 'eiweißreiches Porridge|蛋白质|エッグプラント|Eintopf|Feierabend',
  WHEAT:
    'Buchweizen|Reismehl|Reisnudeln|glutenfreie Nudeln|Brot (glutenfrei)|pasta sin gluten|pâtes sans gluten|gluténmentes kenyér|pane senza glutine|グルテンフリーパン|荞麦|рисовая мука|безглютеновый хлеб|无麸质面包|pan seared salmon|フライパン|rizsliszt|trigo sarraceno|Vegetable broth|Deglaze the pan',
  GLUTEN_FREE: 'glutenfreies Brot|Reis|sin gluten|senza glutine|无麸质',
  FISH: 'Tintenfisch|сельдерей|鱿鱼|Halloumi',
  SHELLFISH: 'Austernpilze|oesterzwam|すいか|タコス',
  NIGHTSHADES: 'Süßkartoffel|patate douce|édesburgonya|черный перец|スイートポテト',
  NO_ALCOHOL:
    'Weintrauben|alkoholfreies Bier|cerveza sin alcohol|bière sans alcool|ノンアルコールビール',
  NO_CAFFEINE: 'Kräutertee|koffeinfreier Kaffee|café descafeinado|麦茶|デカフェコーヒー',
  NO_REFINED_SUGAR:
    'Joghurt ohne Zucker|yogur sin azúcar|zuckerfreier Sirup|无糖酸奶|Zuckerschoten',
  VEGETARIAN:
    'veganes Hackfleisch|salchichas veganas|植物性ハンバーグ|растительное мясо|果肉|肉桂|Hühnereier|Lemon rind',
  VEGAN: 'Haferflocken mit Beeren|arroz con verduras|rizs zöldségekkel|野菜カレー|西兰花'
}

const alsoRejected: Record<string, string> = {
  PEANUTS: "beurre d'arachide|burro d’arachidi|satésaus|mélange de noix|南京豆",
  TREE_NUTS: 'Maronen|Krokant|mazapán|marcipán|amaretti|扁桃仁|マロン|макадамия',
  MILK: 'Vanilleeis|Sauerrahm|helado|manchego|glace vanille|fagylalt|vajban|besciamella|カフェラテ|リコッタ|roomijs|брынза|масло|хлеб с маслом|冰淇淋|拿铁|vegetarischer Käse',
  EGGS: "pasta all'uovo|Eischnee|Pfannkuchen|claras|yema|gaufre|omlett|albumi|目玉焼き|scharreleieren|eidooier|mayonaise|желток|Egg yolks|高蛋白鸡蛋碗|Vegetarian omelette|vegetarisches Omelett|1 Ei Freiland|ei vrije uitloop",
  WHEAT:
    'Schnitzel|cuscús|salsa de soja|tarte|sauce soja|pirítós|nokedli|salsa di soia|天ぷら|グラハム粉|boterham|sojasaus|пицца|соевый соус|тост|生抽|方便面|phyllo',
  GLUTEN_FREE: 'parelgort|квас|押し麦|Cornflakes',
  SOY: 'Räuchertofu|ketjap|ポン酢|湯葉|老抽|豆瓣酱|hoisin',
  FISH: "Dorade|Heilbutt|lenguado|hareng|filet d'anchois|tőkehal|sogliola|アンチョビ|ぶり大根|ブリの照り焼き|zeebaars|палтус|селёдка|turbot",
  SHELLFISH:
    "Languste|bogavante|d'huîtres|palourdes|astice|イカと大根の煮物|いか|rivierkreeft|лангуст|花甲|surimi",
  SESAME: 'Tahin|tahina|セサミ|сезам|furikake',
  CELERY: 'Suppengrün|zöldségalaplé|soffritto|soepgroenten',
  VEGETARIAN: 'постная говядина|conejo|lapin|nyúl|ragù|ささみ|konijn|шашлык|牛腱|liver|kebab',
  HALAL: 'постная свинина|Kirschwasser|chicharrón|тушёнка|cognac',
  えび: 'えびチリ',
  花生: '花生酱'
}

const alsoAccepted: Record<string, string> = {
  TREE_NUTS: 'Genussreis|栗かぼちゃ',
  MILK: "There is room for a light meal|Reis|Eiswürfel|crema de arroz|crème de riz|Cream of rice|оливковое масло|масло оливковое|маслины|lait d'amande|beurre d'arachide|thé glacé|スプリングロール|エネルギーバー|乳化剂",
  EGGS: 'tortitas de arroz|高蛋白早餐|рисовые вафли|eifreie Nudeln',
  WHEAT:
    'tortilla de maíz|semoule de maïs|рисовые хлебцы|Pan-Asian Rice Bowl|パイナップル|ナンプラー|餅',
  SOY: 'Room-temperature water|おからだ',
  FISH: 'réserves basses|ブリーチーズ|Protein bar|carottes râpées',
  SHELLFISH: 'スイカ|やわらかに煮た大根|貝割れ大根|贝果|蟹味菇',
  LEGUMES: '土豆',
  PALEO: 'アップルスライス',
  NIGHTSHADES: 'バナナスムージー|compote de pommes',
  FRUCTOSE: 'バナナシェイク',
  SULFITES: 'uborka',
  HALAL: 'サワークリーム|サワードウブレッド|グラハム粉|ワインビネガー',
  VEGETARIAN: 'Fleischtomaten|鸡腿菇|vegetarische Wurst|Wild rice|グラム'
}

const cases = (table: Record<string, string>) =>
  Object.entries(table).flatMap(([value, names]) =>
    names
      .split('|')
      .filter(Boolean)
      .map((name) => [value, name])
  )

describe('namesExcludedFood in the app languages', () => {
  it.each([...cases(rejected), ...cases(alsoRejected)])('%s rejects %s', (value, name) => {
    expect(namesExcludedFood([name], [value!])).toBe(true)
  })

  it.each([...cases(accepted), ...cases(alsoAccepted)])('%s accepts %s', (value, name) => {
    expect(namesExcludedFood([name], [value!])).toBe(false)
  })

  it('does not take a Dutch slice of bread for dairy', () => {
    expect(namesExcludedFood(['boterham', 'boterhammen met jam'], ['MILK'])).toBe(false)
    expect(namesExcludedFood(['boterham met kaas'], ['MILK'])).toBe(true)
  })

  it.each([
    ['MILK', 'nicht veganer Käse'],
    ['WHEAT', 'glutenfreie Weizenstärke'],
    ['MILK', 'veganer Joghurt mit Sahne'],
    ['WHEAT', 'Brot mit Hummus (glutenfrei)']
  ])('%s still rejects %s', (value, name) => {
    expect(namesExcludedFood([name], [value])).toBe(true)
  })
})
