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
    арахис*, орех*, орешк*`,
  safe: `орех* мускатн*, мускатн* орех*, кедров* орех*, кокосов* орех*`,
  cjk: `花生, 坚果, 堅果, 果仁, ピーナッツ, ピーナツ, 落花生, ナッツ, 沙爹, サテ`,
  cjkSafe: `ココナッツ, ドーナッツ, バターナッツ, サテン`
}

export const TREE_NUT_TERMS: LocalTerms = {
  always: `(?!muskat|kokos|erd|butter|wasser|tiger|genuss|genuß)*nuss*,
    (?!muskat|kokos|erd|butter|wasser|tiger)*nüss*,
    (?!muskat|kokos|erd|butter|wasser|tiger|genuss|genuß)*nuß*,
    mandel*, *mandeln, pistazie*, pinienkern*, maroni, esskastanie*, edelkastanie*, studentenfutter,
    (?!nootmuskaat|muskaat|muskaatnoot|kokos|aard|grond|pinda|genoten)*noot,
    (?!muskaat|kokos|aard|grond|pinda|genoten)*noten, noten*, nootjes, *nootjes,
    amandel*, *amandel*, hazelno*, *pasta van noten, pistache*, kastanje(?!champignon)*, pijnboompit*,
    amande*, damande*, noix, noisette*, dnoisette*, cajou, pistache*, pécan, châtaigne*, marron,
    marrons, pignon*, praliné, fruits à coque,
    almendra*, nuez, nueces, avellana*, anacardo*, pistacho*, pacana*, castaña*, piñón, piñones,
    frutos secos, marañón, turrón,
    mandorl*, noce, noci, nocciol(?:a|e|ina|ine), pistacchi*, anacardi*, pinoli, castagn*,
    frutta a guscio, frutta secca, torrone,
    mandula*, dió, diót, dióval, diós*, dióféle*, diókrém*, paradió*, kesudió*, pekándió*,
    (?!földi)*mogyoró*, pisztácia*, kesu*, gesztenye*, olajos mag*,
    миндал*, орех*, орешк*, грецк*, фундук*, кешью, фисташ*, пекан*, каштан*, марципан*, пралине`,
  safe: `noix de coco, noix de muscade, noix muscade, noix de saint jacques, noix de st jacques,
    nuez moscada, noce moscata, noc(?:e|i) di cocco,
    мускатн* орех*, орех* мускатн*, кокосов* орех*, орех* кокосов*, земляно* орех*`,
  cjk: `坚果, 堅果, 果仁, 杏仁, 核桃, 胡桃, 腰果, 开心果, 開心果, 榛, 夏威夷果, 碧根果, 栗, 松子,
    巴旦木, ナッツ, アーモンド, くるみ, クルミ, カシュー, ピスタチオ, ヘーゼル, マカダミア,
    ペカン, ピーカン, 松の実, 木の実, マジパン, プラリネ`,
  cjkSafe: `ピーナッツ, ココナッツ, ドーナッツ, バターナッツ, 落花生`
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
    пармезан*, моцарелл*, сгущ*, мороженое, морожен*`,
  always: `*molke*, *kasein*, weipoeder*, wei eiwit*, weiproteïne*, lactosérum*, caséine*,
    suero*, caseína*, siero*, caseina*, tejsavó*, kazein*, сыворот*, казеин*`,
  safe: `(?:mandel|soja|hafer|reis|kokos|cashew|hanf|erbsen|haselnuss|dinkel|nuss|pflanzen)(?:milch|drink|joghurt|jogurt|sahne|butter|cuisine)*,
    (?:kakao|erdnuss|erdnuß)butter*, butternuss*, butternusskürbis, butterbohne*,
    (?:amandel|soja|haver|rijst|kokos|cashew)(?:melk|yoghurt|room|drink)*,
    (?:pinda|noten|amandel|cashew|cacao|appel)(?:kaas|boter)*, room temperature,
    lait de (?:coco|soja|riz|cajou|noisette), lait damande, lait davoine, lait végétal,
    crème de (?:coco|marrons|tartre|cacao), beurre (?:de cacahuètes|de cacahuète|damande|de cacao|de karité|de cajou),
    leche de (?:coco|almendra|almendras|soja|avena|arroz), leche vegetal, nata de coco,
    crema de (?:cacahuete|cacahuate|maní|almendra|almendras), mantequilla de (?:maní|cacahuete|cacahuate|almendra|almendras),
    latte di (?:cocco|mandorla|mandorle|soia|riso|avena), latte vegetale, burro di (?:arachidi|mandorle|cacao|anacardi),
    (?:kókusz|mandula|szója|zab|rizs)(?:tej|ital|joghurt|tejszín)*, (?:kakaó|földimogyoró|mogyoró|mandula)vaj*,
    (?:кокосов*|соев*|миндальн*|овсян*|рисов*) (?:молок*|сливк*|йогурт*), (?:молок*|сливк*) (?:кокосов*|соев*|миндальн*|овсян*|рисов*)`,
  cjk: `奶, 乳, 牛奶, 酸奶, 奶酪, 芝士, 起司, 起士, 酪, 黄油, 黃油, 牛油, 忌廉, 优格, 優格, 牛乳, ミルク, チーズ, バター,
    ヨーグルト, クリーム, ホエイ, カゼイン, 練乳, 脱脂粉, ラッシー, プリン, アイスクリーム`,
  cjkSafe: `豆奶, 椰奶, 杏仁奶, 燕麦奶, 燕麥奶, 米奶, 腰果奶, 植物奶, 奶白菜, 奶油南瓜, 豆乳, 腐乳,
    椰乳, 乳鸽, 乳猪, 乳酸, 母乳化, 牛油果, ココナッツミルク, アーモンドミルク, オーツミルク,
    ソイミルク, ライスミルク, ピーナッツバター, アーモンドバター, ピーナツバター, バターナッツ,
    ココナッツクリーム, 豆乳ヨーグルト, 豆乳クリーム`
}

export const LACTOSE_TERMS: LocalTerms = {
  words: `*laktose*, *lactose*, lactosa, lattosio, laktóz*, лактоз*`,
  cjk: `乳糖, ラクトース`
}

export const EGG_TERMS: LocalTerms = {
  words: `ei, eier, eiern, eies, eier*, eiweiß*, eiweiss*, eigelb*, dotter,
    (?:rühr|spiegel|hühner|wachtel|frühstücks|oster|bio|voll|freiland)(?:ei|eier)*, *omelett*,
    eieren, eiwit*, eigeel, roerei*, spiegelei*,
    oeuf*, doeuf*, mayonnaise, omelette*,
    huevo*, mayonesa, merengue, tortilla (?:de patatas|española|francesa),
    uovo, uova, maionese, meringa*, albume*, tuorl*,
    tojás*, *tojás, rántotta, majonéz*, habcsók,
    яиц*, яйц*, яичн*, яичк*, омлет*, майонез*, меренг*`,
  safe: `eiweißreich*, eiweissreich*, eiweißarm*, eiwitrijk*, eiwitarm*`,
  cjk: `蛋, 卵, 玉子, たまご, タマゴ, エッグ, マヨネーズ, オムレツ, オムライス, メレンゲ`,
  cjkSafe: `蛋白质, 蛋白質, (?<![鸡雞鷄鸭鴨])蛋白粉, エッグプラント`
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
    вареник*, блин*, пирог*, пирож*, сухар*, лаваш*, батон*, спагетти, выпечк*, торт, торта`,
  always: `(?!buchweizen)*weizen*, tarwe*, *tarwe, *tarwe*, blé, froment, trigo, frumento,
    grano, búza*, *búza, пшениц*, пшеничн*, полба, полбы`,
  safe: `(?:mandel|kokos|reis|mais|hafer|buchweizen|kichererbsen|kartoffel|tapioka|soja)mehl,
    (?:reis|glas|zucchini)nudel*, (?:reis|mais)kuchen, reiswaffel*,
    (?:amandel|kokos|rijst|mais|haver|boekweit|kikkererwten)meel, rijstnoedels, rijstwafel*,
    farine de (?:riz|maïs|sarrasin|châtaigne|coco|pois chiche), farine damande,
    trigo sarraceno, harina de (?:arroz|maíz|avena|coco|almendra|almendras|garbanzo|garbanzos),
    fideos de arroz, (?:a|the|sheet|one|frying|sauce|stir) pan,
    pan (?:fried|seared|roasted|tossed|cooked|grilled|baked|juices),
    grano saraceno, farina di (?:riso|mais|avena|cocco|mandorle|ceci|castagne|grano saraceno),
    (?:rizs|kukorica|zab|hajdina|kókusz|mandula|csicseriborsó)(?:liszt|tészta)*,
    (?:рисовая|кукурузная|овсяная|гречневая|миндальная|кокосовая) мука, (?:рисовая|гречневая) лапша,
    (?:арахисовая|томатная|ореховая|миндальная|кунжутная) паста`,
  cjk: `小麦, 小麥, 全麦, 全麥, 面包, 麵包, 面条, 麵條, 面粉, 麵粉, 馒头, 包子, 饺, 餃, 馄饨, 面筋,
    意面, 意大利面, 通心粉, 拉面, 拉麵, 乌冬, 挂面, 汤面, 炒面, 凉面, 拌面, 面饼, 油条, 烙饼, 煎饼,
    馅饼, 饼干, 餅乾, 蛋糕, 吐司, 酱油, 醬油, 汉堡, 漢堡, 披萨, 麸, 三明治, 可颂, 贝果,
    パン, 麺, うどん, パスタ, スパゲッティ, スパゲティ, マカロニ, ラーメン, そうめん, そば,
    薄力粉, 強力粉, 中力粉, 醤油, しょうゆ, ベーグル, トースト, サンドイッチ, ピザ, クッキー,
    ビスケット, ケーキ, クラッカー, ワッフル, クレープ, ドーナツ, グラノーラ, クスクス, セイタン`,
  cjkSafe: `荞麦, 蕎麦粉, フライパン, パンプキン, パンナコッタ, パンチェッタ, ジャパン, 米麺,
    米パスタ, 米粉麺`
}

export const GLUTEN_TERMS: LocalTerms = {
  words: `gerste*, *gerste, roggen*, *roggen*, malz*, *malz, bier, *bier, graupen,
    gerst*, rogge*, mout, moutextract,
    orge, seigle, malt, bière*,
    cebada, centeno, malta, cerveza*,
    orzo, segale, malto, birra,
    árpa*, rozs, rozsliszt, rozskenyér, rozspehely, maláta*, sör, sört, sörrel,
    ячмен*, ячнев*, перлов*, рожь, ржи, ржан*, солод, солода, солодов*, пиво, пива, пивн*`,
  always: `*gluten*, *glutén*, glutine*, глютен*, клейковин*`,
  cjk: `大麦, 大麥, 黑麦, 黑麥, 麦芽, 麥芽, 啤酒, 麦片, 麥片, ライ麦, ビール, もち麦, 麦茶, 麸质, グルテン`,
  cjkSafe: `燕麦片, 燕麥片`
}

export const SOY_TERMS: LocalTerms = {
  words: `*soja*, soia, szója*, *szója*, соя, сои, сою, соей, соев*, тофу, мисо, темпе, эдамаме`,
  cjk: `大豆, 豆腐, 豆乳, 豆浆, 豆漿, 酱油, 醬油, 醤油, しょうゆ, 味噌, 味增, みそ, 毛豆, 黄豆, 黃豆,
    腐竹, 豆豉, 纳豆, 納豆, 枝豆, テンペ, 天贝, ソイ, 油揚げ, 厚揚げ, きな粉, 豆干, 腐乳, 大酱`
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
    горбуш*, икра, икры, минта*, судак*`,
  safe: `tintenfisch*, сельдере*, halloumi, halva, halvah, visje de`,
  cjk: `鱼, 魚, 鲑, 鮭, 鳕, 鱈, 鳀, 鲭, 鯖, 鲈, 鳗, 鰻, サーモン, 鮪, マグロ, まぐろ, ツナ, サバ, さば,
    鰹, かつお, カツオ, タラ, サケ, しゃけ, しらす, ちくわ, かまぼこ, だし, 出汁, 刺身, 寿司, すし,
    うなぎ, いわし, イワシ, 鰯, アジ, ブリ, 鯛, 秋刀魚, さんま, ししゃも, 明太子, たらこ, いくら,
    ツナ缶, ナンプラー`,
  cjkSafe: `鱿鱼, 章鱼, 墨鱼, 鲍鱼, 甲鱼, 鱿魚, 章魚, 墨魚, 鮑魚, タラゴン, アジア, アジアン,
    ブリトー, ブリオッシュ, 昆布だし, 野菜だし`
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
    осьминог*, морепродукт*, раки, раков, раками, каракатиц*`,
  cjk: `虾, 蝦, 蟹, 贝, 貝, 蛤, 蚝, 蠔, 牡蛎, 牡蠣, 鱿鱼, 鱿魚, 章鱼, 章魚, 墨鱼, 墨魚, 乌贼, 烏賊,
    扇贝, 青口, 蛏, 鲍, 鮑, 海鲜, 海鮮, 海老, えび, エビ, かに, カニ, ホタテ, ほたて, 帆立, あさり,
    アサリ, しじみ, はまぐり, ハマグリ, ムール, カキフライ, イカ, タコ, たこ焼, オイスター, シーフード,
    ロブスター`,
  cjkSafe: `タコス, タコライス, オイスターマッシュルーム`
}

export const SESAME_TERMS: LocalTerms = {
  words: `*sesam*, sésame, sésamo*, ajonjolí, szezám*, кунжут*, тахин*, хумус*, халв*, фалафел*,
    hoemoes, houmous, homous, humus*, falafel*`,
  cjk: `芝麻, 胡麻, 麻酱, 麻醬, 麻油, 香油, ごま, ゴマ, タヒニ, フムス, ファラフェル, ハルヴァ`
}

export const MUSTARD_TERMS: LocalTerms = {
  words: `*senf*, moutarde*, mostaza*, senape, mosterd*, *mosterd*, mustár*, горчиц*, горчичн*,
    mayonnaise, maionese, mayonesa, majonéz*, майонез*`,
  cjk: `芥末, 芥子, 黄芥, マスタード, からし, 辛子, マヨネーズ, 蛋黄酱, 美乃滋`
}

export const CELERY_TERMS: LocalTerms = {
  words: `*sellerie*, *brühe*, selderij*, *selderij*, *bouillon*, céleri*, apio, caldo*, sedano,
    brodo, zeller*, *zeller*, alaplé*, *húsleves*, сельдере*, бульон*`,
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
    葡萄干, 水果, 果汁, 果酱, 果醬, りんご, リンゴ, ナシ, マンゴー, スイカ, すいか, さくらんぼ,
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
    アンチョビ, スモーク, トマト, ほうれん草, なす, ナス, アボカド, いちご, イチゴ, チョコ, ココア,
    パルメザン, チェダー`,
  cjkSafe: `ハムス`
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
    (?:черный|черного|черным|белый) перец, (?:черного|черным|белого) перца`,
  cjk: `番茄, 西红柿, 土豆, 马铃薯, 馬鈴薯, 洋芋, 辣椒, 茄子, 甜椒, 彩椒, 青椒, 枸杞, 辣酱, トマト,
    じゃがいも, ジャガイモ, ポテト, ナス, なす, ピーマン, パプリカ, 唐辛子, ケチャップ, サルサ`,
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
    *uborka, *kolbász*,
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
  safe: `(?:a|the|sheet|one|frying|sauce|stir) pan, pan (?:fried|seared|roasted|tossed|cooked|grilled|baked|juices)`,
  cjk: `酵母, 面包, 麵包, 馒头, 包子, 披萨, 啤酒, 葡萄酒, 酱油, 醬油, 醤油, しょうゆ, パン, ピザ,
    ビール, ワイン, ベーグル, ドーナツ, トースト, サンドイッチ, イースト`,
  cjkSafe: `フライパン, パンプキン, パンナコッタ, パンチェッタ, ジャパン`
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
  cjkSafe: `咖啡豆, 肉豆蔻, 豆蔻, 香草豆, 可可豆, コーヒー豆`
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
    шампанск*, сидр, настойк*`,
  safe: `weinessig, wijnazijn, vinaigre de vin, vinagre de vino, aceto di vino`,
  cjk: `酒, ビール, ワイン, みりん, 味醂, 焼酎, リキュール, ウイスキー, ウォッカ, ラム酒, 料酒, サワー`,
  cjkSafe: `酒石`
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
  cjkSafe: `ハムス`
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
    свин*, ветчин*, бекон*, колбас*, сосиск*, сало, сала, салом, желатин*, грудинк*, буженин*`,
  safe: `(?:puten|hähnchen|hühner|geflügel|rinder|truthahn)(?:schinken|wurst|würstchen|salami|speck|hackfleisch)*,
    (?:kippen|kalkoen|runder)(?:worst|gehakt|spek)*, jamón de (?:pavo|pollo), свиристел*`,
  cjk: `猪, 豬, 培根, 火腿, 香肠, 香腸, 腊肠, 腊肉, 叉烧, 叉燒, 排骨, 肉松, 回锅肉, 五花肉, 明胶,
    肉, 豚, ポーク, ベーコン, ハム, ソーセージ, サラミ, チャーシュー, とんかつ, トンカツ, ゼラチン,
    ラード, 生ハム`,
  cjkSafe: `ハムス, 牛肉, 羊肉, 鸡胸肉, 鸡腿肉, 鸡肉, 雞肉, 鸭肉, 火鸡肉, 鱼肉, 蟹肉, 虾肉, 贝肉,
    鶏肉, 鳥肉, 鶏むね肉, 鶏もも肉, 果肉, 椰肉, 素肉, 肉桂, 肉豆蔻, 桂圆肉, 大豆肉, 牛ひき肉,
    鶏ひき肉, ラム肉, 鴨肉, 魚肉`
}

export const RED_MEAT_TERMS: LocalTerms = {
  words: `*fleisch*, rind, rinds*, rinder*, *steak*, lamm*, *lamm, kalb*, *kalb*, wildbret, hirsch*, reh(?:braten|rücken)*,
    ziege*, hammel*, frikadelle*, *bulette*, *hack, gulasch,
    vlees*, *vlees, rund, runder*, *biefstuk*, lam, lams*, kalfs*, hert(?:en)*, gehaktbal*,
    viande*, boeuf*, *bœuf, agneau, veau, gibier, cerf, chevreuil, bifteck*, mouton, entrecôte*,
    carne, carnes, res, ternera, vaca, cordero, venado, bistec*, filete de res, albóndiga*,
    manzo, vitello*, agnello, cervo, bistecc*, polpett(?:a|e),
    *hús, *húst, hússal, húsos*, húsból, húsgombóc*, marha*, bárány*, borjú*, szarvashús*, fasírt*, pörkölt*, gulyás*,
    мяс*, говя*, баранин*, баранин*, телят*, оленин*, стейк*, котлет*, фарш*, бифштекс*, козлят*`,
  safe: `(?:puten|hähnchen|hühner|geflügel|frucht)fleisch*, (?:thunfisch|lachs|tofu|blumenkohl|sellerie)steak*,
    (?:lemon|orange|lime|citrus) rind, (?:kippen|kalkoen|vrucht)vlees*, (?:kip|kalkoen)gehakt*, carne de (?:pavo|pollo|soja|coco),
    carne vegetale, (?:csirke|pulyka|szója)hús*, gyümölcshús*, (?:куриный|куриная|соевое|рыбные) (?:фарш|котлет*|мясо)`,
  cjk: `牛肉, 牛排, 牛腩, 牛柳, 肥牛, 羊肉, 羊排, 鹿肉, 肉, ビーフ, ステーキ, ラム肉, ラムチョップ,
    ミンチ, ハンバーグ, ハンバーガー, 汉堡`,
  cjkSafe: `鸡胸肉, 鸡腿肉, 鸡肉, 雞肉, 鸭肉, 火鸡肉, 鱼肉, 蟹肉, 虾肉, 贝肉, 鶏肉, 鳥肉, 鶏むね肉,
    鶏もも肉, 鶏ひき肉, 鴨肉, 魚肉, 果肉, 椰肉, 素肉, 肉桂, 肉豆蔻, 桂圆肉, 大豆肉, ツナステーキ,
    豆腐ステーキ`
}

export const POULTRY_TERMS: LocalTerms = {
  words: `*hähnchen*, *hühnchen*, *huhn(?!erei)*, *pute, puten*, truthahn*, ente, enten*, *entenbrust*, wildente*,
    gans, gänse*, geflügel*,
    kip, kip(?!pen ei)*, *kip, kippen(?!ei)*, kalkoen*, eend, eende*, gans, gevogelte,
    poulet*, dinde*, canard*, volaille*, pintade*,
    pollo, pavo, pato, ave, aves, pechuga*,
    tacchino*, anatra*, pollame, petto di pollo,
    csirke*, *csirke*, pulyka*, *pulyka*, kacsa*, kacsá*, liba*, libá*, baromfi*, tyúk*,
    куриц*, курин*, курочк*, цыпл*, индейк*, индюш*, утк*, утин*, гус*`,
  cjk: `鸡, 雞, 鷄, 鸭, 鴨, 鹅, 鵝, 鶏, 鳥肉, とり肉, チキン, ターキー, 七面鳥, 焼き鳥, からあげ, 唐揚げ`,
  cjkSafe: `鸡蛋, 雞蛋, 鸡尾酒, 雞尾酒, 鸡精, 鸭蛋, 鵝蛋, 鹅蛋, 鶏卵, チキンピー`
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
    riz, avoine, davoine, maïs, millet, sarrasin, semoule de maïs,
    arroz, avena, maíz, mijo, alforfón, trigo sarraceno,
    riso, mais, miglio, grano saraceno, risotto, polenta,
    rizs*, zab, zabpehely*, zabkása*, zabliszt*, kukorica*, köles*, hajdina*,
    рис, риса, рисом, рисов*, овес, овса, овсян*, кукуруз*, пшен*, киноа, гречк*, гречнев*`,
  cjk: `米, 饭, 飯, ライス, 燕麦, 燕麥, オーツ, オートミール, 玉米, コーン, 藜麦, キヌア, 小米, 荞麦, お粥, 粥`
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
    はちみつ, ハチミツ, りんご, リンゴ, ナシ, マンゴー, スイカ, レンズ, カリフラワー, きのこ,
    キノコ, しいたけ, マッシュルーム, アスパラ, カシュー, ピスタチオ`,
  cjkSafe: `咖啡豆, 肉豆蔻, 豆蔻, 香草豆, コーヒー豆`
}

export const EEL_TERMS: LocalTerms = {
  words: `aal, *aal(?:filet)*, wels, paling, anguille, poisson chat, anguila, bagre, anguilla,
    pesce gatto, angolna*, harcsa*, угорь, угря, угрем, сом, сома`,
  cjk: `鳗, 鰻, うなぎ, ウナギ, 鲶, ナマズ, 穴子, アナゴ`
}

// "Free from" and "vegan" labels of all the languages

export const PLANT_LABELS: Label = {
  before: `vegan*, pflanzlich*, rein pflanzlich*, vegetarisch*, plantaardig*, vegetarian*,
    vegetáriánus*, növényi, веганск*, растительн*, вегетарианск*, постн*`,
  after: `vegan(?:o|a|os|as|i|s)?, végétal(?:e|es)?, vegetal(?:es)?, vegetale, vegetali,
    végétarien*, vegetarian(?:o|a|os|as|i|e), веганск*, растительн*`,
  cjk: `纯素, 純素, 植物性, 植物, 素, ヴィーガン, ビーガン, ベジタリアン`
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
  before: `ei ?frei*, ei ?vrij*, tojásmentes*, tojás nélküli, безъяичн*`,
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
