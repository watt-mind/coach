/**
 * The food terms of the app's other languages (de, es, fr, hu, it, ja, nl, ru, zh), used by
 * `dietary-constraints.ts`. Lists are comma separated, lower case and written with accents.
 *
 * - `words` and `safe` match whole words. `*` stands for any letters, so that endings and compound
 *   words are found. Alternatives go in a group: `tonno|tonni` is written `tonn(?:o|i)`.
 * - `cjk` and `cjkSafe` match anywhere, because Japanese and Chinese have no spaces.
 * - `safe` and `cjkSafe` contain a term but are something else.
 * - `always` words stay rejected next to a "free from" or "vegan" label.
 *
 * Missing a food is worse than rejecting a safe one.
 */

export interface LocalTerms {
  words?: string
  always?: string
  safe?: string
  cjk?: string
  cjkSafe?: string
}

/** A "free from" or "vegan" label: `before` precedes the food it describes, `after` follows it. */
export interface Label {
  before?: string
  after?: string
  cjk?: string
}

export const PEANUT_TERMS: LocalTerms = {
  words: `erdnuss*, erdnüss*, erdnuß*, nuss, nüsse, nussmix, nussmischung, studentenfutter,
    pinda*, noten, notenmix,
    cacahuète*, cacahouète*, arachide*, fruits à coque,
    cacahuete*, cacahuate*, maní, frutos secos,
    arachid(?:e|i), noccioline, nocciolina, frutta a guscio,
    *mogyoró*, olajos mag*,
    арахис*, орех*, орешк*,
    nuss(?:mus|riegel|butter|creme|kerne)*, satésaus*, satésoße*, saté, sateh*, maníes,
    mélange de noix, noix mélangées, (?:surtido|mezcla|mix) de nueces, frutta secca,
    (?:mix di noci|noci miste), dió mix, *pindakaas*, noten(?:pasta|reep)*`,
  safe: `орех* мускатн*, мускатн* орех*, кедров* орех*, кокосов* орех*`,
  cjk: `花生, 坚果, 堅果, 果仁, ピーナッツ, ピーナツ, 落花生, ナッツ, 沙爹, サテ,
    南京豆, 沙茶`,
  cjkSafe: `ココナッツ, ドーナッツ, バターナッツ, サテン`
}

export const TREE_NUT_TERMS: LocalTerms = {
  always: `(?!muskat|kokos|erd|butter|wasser|tiger|genuss|genuß)*nuss*,
    (?!muskat|kokos|erd|butter|wasser|tiger|genuss)*nüss*,
    (?!muskat|kokos|erd|butter|wasser|tiger|genuss|genuß)*nuß*,
    mandel*, *mandeln, pistazie*, pinienkern*, maroni, esskastanie*, edelkastanie*, studentenfutter,
    (?!nootmuskaat|muskaat|muskaatnoot|kokos|aard|grond|pinda|genoten)*noot,
    (?!muskaat|kokos|aard|grond|pinda|genoten)*noten, noten*, nootjes, *nootjes,
    amandel*, *amandel*, hazelno*, *pasta van noten, pistache*, kastanje(?!champignon)*, pijnboompit*,
    amande*, noix, noisette*, cajou, pistache*, pécan, châtaigne*, marron,
    marrons, pignon*, praliné, fruits à coque,
    almendra*, nuez, nueces, avellana*, anacardo*, pistacho*, pacana*, castaña*, piñón, piñones,
    frutos secos, marañón, turrón,
    mandorl*, noce, noci, nocciol(?:a|e|ina|ine), pistacchi*, anacardi*, pinoli, castagn*,
    frutta a guscio, frutta secca, torrone,
    mandula*, dió, diót, dióval, diós*, dióféle*, diókrém*, paradió*, kesudió*, pekándió*,
    (?!földi)*mogyoró*, pisztácia*, kesu*, gesztenye*, olajos mag*,
    миндал*, орех*, орешк*, грецк*, фундук*, кешью, фисташ*, пекан*, каштан*, марципан*, пралине,
    maronen(?!pilz|röhr)*, kastanien*, krokant*, mazapán*, pralin, massepain*, makadámdió*,
    brazildió*, marcipán*, dióolaj*, marzapane, gianduia, marsepein*, макадами*, *pistazien*,
    *cashew*`,
  safe: `noix de coco, noix de muscade, noix muscade, noix de saint jacques, noix de st jacques,
    nuez moscada, noce moscata, noc(?:e|i) di cocco,
    мускатн* орех*, орех* мускатн*, кокосов* орех*, орех* кокосов*, земляно* орех*`,
  cjk: `坚果, 堅果, 果仁, 杏仁, 核桃, 胡桃, 腰果, 开心果, 開心果, 榛, 夏威夷果, 碧根果, 栗, 松子,
    巴旦木, ナッツ, アーモンド, くるみ, クルミ, カシュー, ピスタチオ, ヘーゼル, マカダミア,
    ペカン, ピーカン, 松の実, 木の実, マジパン, プラリネ,
    マロン, ジェノベーゼ, 扁桃仁, 松仁, 鲍鱼果, 鮑魚果`,
  cjkSafe: `ピーナッツ, ココナッツ, ドーナッツ, バターナッツ, 落花生,
    栗かぼちゃ, 栗米, 栗南瓜`,
  words: `baklawa*, пахлав*, баклав*, amarett(?:o|i)`
}

export const DAIRY_TERMS: LocalTerms = {
  words: `*milch*, *käse*, *sahne*, rahm*, *joghurt*, *jogurt*, *quark*, *schmand, butter(?!nut|nuss|nuß|fl|bohne|bean)*,
    (?!erdnuss|erdnuß|mandel|nuss|nuß|cashew|kakao|shea|apfel)*butter, laktose*,
    *melk*, *kaas, *kaas(?:saus|plakken|blokjes)*, kazen, room, roomkaas, roomboter, roomsaus,
    slagroom, kookroom, *boter, boter(?!ham)*, boterham*, kwark, vla, wei, zuivel*,
    lait, laits, laitier*, laitage*, petit lait, crème*, beurre*, yaourt*, emmental*,
    leche*, lácteo*, queso*, nata, mantequilla*, yogur*, crema*, requesón, cuajada, natilla*,
    latticin*, formagg*, burro, panna, grana padano, parmigiano, stracchino, gorgonzola,
    tej*, *tej, *sajt*, vaj, vajat, vajas*, vajjal, vajkrém*, joghurt*, túró*, savó,
    молок*, молочн*, сливк*, сливочн*, сыр, сыра, сыру, сыром, сыре, сыры, сыров, сырами, сырок,
    сырки, сырн*, сырник*, творог*, творож*, йогурт*, кефир*, сметан*, ряженк*, простокваш*,
    пармезан*, моцарелл*, сгущ*, мороженое, морожен*,
    schlagobers, obers, sauerrahm*, topfen*, raclette*, eis,
    (?:vanille|schoko|schokoladen|speise|milch|frucht|erdbeer)eis, eiscreme*, ayran*, manteca,
    helado*, flan, flanes, manchego, chèvre*, comté, roquefort, reblochon, petit suisse*, glace,
    glaces, babeurre, faisselle*, *tejszín*, vajon, vajban, vajból, trappista, fagylalt*, fagyi*,
    puding*, író, parmezán*, savófehérje*, grana, stracciatella, besciamella, provola, scamorza*,
    taleggio, fontina, tiramisu, ijs, *roomijs, vanilleijs, масло, масла, маслом, масле, брынз*,
    фета, феты, фету, фетой, пломбир*, айран*, сулугуни, бешамель, рикотт*, маскарпоне`,
  always: `*molke*, *kasein*, weipoeder*, wei eiwit*, weiproteïne*, lactosérum*, caséine*,
    suero*, caseína*, siero*, caseina*, tejsavó*, kazein*, сыворот*, казеин*`,
  safe: `(?:mandel|soja|hafer|reis|kokos|cashew|hanf|erbsen|haselnuss|dinkel|nuss|pflanzen)(?:milch|drink|joghurt|jogurt|sahne|butter|cuisine)*,
    (?:kakao|erdnuss|erdnuß)butter*, butternuss*, butternusskürbis, butterbohne*,
    (?:amandel|soja|haver|rijst|kokos|cashew)(?:melk|yoghurt|room|drink)*,
    (?:pinda|noten|amandel|cashew|cacao|appel)(?:kaas|boter)*, room temperature, room (?:for|to|left),
    lait de (?:coco|soja|riz|cajou|noisette), lait d amande*, lait d avoine, lait végétal,
    crème de (?:coco|marrons|tartre|cacao), beurre (?:de cacahuètes|de cacahuète|d amande*|d arachide*|de cacao|de karité|de cajou),
    leche de (?:coco|almendra|almendras|soja|avena|arroz), leche vegetal, nata de coco,
    crema de (?:cacahuete|cacahuate|maní|almendra|almendras), mantequilla de (?:maní|cacahuete|cacahuate|almendra|almendras),
    latte di (?:cocco|mandorla|mandorle|soia|riso|avena), latte vegetale, burro di (?:arachidi|mandorle|cacao|anacardi),
    (?:kókusz|mandula|szója|zab|rizs)(?:tej|ital|joghurt|tejszín)*, (?:kakaó|földimogyoró|mogyoró|mandula)vaj*,
    (?:кокосов*|соев*|миндальн*|овсян*|рисов*) (?:молок*|сливк*|йогурт*), (?:молок*|сливк*) (?:кокосов*|соев*|миндальн*|овсян*|рисов*),
    thé glacé, café glacé, glacé cherr*, (?:té|café) helado,
    manteca de (?:cerdo|maní|cacao|karité|cacahuete|cacahuate), crème de riz,
    crema (?:de arroz|di riso),
    (?:оливков*|подсолнечн*|растительн*|кокосов*|кунжутн*|льнян*|рапсов*|кукурузн*|соев*|арахисов*|ореховое|миндальн*|тыквенн*|виноградн*|горчичн*|рафинированн*|нерафинированн*|пальмов*)(?: (?:рафинированн*|нерафинированн*))? масл(?:о|а|ом|е),
    масл(?:о|а|ом|е) (?:оливков*|подсолнечн*|растительн*|кокосов*|кунжутн*|льнян*|рапсов*|кукурузн*|соев*|авокадо|какао|ши|для жарки)`,
  cjk: `奶, 乳, 牛奶, 酸奶, 奶酪, 芝士, 起司, 起士, 酪, 黄油, 黃油, 牛油, 忌廉, 优格, 優格, 牛乳, ミルク, チーズ, バター,
    ヨーグルト, クリーム, ホエイ, カゼイン, 練乳, 脱脂粉, ラッシー, (?<!ス)プリン(?!ト|グ|体), アイスクリーム,
    カフェオレ, ラテ(?![ァ-ヴー]), モッツァレラ, モツァレラ, パルメザン, パルミジャーノ, リコッタ, マスカルポーネ, ゴルゴンゾーラ, カマンベール, ホワイトソース,
    ベシャメル, グラタン, シチュー, ジェラート, ティラミス, パンナコッタ, (?<![ァ-ヴー])ギー(?![ァ-ヴー]), 冰淇淋, 冰激凌, 冰激淋, 雪糕, 拿铁, 拿鐵,
    马苏里拉, 馬蘇里拉, 布丁, 提拉米`,
  cjkSafe: `豆奶, 椰奶, 杏仁奶, 燕麦奶, 燕麥奶, 米奶, 腰果奶, 植物奶, 奶白菜, 奶油南瓜, 豆乳, 腐乳,
    椰乳, 乳鸽, 乳猪, 乳酸, 母乳化, 牛油果, ココナッツミルク, アーモンドミルク, オーツミルク,
    ソイミルク, ライスミルク, ピーナッツバター, アーモンドバター, ピーナツバター, バターナッツ,
    ココナッツクリーム, 豆乳ヨーグルト, 豆乳クリーム,
    乳化, カカオバター, シアバター, カシューバター`
}

export const LACTOSE_TERMS: LocalTerms = {
  words: `*laktose*, *lactose*, lactosa, lattosio, laktóz*, лактоз*`,
  cjk: `乳糖, ラクトース`
}

export const EGG_TERMS: LocalTerms = {
  words: `ei, eier, eiern, eies, eier*, eiweiß*, eiweiss*, eigelb*, dotter,
    (?:rühr|spiegel|hühner|wachtel|frühstücks|oster|bio|voll|freiland)(?:ei|eier)*, *omelett*,
    eieren, eiwit*, eigeel, roerei*, spiegelei*,
    oeuf*, mayonnaise, omelette*,
    huevo*, mayonesa, merengue, tortilla (?:de patatas|española|francesa),
    uovo, uova, maionese, meringa*, albume*, tuorl*,
    tojás*, *tojás, rántotta, majonéz*, habcsók,
    яиц*, яйц*, яичн*, яичк*, омлет*, майонез*, меренг*,
    eiklar, eischnee, eipulver, *pfannkuchen*, baiser*, kaiserschmarrn*, schakschuka, claras,
    yema*, mahonesa, alioli, tortitas?, gofre*, tortillas? de (?!maíz|trigo|harina|arroz|nopal)*,
    gaufre*, pain perdu, omlett*, palacsint*, bundás kenyér*, bundáskenyér*, piskót*, nokedli*,
    album(?:e|i), eitje*, eidooier*, mayonaise*, pannenkoek*, wafel*,
    (?:scharrel|kippen|kwartel)(?:ei|eier)*, omelet*, желтк*, желток*, глазунь*, безе, блин*,
    сырник*, оладь*, вафл*, шакшук*, карбонара`,
  safe: `eiweißreich*, eiweissreich*, eiweißarm*, eiwitrijk*, eiwitarm*,
    eierschwammerl*, tortitas? de (?:arroz|maíz), постн* майонез*, рисов* вафл*,
    (?:rijst|maïs)wafel*`,
  cjk: `蛋, 卵, 玉子, たまご, タマゴ, エッグ, マヨネーズ, オムレツ, オムライス, メレンゲ,
    目玉焼, だし巻, 茶碗蒸し, 温玉, ウズラ, うずら, かき玉, 親子丼, カルボナーラ, カステラ, カスタード, ホットケーキ, パンケーキ`,
  cjkSafe: `蛋白质, 蛋白質, (?<![鸡雞鷄鸭鴨])蛋白粉, エッグプラント,
    高蛋白, 低蛋白, 优质蛋白, 優質蛋白, 乳清蛋白, 植物蛋白, 大豆蛋白, 豌豆蛋白, 大米蛋白, 酪蛋白, 牛奶蛋白, 乳蛋白, 胶原蛋白, 膠原蛋白, 蛋白棒, 蛋白饮, 蛋白飲,
    蛋白奶昔`
}

export const WHEAT_TERMS: LocalTerms = {
  words: `mehl, *mehl, brot, *brot, brot(?!h)*, brötchen, *brötchen, *nudel*, teigwaren, spätzle,
    *kuchen, grieß*, griess*, dinkel*, couscous, bulgur*, seitan*, brezel*, breze, brezn, keks*,
    paniermehl, semmel*, *toast, knödel, *knödel, maultasche*, sojasauce, sojasoße, waffel*, teig,
    *teig, baguette*, zwieback,
    brood, *brood, brood*, *broodje*, meel, *meel, bloem, *deeg*, koek*, *koek, paneermeel,
    spelt*, noedels, *noedels, beschuit*, pannenkoek*, stroopwafel*,
    farine*, pain, pains, pâtes, pâte feuilletée, pâte brisée, nouilles, semoule*, chapelure,
    biscotte*, brioche*, gâteau*, viennoiserie*, épeautre, boulgour,
    harina*, pan, panes, panecillo*, bocadillo*, galleta*, fideo*, sémola, espelta, bizcocho*,
    magdalena*, tostada*, empanad*, rebozad*, sándwich*,
    farina, pane, panino, panini, fette biscottate, semola, biscott*, piadina*, tagliolini,
    orecchiette, farfalle, cornett(?:o|i), torta, torte, grissin*,
    liszt, *liszt, kenyér*, *kenyér, kenyer*, zsemle*, *zsemle*, kifli*, *tészta*, keksz*,
    *sütemény*, búzadara, *galuska*, *galuskát, palacsinta*, bagett*, pogácsa*,
    мука, муки, муку, мукой, муке, хлеб*, булк*, булочк*, макарон*, лапш*, паста, пасты, пасту,
    пастой, печенье, печеньем, манка, манки, манку, манн*, булгур*, кускус*, кус кус, пельмен*,
    вареник*, блин*, пирог*, пирож*, сухар*, лаваш*, батон*, спагетти, выпечк*, торт, торта,
    spagetti*, laugen*, *müsli, müsli*, schnitzel, *paniert*, *strudel*, weckerl*, weckle*,
    grünkern*, emmer, bretzel*, spaghettini, macarrones, espagueti*, cuscús, tortitas?,
    salsa de soja, croqueta*, bollo*, cereales, tartine*, gaufre*, tarte*, quiche*, sauce soja,
    céréales, panure, taboulé, pirítós*, zsömle*, makaróni*, kuszkusz*, gríz*, nokedli*, piskóta*,
    szójaszósz*, tarhony*, tönköly*, rétes*, kalács*, fánk*, lángos*, *spagetti*, maccheron*,
    pangrattato, crostat*, salsa di soia, crostin*, bruschett*, cereali, schiacciata, conchiglie,
    pappardelle, cannelloni, panzanella, boterham*, bolletje*, volkorenpasta, knäckebr*,
    sojasaus*, ketjap*, wafel*, krentenbol*, taart*, *taart, tortillawrap*, *wraps?, оладь*,
    пицц*, тост, тосты, тостов*, соев* соус*, крекер*, вафл*, круассан*, бутерброд*, сэндвич*,
    кекс*, тесто, теста, тестом, сушки, баранк*, гренк*, лепешк*, хинкали, манты`,
  always: `(?!buchweizen)*weizen*, tarwe*, *tarwe, *tarwe*, blé, froment, trigo, frumento,
    grano, búza*, *búza, пшениц*, пшеничн*, полба, полбы`,
  safe: `(?:mandel|kokos|reis|mais|hafer|buchweizen|kichererbsen|kartoffel|tapioka|soja)mehl,
    (?:reis|glas|zucchini)nudel*, (?:reis|mais)kuchen, reiswaffel*,
    (?:amandel|kokos|rijst|mais|haver|boekweit|kikkererwten)meel, rijstnoedels, rijstwafel*,
    farine de (?:riz|maïs|sarrasin|châtaigne|coco|pois chiche), farine d amande*,
    trigo sarraceno, harina de (?:arroz|maíz|avena|coco|almendra|almendras|garbanzo|garbanzos),
    fideos de arroz, (?:a|the|sheet|one|frying|sauce|stir) pan,
    pan (?:fried|seared|roasted|tossed|cooked|grilled|baked|juices),
    grano saraceno, farina di (?:riso|mais|avena|cocco|mandorle|ceci|castagne|grano saraceno),
    (?:rizs|kukorica|zab|hajdina|kókusz|mandula|csicseriborsó)(?:liszt|tészta)*,
    (?:рисовая|кукурузная|овсяная|гречневая|миндальная|кокосовая) мука, (?:рисовая|гречневая) лапша,
    (?:арахисовая|томатная|ореховая|миндальная|кунжутная) паста,
    tortillas? de maíz, tortillas? di mais, mais ?tortilla*, tortitas? de (?:arroz|maíz),
    semoule de (?:maïs|riz), (?:rijst|maïs)wafel*, pan asian,
    (?:grill|baking|roasting|muffin|loaf|hot|large|small|non stick|nonstick) pan,
    (?:рисов*|кукурузн*|гречнев*) (?:хлебц*|крекер*|вафл*|макарон*|лапш*)`,
  cjk: `小麦, 小麥, 全麦, 全麥, 面包, 麵包, 面条, 麵條, 面粉, 麵粉, 馒头, 包子, 饺, 餃, 馄饨, 面筋,
    意面, 意大利面, 通心粉, 拉面, 拉麵, 乌冬, 挂面, 汤面, 炒面, 凉面, 拌面, 面饼, 油条, 烙饼, 煎饼,
    馅饼, 饼干, 餅乾, 蛋糕, 吐司, 酱油, 醬油, 汉堡, 漢堡, 披萨, 麸, 三明治, 可颂, 贝果,
    パン, 麺, うどん, パスタ, スパゲッティ, スパゲティ, マカロニ, ラーメン, そうめん, そば,
    薄力粉, 強力粉, 中力粉, 醤油, しょうゆ, ベーグル, トースト, サンドイッチ, ピザ, クッキー,
    ビスケット, ケーキ, クラッカー, ワッフル, クレープ, ドーナツ, グラノーラ, クスクス, セイタン,
    意粉, 云吞, 雲吞, 生抽, 老抽, 方便面, 泡面, 花卷, 烧饼, 燒餅, 葱油饼, 蔥油餅, 餡餅, 月餅, (?<!米)饼, (?<!米)麵, 刀削面, 牛肉面, 鸡肉面,
    鸡蛋面, 炸酱面, 担担面, 热干面, 手擀面, 天妇罗, 天婦羅, ペンネ, ラザニア, ニョッキ, リングイネ, フェットチーネ, フィットチーネ, お好み焼, たこ焼, 天ぷら,
    てんぷら, カレールー, カレールウ, しょう油, 正油, 全粒粉, グラハム, スプリングロール, 春巻, 春卷, 麩, (?<![ァ-ヴー])ナン(?![ァ-ヴー]), トルティーヤ, カステラ, シリアル, クロワッサン,
    パニーニ, ブレッド, バゲット, サワードウ, フォカッチャ, バーガー, ホットドッグ, マフィン, スコーン, ブラウニー, タルト(?!ル), プレッツェル, コロッケ, ポン酢`,
  cjkSafe: `荞麦, 蕎麦粉, フライパン, パンプキン, パンナコッタ, パンチェッタ, ジャパン, 米麺,
    米パスタ, 米粉麺,
    シャンパン, マジパン, コーントルティーヤ`
}

export const GLUTEN_TERMS: LocalTerms = {
  words: `gerste*, *gerste, roggen*, *roggen*, malz*, *malz, bier, *bier, graupen,
    gerst*, rogge*, mout, moutextract,
    orge, seigle, malt, bière*,
    cebada, centeno, malta, cerveza*,
    orzo, segale, malto, birra,
    árpa*, rozs, rozsliszt, rozskenyér, rozspehely, maláta*, sör, sört, sörrel,
    ячмен*, ячнев*, перлов*, рожь, ржи, ржан*, солод, солода, солодов*, пиво, пива, пивн*,
    pumpernickel*, parelgort, gort, квас, кваса, полбян*, triticale, тритикале, cornflakes`,
  always: `*gluten*, *glutén*, glutine*, глютен*, клейковин*`,
  cjk: `大麦, 大麥, 黑麦, 黑麥, 麦芽, 麥芽, 啤酒, 麦片, 麥片, ライ麦, ビール, もち麦, 麦茶, 麸质, グルテン,
    押し麦, 押麦, 麦ごはん, 麦飯, 青稞`,
  cjkSafe: `燕麦片, 燕麥片`
}

export const SOY_TERMS: LocalTerms = {
  words: `*soja*, soia, szója*, *szója*, соя, сои, сою, соей, соев*, тофу, мисо, темпе, эдамаме,
    *tofu*, miso, misosupp*, misosoep, misopast*, ketjap*, tahoe*, tempé`,
  cjk: `大豆, 豆腐, 豆乳, 豆浆, 豆漿, 酱油, 醬油, 醤油, しょうゆ, 味噌, 味增, みそ, 毛豆, 黄豆, 黃豆,
    腐竹, 豆豉, 纳豆, 納豆, 枝豆, テンペ, 天贝, ソイ, 油揚げ, 厚揚げ, きな粉, 豆干, 腐乳, 大酱,
    おから(?!だ), 湯葉, ゆば, しょう油, 正油, テリヤキ, 照り焼き, ポン酢, 豆皮, 生抽, 老抽, 黑豆, 豆瓣, 千张, 千張, 百叶豆腐, 素鸡, 素雞, 蚝油`
}

export const FISH_TERMS: LocalTerms = {
  words: `*fisch*, *lachs*, forelle*, *forelle*, kabeljau*, *dorsch*, *hering*, sardelle*, anchovis,
    makrele*, zander, seelachs, matjes*,
    vis, vis(?:filet|sticks|saus|soep)*, *vis, zalm*, *zalm, tonijn*, kabeljauw*, haring*,
    ansjovis*, forel*, makreel*,
    poisson*, saumon*, thon, cabillaud, morue, truite*, maquereau*, anchois, colin, merlu*, lieu noir,
    pescado*, salmón*, atún, bacalao, merluza, trucha*, caballa*, anchoa*, boquer*, lubina,
    pesce, salmone, tonno, merluzzo, trota, sgombr*, sardin*, acciug*, alici, baccalà, orata,
    spigola,
    hal, halat, halas*, halak, halból, hallal, halfilé*, halrud*, halszelet*, halleves, halászlé,
    (?:ton|tenger|harcsa)hal*, lazac*, harcsa*, ponty*, pisztráng*, szardínia*, szardella*, makréla*,
    рыб*, лосос*, семг*, тунец*, тунц*, треск*, сельд*, скумбр*, форел*, сардин*, анчоус*,
    горбуш*, икра, икры, минта*, судак*,
    dorade*, *barsch*, pangasius*, scholle*, heilbutt*, karpfen*, saibling*, steinbeißer*, skrei*,
    seeteufel*, seezunge*, rotzunge*, lenguado*, pez espada, bonito, jurel*, emperador,
    dorada (?:a la|al), (?:filetes?|lomos?) de (?:dorada|rape), rape (?:a la|al), colas? de rape,
    filets? de bar, dos de bar, bar (?:grillé|de ligne), daurade*, flétan*, hareng*, merlan*,
    églefin*, lotte, tőkehal*, lepényhal*, hekk*, süllő*, fogas, fogasfilé*, keszeg*, *sügér*,
    kaviár*, *halrud*, platessa, sogliol*, nasello, dentice, halibut, sardientje*, schol,
    scholfilet*, zeetong*, tongfilet*, zeebaars*, heilbot*, paling*, zeewolf*, panga*, *visstick*,
    lekkerbek*, kibbeling*, селедк*, шпрот*, хек, хека, хеком, кета, кеты, кету, кетой, палтус*,
    окунь, окуня, окунем, карп, карпа, карпом, дорад(?:о|а|ы|у), камбал*, щука, щуки, щукой,
    килька, кильки, кильк*, сибас*, осетр*, тилапи*, нерка, нерки, нерку, угорь, угря`,
  safe: `basses, tintenfisch*, сельдере*, halloumi, halva, halvah, visje de`,
  cjk: `鱼, 魚, 鲑, 鮭, 鳕, 鱈, 鳀, 鲭, 鯖, 鲈, 鳗, 鰻, サーモン, 鮪, マグロ, まぐろ, ツナ, サバ, さば,
    鰹, かつお, カツオ, (?<![ァ-ヴー])タラ(?!の芽|ゴン|バ), サケ, しゃけ, しらす, ちくわ, かまぼこ, だし, 出汁, 刺身, 寿司, すし,
    うなぎ, いわし, イワシ, 鰯, アジ, 鯛, 秋刀魚, さんま, ししゃも, 明太子, たらこ, いくら,
    ツナ缶, ナンプラー,
    (?<![ぁ-ん])さけ(?!る), 鯵, (?<![ぁ-ん一-龥])ぶり, 鰤, (?<![ぁ-ん一-龥])たら(?!の芽), アンチョビ,
    (?<![ァ-ヴー])カレイ(?![ァ-ヴー]), ヒラメ, ふぐ, フグ, じゃこ, さつま揚げ, カマボコ, サワラ, 鰆, ホッケ,
    (?<![ァ-ヴー])スズキ(?![ァ-ヴー]), (?<![ァ-ヴー])ブリ(?:カマ)?(?![ァ-ヴー])`,
  cjkSafe: `鱿鱼, 章鱼, 墨鱼, 鲍鱼, 甲鱼, 鱿魚, 章魚, 墨魚, 鮑魚, タラゴン, アジア, アジアン,
    ブリトー, ブリオッシュ, 昆布だし, 野菜だし,
    鱼腥草, 鲍鱼果, 鮑魚果`
}

export const SHELLFISH_TERMS: LocalTerms = {
  words: `garnele*, *garnele*, krabbe*, *krabbe*, *krebs*, hummer, *muschel*, auster(?!nseitling|npilz)*,
    tintenfisch*, meeresfrüchte, krake*, oktopus, calamar*, kalmar*,
    garnaal, garnalen*, krab*, kreeft*, mossel*, oester(?!zwam)*, inktvis*, schaaldier*,
    zeevruchten, sint jakobs*, coquille*, scampi*,
    crevette*, crabe*, homard*, moule, moules, huître*, saint jacques, st jacques, poulpe*,
    fruits de mer, langoustine*, gambas, écrevisse*, bulot*, encornet*, seiche*,
    gamba*, camarón, camarones, langostino*, cangrejo*, langosta*, mejillón, mejillones, almeja*,
    ostra, ostras, vieira*, pulpo, sepia, marisco*, berberecho*,
    gamber*, granchi*, aragosta*, cozza, cozze, vongol*, ostrica, ostriche, capesant*, polpo,
    polipo, seppia, seppie, frutti di mare, mazzancoll*, totano, totani,
    garnéla*, rák, rákot, rákok*, rákkal, rákleves*, rákhús*, *garnélarák*, tarisznyarák*, homár*,
    kagyló*, *kagyló*, osztriga(?!gomba)*, tintahal*, polip, polipot, tenger gyümölcsei*,
    кревет*, краб*, омар*, лобстер*, мидии, мидий, мидия*, устриц*, гребешк*, гребешок, кальмар*,
    осьминог*, морепродукт*, раки, раков, раками, каракатиц*,
    languste*, bogavante*, chipiron*, cigala*, percebe*, navajas, chopito*, langouste*, calmar*,
    palourde*, coques, tourteau*, pétoncle*, surimi*, tengeri herkentyű*, kalmár*, astice,
    moscardin*, *kreeft*, kokkel*, лангуст*, сурими`,
  cjk: `虾, 蝦, 蟹, 贝, 貝, 蛤, 蚝, 蠔, 牡蛎, 牡蠣, 鱿鱼, 鱿魚, 章鱼, 章魚, 墨鱼, 墨魚, 乌贼, 烏賊,
    扇贝, 青口, 蛏, 鲍, 鮑, 海鲜, 海鮮, 海老, えび, エビ(?!デンス), (?<![ぁ-ん一-龥])かに, ずわいがに, 毛がに, カニ, ズワイガニ, タラバガニ, ホタテ, ほたて, 帆立, あさり,
    アサリ, しじみ, はまぐり, ハマグリ, ムール, (?<![ァ-ヴー])カキ(?![ァ-ヴー氷]), 生ガキ, 岩ガキ, (?<![ァ-ヴー])イカ, スルメイカ, ホタルイカ, (?<![ぁ-ん])いか(?!が), タコ, (?<![ぁ-ん])たこ, 花甲, xo酱, xo醬, オイスター, シーフード,
    ロブスター`,
  cjkSafe: `タコス, タコライス, タコミート, タコシェル, タコサラダ, タコボウル, オイスターマッシュルーム, 贝果, 貝果,
    贝贝南瓜, 貝貝南瓜, 貝割れ, 蟹味菇`
}

export const SESAME_TERMS: LocalTerms = {
  words: `*sesam*, sésame, sésamo*, ajonjolí, szezám*, кунжут*, тахин*, хумус*, халв*, фалафел*,
    hoemoes, houmous, homous, humus*, falafel*,
    tahin*, tahín*, сезам*, hummusz*`,
  cjk: `芝麻, 胡麻, 麻酱, 麻醬, 麻油, 香油, ごま, ゴマ, タヒニ, フムス, ファラフェル, ハルヴァ,
    セサミ`
}

export const MUSTARD_TERMS: LocalTerms = {
  words: `*senf*, moutarde*, mostaza*, senape, mosterd*, *mosterd*, mustár*, горчиц*, горчичн*,
    mayonnaise, maionese, mayonesa, majonéz*, майонез*,
    mostarda*, remoulade*, mayonaise*`,
  cjk: `芥末, 芥子, 黄芥, マスタード, からし, 辛子, マヨネーズ, 蛋黄酱, 美乃滋,
    カラシ`
}

export const CELERY_TERMS: LocalTerms = {
  words: `*sellerie*, *brühe*, selderij*, *selderij*, *bouillon*, céleri*, apio, caldo*, sedano,
    brodo, zeller*, *zeller*, alaplé*, *húsleves*, сельдере*, бульон*,
    suppengrün, suppengemüse, gemüsefond, geflügelfond, apionabo*, *alaplé*, leveskock*,
    leveszöldség*, dado vegetale, soffritto, soepgroente*`,
  cjk: `芹, セロリ, 高汤, 高湯, ブイヨン, コンソメ, ブロス`
}

export const FRUCTOSE_TERMS: LocalTerms = {
  words: `*fruktose*, *fructose*, *honig*, *apfel*, äpfel*, birne*, wassermelone*, *kirsche*,
    dattel*, feige*, rosinen*, obst*, *saft, *säfte, frucht*, früchte*, konfitüre*, *marmelade*,
    *agave*,
    honing*, appel, appels, appel(?:moes|sap|stroop)*, peer, peren, watermeloen*, kersen*,
    dadel*, vijg*, rozijn*, *fruit, fruit*, *sap,
    miel, pomme, pommes, poire*, pastèque*, cerise*, datte*, figue*, raisin*, jus, confiture*,
    fructosa, manzana*, pera, peras, sandía*, cereza*, dátil*, higo*, pasas, fruta*, zumo*, jugo*,
    mermelada*, sirope*,
    fruttosio, miele, mela, mele, pere, anguria, cilieg*, datter(?:o|i), fico, fichi, uvetta,
    frutta, succo, marmellata*, sciroppo*,
    fruktóz*, méz, mézes*, mézzel, alma, almát, almás*, körte*, körté*, mangó*, görögdinnye*, cseresznye*,
    meggy*, datolya*, füge*, fügé*, mazsol*, gyümölcs*, almalé*, narancslé*, szőlőlé*, lekvár*, dzsem*, agavé*,
    фруктоз*, мед, меда, медом, медов*, яблок*, яблоч*, груш*, манго, арбуз*, вишн*, черешн*,
    финик*, инжир*, изюм*, фрукт*, сок, сока, соком, варень*, джем*, агав*, сироп*`,
  safe: `pommes de terre, pomme de terre, meeresfrüchte, hülsenfrüchte, fruits de mer`,
  cjk: `果糖, 蜂蜜, はちみつ, ハチミツ, 苹果, 蘋果, 梨, 芒果, 西瓜, 樱桃, 櫻桃, 枣, 棗, 无花果,
    葡萄干, 水果, 果汁, 果酱, 果醬, りんご, リンゴ, (?<![ァ-ヴー])ナシ(?!ゴレン), マンゴー, スイカ, すいか, さくらんぼ,
    チェリー, なつめ, いちじく, レーズン, フルーツ, 果物, ジュース, ジャム, アガベ, シロップ`,
  cjkSafe: `フルーツトマト`
}

export const HISTAMINE_TERMS: LocalTerms = {
  words: `*parmesan*, *joghurt*, *jogurt*, *sauerkraut*, *essig*, wein, rotwein, weißwein, bier,
    *bier, *salami*, *schinken*, speck, *wurst*, *würst*, thunfisch*, makrele*, sardine*,
    sardelle*, *geräuchert*, räucher*, *tomate*, *spinat*, aubergine*, avocado*, *erdbeer*,
    *schokolade*, kakao*,
    zuurkool, azijn, *azijn, wijn, *wijn, *worst*, spek, gerookt*, tomaat*, tomaten*, *tomaat,
    spinazie, aardbei*, chocola*, cacao,
    yaourt*, choucroute, vinaigre*, vin, bière*, jambon*, saucisse*, saucisson*, lardon*, thon,
    maquereau*, anchois, fumé*, épinard*, fraise*, chocolat*,
    yogur*, chucrut, vinagre*, vino, cerveza*, jamón, salchich*, tocino, panceta, atún, caballa*,
    anchoa*, ahumad*, tomate*, jitomate*, espinaca*, berenjena*, aguacate*, fresa*, chocolate*,
    crauti, aceto, birra, prosciutto, salsicc*, pancetta, tonno, sgombr*, acciug*, affumicat*,
    pomodor*, spinac*, melanzan*, fragol*, cioccolat*,
    savanyú káposzta, *ecet*, bor, bort, vörösbor*, fehérbor*, sör, sonka*, *sonka*, kolbász*,
    *kolbász*, szalonna*, *virsli*, füstölt*, paradicsom*, spenót*, padlizsán*, avokádó*, eper*,
    epres*, csokoládé*, csoki*, kakaó*,
    пармезан*, йогурт*, кефир*, квашен*, уксус*, вино, вина, пиво, салями, ветчин*, бекон*,
    колбас*, сосиск*, тунец*, тунц*, скумбр*, сардин*, анчоус*, копчен*, томат*, помидор*,
    шпинат*, баклажан*, авокадо, клубни*, шоколад*, какао*`,
  cjk: `帕玛森, 酸奶, 优格, 泡菜, 味噌, 酱油, 醬油, 醋, 酒, 香肠, 香腸, 火腿, 培根, 金枪鱼, 鲭鱼,
    沙丁鱼, 凤尾鱼, 熏, 燻, 番茄, 西红柿, 菠菜, 茄子, 牛油果, 草莓, 巧克力, 可可, 纳豆,
    ヨーグルト, ケフィア, ザワークラウト, キムチ, コンブチャ, みそ, テンペ, しょうゆ, 醤油, 酢,
    ビネガー, ワイン, ビール, サラミ, ハム, ベーコン, ソーセージ, ツナ, サバ, さば, いわし,
    アンチョビ, スモーク, トマト, ほうれん草, なす, (?<![ァ-ヴー])ナス, アボカド, いちご, イチゴ, チョコ, ココア,
    パルメザン, チェダー`,
  cjkSafe: `ハムス,
    グラハム`
}

export const NIGHTSHADE_TERMS: LocalTerms = {
  words: `*tomate*, *kartoffel*, paprika*, *paprika*, *chili*, peperoni, *aubergine*, pommes, rösti,
    *goji*,
    tomaat*, tomaten*, *tomaat, aardappel*, *aardappel*, patat*, friet*,
    pomme de terre, pommes de terre, poivron*, piment*, frites,
    patata*, papas, pimiento*, pimentón, chile*, ají, berenjena*, jitomate*,
    pomodor*, peperon*, peperoncino, melanzan*,
    paradicsom*, burgonya*, krumpli*, *burgonya*, csili*, csípős paprika, padlizsán*,
    помидор*, томат*, картоф*, картош*, перец, перца, перцем, перцы, паприк*, баклажан*, чили,
    кетчуп*, годжи`,
  safe: `süßkartoffel*, zoete aardappel*, patate douce, patates douces, patata dulce, batata,
    batatas, patata dolce, patate dolci, édesburgonya*, édes burgonya, сладк* картоф*,
    (?:черный|черного|черным|белый) перец, (?:черного|черным|белого) перца,
    pommes (?:vertes|rouges|cuites|séchées), (?:compote|jus|purée) de pommes, aux pommes`,
  cjk: `番茄, 西红柿, 土豆, 马铃薯, 馬鈴薯, 洋芋, 辣椒, 茄子, 甜椒, 彩椒, 青椒, 枸杞, 辣酱, トマト,
    じゃがいも, ジャガイモ, ポテト, (?<![ァ-ヴー])ナス, なす, ピーマン, パプリカ, 唐辛子, ケチャップ, サルサ`,
  cjkSafe: `スイートポテト`
}

export const SULFITE_TERMS: LocalTerms = {
  words: `*sulfit*, *sulphit*, *szulfit*, сульфит*,
    wein, rotwein, weißwein, bier, *bier, *essig*, rosinen*, trockenobst, trockenfrüchte*,
    getrocknete*, melasse, *gurken eingelegt, essiggurke*, *wurst*, *würst*,
    wijn, *wijn, *azijn, rozijn*, gedroogd*, stroop, augurk*, *worst*,
    vin, bière*, cidre, vinaigre*, raisins secs, fruits secs, abricots secs, mélasse, cornichon*,
    saucisse*,
    vino, cerveza*, sidra, vinagre*, pasas, fruta seca, orejones, melaza, encurtid*, pepinillo*,
    salchich*,
    birra, sidro, aceto, uvetta, frutta secca, albicocche secche, melassa, sottaceti, salsicc*,
    bor, bort, vörösbor*, fehérbor*, sör, *ecet*, mazsol*, aszalt*, melasz, savanyúság*,
    csemegeuborka*, (?:kovászos|savanyú|csemege|ecetes) uborka*, *kolbász*,
    вино, вина, пиво, сидр, уксус*, изюм*, сухофрукт*, курага, патока, маринован*, колбас*,
    сосиск*`,
  cjk: `亚硫酸, 亜硫酸, 酒, 醋, 葡萄干, 果干, 杏干, 糖蜜, 腌, 香肠, ワイン, ビール, 酢, ビネガー,
    レーズン, ドライフルーツ, ピクルス, ソーセージ`
}

export const YEAST_TERMS: LocalTerms = {
  words: `*hefe*, brot, *brot, brot(?!h)*, *brötchen, semmel*, *toast, pizza*, bier, *bier, wein,
    *gist*, brood, *brood, brood*, *broodje*, wijn,
    levure*, pain, pains, brioche*, bière*, vin,
    levadura*, pan, panes, cerveza*, vino, bocadillo*,
    lievito*, pane, panino, panini, birra,
    élesztő*, *élesztő*, kenyér*, *kenyér, kenyer*, zsemle*, kifli*, sör, bor,
    дрожж*, хлеб*, булк*, булочк*, батон*, пиво, вино, пицц*`,
  safe: `(?:a|the|sheet|one|frying|sauce|stir) pan, pan (?:fried|seared|roasted|tossed|cooked|grilled|baked|juices),
    pan asian, (?:grill|baking|roasting|muffin|loaf|hot|large|small|non stick|nonstick) pan,
    (?:рисов*|кукурузн*|гречнев*) хлебц*`,
  cjk: `酵母, 面包, 麵包, 馒头, 包子, 披萨, 啤酒, 葡萄酒, 酱油, 醬油, 醤油, しょうゆ, パン, ピザ,
    ビール, ワイン, ベーグル, ドーナツ, トースト, サンドイッチ, イースト`,
  cjkSafe: `フライパン, パンプキン, パンナコッタ, パンチェッタ, ジャパン,
    シャンパン, マジパン`
}

export const LEGUME_TERMS: LocalTerms = {
  words: `*bohne*, *linse*, *erbse*, kichererbse*, *erdnuss*, erdnüss*, *soja*, lupine*,
    boon, bonen, *boon, *bonen, linze*, *linze*, erwt*, *erwt*, kikkererwt*, pinda*, peulvrucht*,
    haricot*, lentille*, pois, pois chiche*, petits pois, fève*, cacahuète*, arachide*,
    légumineuse*, soja,
    frijol*, judía*, alubia*, lenteja*, garbanzo*, guisante*, arveja*, habas, cacahuete*, maní,
    legumbre*, poroto*,
    fagiol*, lenticchi*, cec(?:e|i), pisell*, fave, arachidi, legumi, soia,
    bab, babot, zöldbab*, vörösbab*, fehérbab*, babfőzelék*, bableves*, lencs*, *lencs*, borsó*, *borsó*, csicseriborsó*,
    földimogyoró*, szója*, hüvelyes*,
    фасол*, чечевиц*, горох*, горош*, нут, нута, нутом, боб*, арахис*, соя, сои, соев*, тофу,
    бобов*`,
  cjk: `豆, 花生, ピーナッツ, ピーナツ, 落花生, みそ, 味噌, 酱油, 醬油, 醤油, しょうゆ, テンペ, 天贝,
    エンドウ, インゲン, いんげん, レンズ, ソイ`,
  cjkSafe: `咖啡豆, 肉豆蔻, 豆蔻, 香草豆, 可可豆, コーヒー豆,
    土豆`
}

export const SWEETENER_TERMS: LocalTerms = {
  words: `süßstoff*, süssstoff*, aspartam*, aspartaam*, sucralose, saccharin*, stevia*, erythrit*, xylit*,
    sorbit*, maltit*, zuckerfrei*, zoetstof*, édulcorant*, sans sucre*, edulcorante*,
    sin azúcar*, sacarina, sucralosa, dolcificant*, saccarina, sucralosio, édesítő*, *édesítő*,
    aszpartám, cukormentes*, подсластител*, сахарозаменител*, аспартам*, сукралоз*, стеви*,
    эритрит*, ксилит*, сорбит*, без сахара`,
  cjk: `代糖, 甜味剂, 甜味劑, 阿斯巴甜, 三氯蔗糖, 甜菊, 木糖醇, 赤藓糖醇, 无糖, 無糖, 甘味料,
    アスパルテーム, スクラロース, ステビア, エリスリトール, キシリトール, ゼロカロリー, シュガーレス`
}

export const ALCOHOL_TERMS: LocalTerms = {
  words: `alkohol*, wein, rotwein, weißwein, weinbrand, glühwein, kochwein, portwein, reiswein,
    apfelwein, weinschorle, bier, *bier, sekt, schnaps, likör*, *likör, radler,
    wijn, *wijn, sterke drank, jenever, likeur*,
    alcool*, vin, bière*, cidre, rhum, liqueur*,
    vino, cerveza*, sidra, ron, licor*, ginebra, aguardiente,
    birra, sidro, liquore*, grappa, spumante, marsala, limoncello, amaretto,
    bor, bort, borral, vörösbor*, fehérbor*, pezsgő*, sör, sört, sörrel, pálinka*, likőr*, rum,
    алкогол*, вино, вина, вином, пиво, пива, пивом, водк*, коньяк*, ром, рома, ликер*,
    шампанск*, сидр, настойк*,
    cava, kirschwasser, cognac, *schnaps, eierlikör, sangría, calvados, armagnac, *likör*`,
  safe: `weinessig, wijnazijn, vinaigre de vin, vinagre de vino, aceto di vino`,
  cjk: `酒, ビール, ワイン, みりん, 味醂, 焼酎, リキュール, ウイスキー, ウォッカ, ラム酒, 料酒, サワー(?!クリーム|ドウ|クラウト|ブレッド), シャンパン, ブランデー`,
  cjkSafe: `酒石, ワインビネガー`
}

export const CAFFEINE_TERMS: LocalTerms = {
  words: `koffein*, *kaffee*, *espresso, *tee, mate tee, energydrink*, energy getränk*, cola,
    *koffie*, cafeïne*, thee, *thee, energiedrank*,
    café, cafés, caféine*, thé vert, thé noir, thé glacé, de thé, du thé, boisson énergisante,
    cafeína*, té, bebida energética, bebida energizante, cortado,
    caffè*, caffé, caffeina*, tè, bevanda energetica, ristretto,
    koffein*, kávé*, *kávé*, tea, teát, teával, *tea, energiaital*, kóla,
    кофеин*, кофе, чай, чая, чаю, чаем, энергетик*, кола, колы, матча, эспрессо, капучино, латте`,
  safe: `kräutertee, früchtetee, pfefferminztee, kamillentee, rooibostee, kruidenthee,
    rooibos(?:thee)*, muntthee, kamillethee, gyógytea, gyümölcstea, mentatea, kamillatea,
    травян* чай`,
  cjk: `咖啡, 茶, 可乐, 可樂, 能量饮料, コーヒー, 珈琲, コーラ, カフェ, エスプレッソ, エナジードリンク,
    マテ, ココア, ガラナ`,
  cjkSafe: `花草茶, 大麦茶, 麦茶, 茶树菇, 茶碗, ハーブティー`
}

export const SUGAR_TERMS: LocalTerms = {
  words: `zucker*, *zucker, traubenzucker, glukose*, glucose*, dextrose*, *sirup*, bonbon*,
    süßigkeit*, gummibär*, fruchtgummi*, marmelade*, *marmelade, konfitüre*, limonade*, energiegel*,
    kohlenhydratgel*, gel,
    gels, sportgetränk*, iso getränk*, *schokolade*, keks*, *kuchen,
    suiker*, *suiker, *stroop, snoep*, sportdrank*, frisdrank*, chocola*, koek*, *koek,
    sucre*, sirop*, confiture*, gelée*, boisson sportive, boisson isotonique, chocolat*,
    biscuit*, gâteau*,
    azúcar*, glucosa, dextrosa, jarabe*, sirope*, caramelo*, golosina*, gominola*, mermelada*,
    refresco*, gel energético, geles, bebida deportiva, bebida isotónica, chocolate*, galleta*,
    zucchero*, glucosio, destrosio, sciroppo*, caramell*, marmellata*, bevanda sportiva,
    cioccolat*, biscott*,
    cukor*, *cukor, szirup*, *szirup*, cukork*, gumicukor*, lekvár*, dzsem*, üdítő*, gélt,
    energiagél*, sportital*, csokoládé*, csoki*, keksz*, *sütemény*,
    сахар, сахара, сахаром, сахарн*, глюкоз*, декстроз*, сироп*, конфет*, мармелад*, желе,
    варень*, джем*, газировк*, гель, гели, гелей, изотоник*, шоколад*, печенье`,
  safe: `zuckerschote*, peultjes`,
  cjk: `糖, ジャム, 果酱, 果醬, 果冻, 能量胶, 能量膠, 运动饮料, 運動飲料, ジェル, グミ, キャンディ,
    ゼリー, 飴, スポーツドリンク, 蜜饯, 饼干, 餅乾, クッキー, チョコ, 巧克力, ドーナツ, ソーダ, 汽水,
    可乐, コーラ, シロップ, 蛋糕, ケーキ, 甜点`,
  cjkSafe: `糖尿, 血糖, 糖豆, 代糖, 糖質, 低糖, ピーマン`
}

export const SEED_OIL_TERMS: LocalTerms = {
  words: `rapsöl, sonnenblumenöl, *kernöl, maisöl, maiskeimöl, sojaöl, pflanzenöl, distelöl,
    sesamöl, traubenkernöl, margarine*,
    zonnebloemolie, koolzaadolie, raapolie, maïsolie, sojaolie, plantaardige olie, sesamolie,
    huile (?:de colza|de tournesol|de maïs|de soja|végétale|de sésame|de pépins*),
    aceite (?:de girasol|de colza|de canola|de maíz|de soja|vegetal|de sésamo|de semillas), margarina,
    olio di (?:semi|girasole|colza|mais|soia|sesamo|vinaccioli), olio vegetale,
    napraforgóolaj*, repceolaj*, kukoricaolaj*, szójaolaj*, növényi olaj*, szezámolaj*, margarin*,
    (?:подсолнечн*|рапсов*|кукурузн*|соев*|растительн*|кунжутн*) масл*,
    масл* (?:подсолнечн*|рапсов*|кукурузн*|соев*|растительн*|кунжутн*), маргарин*,
    mayonnaise, maionese, mayonesa, majonéz*, майонез*`,
  cjk: `菜籽油, 葵花籽油, 葵花油, 大豆油, 玉米油, 色拉油, 沙拉油, 植物油, 芝麻油, 香油, 调和油,
    サラダ油, 菜種油, なたね油, ひまわり油, コーン油, ごま油, キャノーラ, マーガリン, 人造黄油,
    マヨネーズ, 蛋黄酱`
}

export const PROCESSED_TERMS: LocalTerms = {
  words: `verarbeitet*, *riegel, gel, gels, *wurst*, *würst*, *salami*, *schinken*, speck, chips,
    süßigkeit*, gummibär*, fertiggericht*, proteinpulver, eiweißpulver, sportgetränk*,
    instant*, margarine*,
    bewerkt*, *reep, *repen, *worst*, spek, snoep*, kant en klaar*, eiwitpoeder, sportdrank*,
    transformé*, barre (?:protéinée|énergétique), barres*, saucisse*, saucisson*, jambon*,
    lardon*, bonbon*, plat préparé, boisson sportive, protéine en poudre,
    procesad*, barrita*, salchich*, embutido*, jamón, tocino, golosina*, comida precocinada,
    bebida deportiva, proteína en polvo, patatas fritas de bolsa,
    lavorat*, barretta*, barrette*, salsicc*, salum*, prosciutto, pancetta, patatine, caramell*,
    piatto pronto, bevanda sportiva, proteine in polvere,
    feldolgozott*, *szelet, *virsli*, *kolbász*, *sonka*, szalonna*, cukork*, gumicukor*,
    készétel*, fehérjepor*, sportital*, chips*,
    переработан*, батончик*, колбас*, сосиск*, ветчин*, бекон*, чипс*, конфет*, полуфабрикат*,
    протеинов* порошок, гель, гели, изотоник*`,
  cjk: `加工, 能量胶, 能量膠, 能量棒, 蛋白棒, 香肠, 香腸, 火腿, 培根, 薯片, 方便面, 泡面, 蛋白粉,
    运动饮料, インスタント, ソーセージ, ハム, ベーコン, サラミ, ポテトチップ, プロテインバー,
    プロテインパウダー, エナジーバー, ジェル, グミ, 冷凍食品, ナゲット, 鸡块`,
  cjkSafe: `ハムス,
    グラハム`
}

export const SODA_TERMS: LocalTerms = {
  words: `cola, limonade*, sprudel*, *sprudel, mit kohlensäure, kohlensäurehaltig*, softdrink*,
    erfrischungsgetränk*, energydrink*, frisdrank*, bruisend*, spuitwater, koolzuurhoudend*,
    boisson gazeuse, eau gazeuse, gazeu*, pétillant*, refresco*, con gas, gaseosa*, carbonatad*,
    bibita*, bibite*, frizzante*, gassat*, szénsavas*, üdítő*, szóda*, kóla,
    газировк*, газирован*, лимонад*, кола, колы, энергетик*`,
  cjk: `苏打水, 蘇打水, 汽水, 可乐, 可樂, 气泡, 氣泡, 碳酸, 炭酸, ソーダ, コーラ, サイダー, ラムネ,
    エナジードリンク`,
  cjkSafe: `无气泡, ソーダブレッド`
}

export const PORK_TERMS: LocalTerms = {
  words: `*schwein*, *schinken*, speck, *speck, *wurst*, *würst*, *salami*, schmalz, gelatine,
    *hackfleisch, mett, kassler, eisbein,
    varken*, *varken*, spek, *spek, *worst*, gehakt, *gehakt, reuzel,
    porc, jambon*, lardon*, saucisse*, saucisson*, gélatine, saindoux, couenne,
    cerdo, puerco, jamón, tocino, panceta, salchich*, embutido*, gelatina, manteca de cerdo,
    maiale, prosciutto, salsicc*, salum*, lardo, strutto, speck, porchetta,
    *sertés*, disznó*, *sonka*, szalonna*, *szalonná*, *kolbász*, *virsli*, zselatin*, *tepertő*,
    свин*, ветчин*, бекон*, колбас*, сосиск*, сало, сала, салом, желатин*, грудинк*, буженин*,
    leberkäs*, *speckwürfel*, spekj*, spekblok*, lomo*, tocineta, chicharr*, pernil, butifarra*,
    longaniza*, chuleta*, párizsi*, tarja, tarját, karaj*, boudin, rillettes, schnitzel,
    карбонад*, тушенк*`,
  safe: `(?:puten|hähnchen|hühner|geflügel|rinder|truthahn)(?:schinken|wurst|würstchen|salami|speck|hackfleisch)*,
    (?:kippen|kalkoen|runder)(?:worst|gehakt|spek)*, jamón de (?:pavo|pollo), свиристел*,
    lomos? de (?:salmón|atún|bacalao|merluza|pescado|ternera|res|trucha)`,
  cjk: `猪, 豬, 培根, 火腿, 香肠, 香腸, 腊肠, 腊肉, 叉烧, 叉燒, 排骨, 肉松, 回锅肉, 五花肉, 明胶,
    肉, 豚, ポーク, ベーコン, ハム, ソーセージ, サラミ, チャーシュー, とんかつ, トンカツ, ゼラチン,
    ラード, 生ハム,
    ウインナー, ウィンナー`,
  cjkSafe: `ハムス, 牛肉, 羊肉, 鸡胸肉, 鸡腿肉, 鸡肉, 雞肉, 鸭肉, 火鸡肉, 鱼肉, 蟹肉, 虾肉, 贝肉,
    鶏肉, 鳥肉, 鶏むね肉, 鶏もも肉, 果肉, 椰肉, 素肉, 肉桂, 肉豆蔻, 桂圆肉, 大豆肉, 牛ひき肉,
    鶏ひき肉, ラム肉, 鴨肉, 魚肉,
    グラハム`
}

export const RED_MEAT_TERMS: LocalTerms = {
  words: `*fleisch*, rind, rinds*, rinder*, *steak*, lamm*, *lamm, kalb*, *kalb*, wildbret, hirsch*, reh(?:braten|rücken)*,
    ziege*, hammel*, frikadelle*, *bulette*, *hack, gulasch,
    vlees*, *vlees, rund, runder*, *biefstuk*, lam, lams*, kalfs*, hert(?:en)*, gehaktbal*,
    viande*, boeuf*, *bœuf, agneau, veau, gibier, cerf, chevreuil, bifteck*, mouton, entrecôte*,
    carne, carnes, res, ternera, vaca, cordero, venado, bistec*, filete de res, albóndiga*,
    manzo, vitello*, agnello, cervo, bistecc*, polpett(?:a|e),
    *hús, *húst, hússal, húsos*, húsból, húsgombóc*, marha*, bárány*, borjú*, szarvashús*, fasírt*, pörkölt*, gulyás*,
    мяс*, говя*, баранин*, баранин*, телят*, оленин*, стейк*, котлет*, фарш*, бифштекс*, козлят*,
    wildschwein*, wildragout*, wildgulasch*, reh, kaninchen*, leber, leber(?!käs)*, aufschnitt,
    döner*, gyros, tatar, solomillo*, conejo*, hígado*, filete*, picadillo, lapin*, rôti, foie,
    gigot*, filet mignon, merguez, kefta, rosbif, nyúl*, máj, májas*, májat, borda, borda*,
    coniglio, macinat(?:o|a), ragù, fegat*, cinghiale, bresaola, konijn*, karbonade*,
    filet americain, кролик*, печень, печени, печенью, печенк*, шашлык*, гуляш*, тефтел*,
    фрикадел*, сердечк*`,
  safe: `(?:puten|hähnchen|hühner|geflügel|frucht)fleisch*, (?:thunfisch|lachs|tofu|blumenkohl|sellerie)steak*,
    (?:lemon|orange|lime|citrus) rind, (?:kippen|kalkoen|vrucht)vlees*, (?:kip|kalkoen)gehakt*, carne de (?:pavo|pollo|soja|coco),
    carne vegetale, (?:csirke|pulyka|szója)hús*, gyümölcshús*, (?:куриный|куриная|соевое|рыбные) (?:фарш|котлет*|мясо),
    fleischtomate*,
    (?:lomos?|filetes?) de (?:salmón|atún|bacalao|merluza|pescado|pollo|pavo|lenguado|trucha)`,
  cjk: `牛肉, 牛排, 牛腩, 牛柳, 肥牛, 羊肉, 羊排, 鹿肉, 肉, ビーフ, ステーキ, ラム肉, ラムチョップ,
    ミンチ, ハンバーグ, ハンバーガー, 汉堡,
    (?<![ァ-ヴー])ラム(?!ネ|レーズン|酒|[ァ-ヴー]), レバー, 牛腱, 牛丼, 馬刺, しゃぶしゃぶ, 丸子, 肝`,
  cjkSafe: `鸡胸肉, 鸡腿肉, 鸡肉, 雞肉, 鸭肉, 火鸡肉, 鱼肉, 蟹肉, 虾肉, 贝肉, 鶏肉, 鳥肉, 鶏むね肉,
    鶏もも肉, 鶏ひき肉, 鴨肉, 魚肉, 果肉, 椰肉, 素肉, 肉桂, 肉豆蔻, 桂圆肉, 大豆肉, ツナステーキ,
    豆腐ステーキ,
    鱼丸子`
}

export const POULTRY_TERMS: LocalTerms = {
  words: `*hähnchen*, *hühnchen*, *huhn(?!erei)*, *pute, puten*, truthahn*, ente, enten*, *entenbrust*, wildente*,
    gans, gänse*, geflügel*,
    kip, kip(?!pen ei)*, *kip, kippen(?!ei)*, kalkoen*, eend, eende*, gans, gevogelte,
    poulet*, dinde*, canard*, volaille*, pintade*,
    pollo, pavo, pato, ave, aves, pechuga*,
    tacchino*, anatra*, pollame, petto di pollo,
    csirke*, *csirke*, pulyka*, *pulyka*, kacsa*, kacsá*, liba*, libá*, baromfi*, tyúk*,
    куриц*, курин*, курочк*, цыпл*, индейк*, индюш*, утк*, утин*, гус*,
    codorniz*, magret*, caille*, faraona, quaglia, quaglie, fürjhús*`,
  cjk: `鸡, 雞, 鷄, 鸭, 鴨, 鹅, 鵝, 鶏, 鳥肉, とり肉, チキン, ターキー, 七面鳥, 焼き鳥, からあげ, 唐揚げ,
    とりむね, とりもも, ささみ, ささ身, 手羽, つくね, 親子丼`,
  cjkSafe: `鸡蛋, 雞蛋, 鸡尾酒, 雞尾酒, 鸡精, 鸭蛋, 鵝蛋, 鹅蛋, 鶏卵, チキンピー,
    鸡腿菇, 雞腿菇, 鸡枞, 鸡头米, 鸡毛菜, 素鸡, 素雞`
}

export const HONEY_TERMS: LocalTerms = {
  words: `*honig*, honing*, miel, miele, méz, mézes*, mézzel, мед, меда, медом, медов*,
    kollagen*, collagène, colágeno, collagene, коллаген*`,
  cjk: `蜂蜜, はちみつ, ハチミツ, 胶原, 膠原, コラーゲン`
}

/** Added sugar only, without the gels and sweets that hold it. */
export const PALEO_SUGAR_TERMS: LocalTerms = {
  words: `zucker*, *zucker, suiker*, *suiker, sucre*, azúcar*, zucchero*, cukor*, *cukor, сахар,
    сахара, сахаром, сахарн*`,
  cjk: `糖`,
  cjkSafe: `糖尿, 血糖, 糖豆, 代糖, 糖質, 低糖`
}

export const OTHER_GRAIN_TERMS: LocalTerms = {
  words: `*reis, reis*, *hafer*, hafer*, mais*, hirse*, quinoa, buchweizen*,
    rijst*, *rijst, haver*, *haver*, maïs*, gierst, boekweit*,
    riz, avoine, maïs, millet, sarrasin, semoule de maïs,
    arroz, avena, maíz, mijo, alforfón, trigo sarraceno,
    riso, mais, miglio, grano saraceno, risotto, polenta,
    rizs*, zab, zabpehely*, zabkása*, zabliszt*, kukorica*, köles*, hajdina*,
    рис, риса, рисом, рисов*, овес, овса, овсян*, кукуруз*, пшен*, киноа, гречк*, гречнев*`,
  cjk: `米, 饭, 飯, (?<!ス)ライス, 燕麦, 燕麥, オーツ, オートミール, 玉米, コーン, 藜麦, キヌア, 小米, 荞麦, お粥, 粥`
}

export const FODMAP_TERMS: LocalTerms = {
  words: `rogge*, roggen*, gerste*, zwiebel*, *zwiebel*, knoblauch*, *honig*, *agave*, *apfel*,
    äpfel*, birne*, wassermelone*, *bohne*, *linse*, kichererbse*, blumenkohl*, *pilz*,
    champignon*, *spargel*, cashew*, pistazie*,
    gerst*, ui, uien*, bosui*, lenteui*, knoflook*, honing*, appel, appels, appel(?:moes|sap|stroop)*, peer,
    peren, bonen, *bonen, linze*, kikkererwt*, bloemkool*, paddenstoel*, *zwam*, asperge*,
    seigle, orge, oignon*, ail, miel, pomme, pommes, poire*, pastèque*, haricot*, lentille*,
    pois chiche*, chou fleur, champignon*, asperge*, échalote*,
    centeno, cebada, cebolla*, ajo, ajos, miel, manzana*, pera, peras, sandía*, frijol*, judía*,
    alubia*, lenteja*, garbanzo*, coliflor, champiñón, champiñones, hongo*, espárrago*,
    segale, orzo, cipoll*, aglio, miele, mela, mele, pere, anguria, fagiol*, lenticchi*, cec(?:e|i),
    cavolfiore, fungh*, asparag*,
    rozs, árpa*, hagyma*, *hagyma*, hagymá*, fokhagym*, méz, mézes*, mézzel, alma, almát, almás*, körte*,
    görögdinnye*, bab, zöldbab*, vörösbab*, fehérbab*, lencs*, csicseriborsó*, karfiol*, gomba*, *gomba*, spárga*, spárgá*,
    рожь, ржан*, ячмен*, лук, лука, луком, луков*, чеснок*, чесноч*, мед, меда, медом, яблок*,
    яблоч*, груш*, арбуз*, фасол*, чечевиц*, нут, нута, цветн* капуст*, гриб*, шампиньон*,
    спарж*, кешью, фисташ*`,
  safe: `pommes de terre, pomme de terre`,
  cjk: `黑麦, 大麦, 洋葱, 大蒜, 蒜, 葱, 蜂蜜, 苹果, 梨, 芒果, 西瓜, 豆, 花椰菜, 菜花, 蘑菇, 香菇,
    芦笋, 腰果, 开心果, ライ麦, 玉ねぎ, タマネギ, にんにく, ニンニク, ガーリック, オニオン, ねぎ,
    はちみつ, ハチミツ, りんご, リンゴ, (?<![ァ-ヴー])ナシ(?!ゴレン), マンゴー, スイカ, レンズ, カリフラワー, きのこ,
    キノコ, しいたけ, マッシュルーム, アスパラ, カシュー, ピスタチオ`,
  cjkSafe: `咖啡豆, 肉豆蔻, 豆蔻, 香草豆, コーヒー豆,
    土豆`
}

export const EEL_TERMS: LocalTerms = {
  words: `aal, *aal(?:filet)*, wels, paling, anguille, poisson chat, anguila, bagre, anguilla,
    pesce gatto, angolna*, harcsa*, угорь, угря, угрем, сом, сома`,
  cjk: `鳗, 鰻, うなぎ, ウナギ, 鲶, ナマズ, 穴子, アナゴ`
}

// "Free from" and "vegan" labels of all the languages

export const PLANT_LABELS: Label = {
  before: `vegan*, pflanzlich*, rein pflanzlich*, plantaardig*, növényi, веганск*, растительн*`,
  after: `vegan(?:o|a|os|as|i|s)?, végétal(?:e|es)?, vegetal(?:es)?, vegetale, vegetali, веганск*,
    растительн*`,
  cjk: `纯素, 純素, 植物性, 植物, ヴィーガン, ビーガン`
}

/** For meat and fish only: vegetarian food may hold milk and eggs. */
export const VEGETARIAN_LABELS: Label = {
  before: `vegetarisch*, vegetarian*, vegetáriánus*, вегетарианск*`,
  after: `végétarien*, vegetarian(?:o|a|os|as|i|e), вегетарианск*`,
  cjk: `素, ベジタリアン`
}

export const DAIRY_FREE_LABELS: Label = {
  before: `milch ?frei*, zuivel ?vrij*, melk ?vrij*, tejmentes*, безмолочн*`,
  after: `ohne milch, zonder melk, sans lait, sans produits laitiers, sin lácteos, sin leche,
    senza latte, senza latticini, без молока, без молочных продуктов`,
  cjk: `无乳制品, 無乳製品, 乳製品不使用, 乳不使用, 无奶, 無奶`
}

export const LACTOSE_FREE_LABELS: Label = {
  before: `la[ck]tose ?frei*, lactose ?vrij*, laktózmentes*, laktozmentes*, безлактозн*`,
  after: `ohne laktose, zonder lactose, sans lactose, sin lactosa, senza lattosio, delattosat(?:o|a|i|e),
    без лактозы`,
  cjk: `无乳糖, 無乳糖, 零乳糖, 乳糖不使用, ラクトースフリー`
}

export const EGG_FREE_LABELS: Label = {
  before: `ei ?frei(?:e|em|en|er|es)?, ei ?vrije?(?! uitloop), tojásmentes*, tojás nélküli, безъяичн*`,
  after: `ohne ei, ohne eier, zonder ei, zonder eieren, sans oeufs, sans oeuf, sin huevo, sin huevos,
    senza uova, без яиц`,
  cjk: `无蛋, 無蛋, 卵不使用, エッグフリー`
}

export const GLUTEN_FREE_LABELS: Label = {
  before: `gluten ?frei*, weizen ?frei*, gluten ?vrij*, tarwe ?vrij*, gluténmentes*, búzamentes*,
    безглютенов*`,
  after: `ohne gluten, zonder gluten, sans gluten, sans blé, sin gluten, sin trigo, senza glutine,
    senza frumento, без глютена, без пшеницы`,
  cjk: `无麸质, 無麩質, 無麸質, 无麸, グルテンフリー, グルテン不使用`
}

export const NUT_FREE_LABELS: Label = {
  before: `nuss ?frei*, nuß ?frei*, noten ?vrij*, diómentes*, mogyorómentes*`,
  after: `ohne nüsse, zonder noten, sans fruits à coque, sin frutos secos, senza frutta a guscio,
    без орехов`,
  cjk: `无坚果, 無堅果, ナッツ不使用, ナッツフリー`
}

export const SOY_FREE_LABELS: Label = {
  before: `soja ?frei*, soja ?vrij*, szójamentes*`,
  after: `ohne soja, zonder soja, sans soja, sin soja, sin soya, senza soia, без сои`,
  cjk: `无大豆, 大豆不使用`
}

export const ALCOHOL_FREE_LABELS: Label = {
  before: `alkohol ?frei*, alcohol ?vrij*, alkoholmentes*, безалкогольн*`,
  after: `ohne alkohol, zonder alcohol, sans alcool, sin alcohol, senza alcol, analcolic(?:o|a|i|he),
    без алкоголя`,
  cjk: `无酒精, 無酒精, ノンアルコール`
}

export const CAFFEINE_FREE_LABELS: Label = {
  before: `koffein ?frei*, entkoffeiniert*, cafeïne ?vrij*, koffeinmentes*, безкофеинов*`,
  after: `ohne koffein, zonder cafeïne, sans caféine, décaféiné*, sin cafeína, descafeinad(?:o|a|os|as),
    decaffeinat(?:o|a|i|e), senza caffeina, без кофеина`,
  cjk: `无咖啡因, 無咖啡因, 低因, ノンカフェイン, カフェインレス, デカフェ`
}

export const SUGAR_FREE_LABELS: Label = {
  before: `zucker ?frei*, suiker ?vrij*, cukormentes*`,
  after: `ohne zucker, ohne zuckerzusatz, zonder suiker, zonder toegevoegde suiker, sans sucre,
    sans sucre ajouté, sans sucres ajoutés, sin azúcar, sin azúcar añadido, senza zucchero,
    senza zuccheri aggiunti, hozzáadott cukor nélkül, cukor nélkül, без сахара,
    без добавленного сахара`,
  cjk: `无添加糖, 無添加糖, 无糖, 無糖, 砂糖不使用, 糖類ゼロ`
}
