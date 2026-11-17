# P1 – doladění animací, mimiky a fyziky: report (2026-11-17)

## 3. kolo: knoflík pod kravatou, kravata při chůzi, poslední cyklus sukně

Srovnání: `D:\AI\AIRA-Next-data\test-runs\comparison-2026-11-17\button.png`, `skirt2-a.png`, `skirt2-b.png`.
Modely pro srovnání: `esper-zero-before-skirt2.vrm` (stav před cyklem sukně).

### Knoflík pod kravatou (`tools/analyze_button.py`)

- Knoflíky jsou samostatné disky ~8 mm (dva díly: čepička a obroučka) na přední straně košile, skinované na hrudník.
  Pod kravatou jich je pět (výšky 1,25–1,31 m); jejich přední plocha stála až ~1 cm před zadní plochou kravaty, takže
  jí prosvítaly.
- Oprava v převodníku (`tuck_buttons_under_tie`): jen knoflíky úplně zakryté kravatou se posunou dozadu přesně o tolik,
  aby ležely 1 mm za zadní plochou kravaty (3,4–6,8 mm). Košile, kravata ani její fyzika se nemění; ostatní knoflíky
  zůstaly. Ověřeno zepředu, z boku i při chůzi: knoflík už neprosvítá.

### Kravata při chůzi (nalezeno při kontrole knoflíku)

- Detail zepředu ukázal, že při chůzi se střed kravaty **zanořil do hrudníku** (viditelný jen uzel a špička). Kolidery
  stály jen v ose těla; kravata se při chůzi vychýlí do strany na poprsí, které je vpředu výš než střed.
- Oprava: mřížka 24 koulí přes celou přední plochu hrudníku (x −6…+6 cm, y 1,17–1,33 m), povrch každé o stejnou hloubku
  pod povrchem košile, v jaké vedou kosti kravaty (v klidu se nic neposune). Při chůzi zepředu teď kravata zůstává
  celá na hrudi a jen se pohupuje; průnik do hrudníku 0 mm ve všech krocích testu `cloth`.

### Sukně – jeden cílený cyklus (`skirtCheck`: skinované vrcholy sukně proti zužujícímu se modelu stehna)

Které části se překrývaly (před cyklem): hlavně **přední díly** – střední `qunF`, levý/pravý `qunA`, `peplumA`.
Jsou ~5 cm široké, ale kolize hlídá jen jejich střední klouby, takže okraje dílů projížděly stehnem.

Změny: přední díly „tlustší“ kolize (hitRadius 3 cm místo 1,5 cm, pokryje šířku dílu) a poddajnější (tuhost 0,65,
gravitace 0,15), aby se přes zvednuté stehno přehnuly; koule stehen se zmenšují jen tam, kde by se v klidu dotkly
konkrétního kloubu (podle jeho vlastní tloušťky). Skinning sukně je čistý (žádné váhy na nohou) – neměnil se.

| Situace (průměr vrcholů sukně ve stehně, ze 2 237 kontrolovaných) | Před | Po |
|---|---|---|
| Stoj | 2 | 6 (ozdobná kravatka sukně) |
| Sezení s překříženýma nohama | 110 | **50** |
| Vstávání v předklonu | 63 | 54 |
| Poklona | 6 | 9 |
| Female Standing Pose (noha dozadu) | 55 | **7** |
| Rumba / Snake / Breakdance | 21 / 66 / 38 | **14 / 44 / 12** |
| Chůze | 53 | **21** |
| Rychlé změny | 83 | **34** |

Vzhled: ve stoji sukně neodstává (snímky před/po shodné), sezení, poklona a Female Standing Pose vypadají stejně –
změna je jen v průnicích. Cyklus ponechán.

### Zbývající nedostatky (přijaté, k pozdějšímu návratu)

1. Vstávání ze sedu v hlubokém předklonu: přední díl `qunF` stále protíná stehna (průměr 54 vrcholů) – stehna jsou
   v této fázi silně ohnutá pod sukní; řešit by šlo jen simulací celé plochy (ne kloubů), což by zkomplikovalo systém.
2. Sezení s překříženýma nohama: levý přední díl `qunA` částečně ve stehně (≈ 50 vrcholů, dříve 110).
3. Tanec Snake: střední přední díl při rychlých výkopech (≈ 44 vrcholů).
4. Ozdobná kravatka na boku sukně (`qunTie`) se při zvednuté noze dotkne stehna (kloub až 13 mm, 4–6 vrcholů).

## 2. kolo: kravata, sukně, emoce, přemýšlení (podle tvých snímků z vizuální kontroly)

Srovnávací snímky před/po: `D:\AI\AIRA-Next-data\test-runs\comparison-2026-11-17\` (`tie.png`, `skirt.png`,
`faces.png`, `emotions-after-zoom.png`). Model „před“ zůstal pro srovnání jako
`models/esper-zero/esper-zero-before-cloth-fix.vrm`. Konečné měření: běh `cloth-2026-11-17T18-40-05-327Z`.

### Kravata – analýza příčiny (`tools/analyze_tie_deep.py`)

| Kontrola | Zjištění |
|---|---|
| Vrcholy a váhy po celé délce | 425 vrcholů (geometrie kravaty jako souvislý celek), **0 bez váhy**. Uzel: Spine2 59 % + tie_001 36 % (pevně na hrudníku). Délka pokrytá kostmi 001–005; spodních 6 cm nese tie_005 (99 %). Kostra tedy nechybí. |
| Bind pose, inverse bind matrices | Geometrie kravaty ve zdroji (GLB, cm) a ve VRM (m) **shodná** (bbox i rozložení vah na milimetr) – převod FBX→VRM ji nezměnil. V klidové póze leží na košili (mezera −27 až +14 mm, tj. přiléhá; pod poprsím přirozeně visí). |
| Kosti řetězce | 001→004 vedou podél svahu hrudníku (0, −0,67, 0,74), 004→005 strměji. **005 → 005_end mířilo (0, 0,06, −1): přímo dozadu do hrudníku**, zatímco geometrie pod 005 visí dolů (0, −1, −0,06). |
| Souřadnice simulace | three-vrm počítá ve světových souřadnicích, gravitace (0, −1, 0) svět, kolidery v lokálu kosti – správně. Problém byl ve vstupních datech simulace. |

**Příčina 1 (převodník):** poslední segment pružiny má klidový směr kost→koncová kost. Koncové kosti nemají váhy a
jejich polohu převodník bral ze zdrojové hierarchie (nesmyslná). Gravitace stočila „dozadu mířící“ segment dolů → kost
005 se otočila o ~90° → spodní část kravaty trčela vodorovně dopředu (tvůj první snímek).
**Příčina 2 (kolidery):** kosti kravaty vedou 1,5–2 cm *pod* povrchem látky; koule kolideru stály na povrchu košile, takže
už v klidu tlačily kosti ~2 cm ven → celá kravata odstávala.

**Oprava:** koncové kosti řetězců s fyzikou se umísťují podle geometrie, kterou rodičovská kost nese (`fix_end_bones`:
tie_005_end teď (0, −1, −0,04), 6,1 cm; 43 koncových kostí vlasů, sukně a kravat). Kolidery kravaty stojí těsně za
klidovými polohami jejích kostí (10 koulí na Spine2) – v klidu se nedotýkají, jen brání pohybu dovnitř. Žádné nové
pružiny; parametry kravaty beze změny.

**Ověření krok za krokem** (šikmý pohled 60°, živě v Edge): bez fyziky leží na košili → jen gravitace (bez kolizí)
leží → plná fyzika leží (odstup 9 mm) → idle 8 mm → chůze 8 mm (pohupuje se) → poklona: odpadne od těla → otočení 8 mm →
sezení 11 mm → rychlé přechody: při předklonu (vstávání ze sedu) odpadne, jinak leží. **Průnik do hrudníku 0 mm ve všech.**

### Sukně – analýza a oprava (`tools/analyze_skirt.py`)

| Kontrola | Zjištění |
|---|---|
| Kostra a skinning | 17 řetězců (qunA–F vlevo/střed/vpravo, peplum, qunTie), 7 140 vrcholů, **žádný vrchol sukně nemá váhu na kostech nohou** – skinning je čistý. |
| Kolidery nohou | Jedna kapsle r 55 mm na stehno; skutečné stehno má r 72–78 mm u kyčle → 47 mm u kolena ⇒ noha vnikla 2–3 cm do sukně dřív, než kolize zabrala. |
| Pružiny | Tuhost 1,6, gravitace 0,03 = tuhá skořepina, na nohy nereagovala. |
| Větvení | Řetězec Bn_r_qunD se větví (asymetrický zadní díl); oba řetězce sdílely kořen ⇒ **dvě pružiny přepisovaly rotaci téhož kloubu** (podobně jedna větev vlasů). |

**Oprava:** 6 koulí na každé stehno podle naměřeného průřezu (67–72 mm u kyčle → 46–49 mm u kolena), každá zmenšená tak,
aby se v klidu nedotkla žádného kloubu sukně; sukně tuhost 1,0, gravitace 0,12, tlumení 0,6, poloměr 15 mm (látka, která
drží tvar, ale ustoupí noze); větve jako samostatné řetězce (43 → 41); ozdobná kravatka sukně vlastní parametry.

**Měření (klouby sukně uvnitř stehna, hloubka / počet snímků; před → po):**

| Situace | Před | Po |
|---|---|---|
| Stoj, idle | 0 | 0 |
| Chůze (zepředu / z boku) | 0 / 0 (nový model před opravou větví 16 mm / 48 sn.) | **0 / 0** |
| Sezení s překříženýma nohama | 0 | 0 |
| Zvednutí nohy | 9 mm | **8 mm** (jen ozdobná kravatka, 0 snímků nad 1 cm) |
| Kop (breakdance) | 16 mm / 18 sn. | 15 mm / 15 sn. |
| Rychlé změny | 13 mm / 35 sn. | **10 mm / 9 sn.** |

Vizuálně (`skirt.png`): při chůzi z boku už zadní díl nezajíždí do stehna, při zvednutí nohy se okraj o nohu opírá,
při kopu se sukně zvedá se stehny. Zbytky při kopu v breakdance (taneční klip, jen na požádání) – viz nedostatky.
Měření kontroluje klouby, ne celou síť; plochy mezi klouby mohou stehno lehce protnout (proto i snímky).

### Emoce

| Nový název | Původ | Popis |
|---|---|---|
| **Angry** | dosavadní „Sad“ (podle tebe působil naštvaně) | těžká rovná víčka, koutky dolů; postoj: ramena nahoru |
| **Disgust** (nové jméno) | dosavadní „Angry“ + jednostranný úšklebek | zvednutý horní ret a koutek vlevo, přimhouřené oči, napjatá tvář; hlava odtažená a odvrácená |
| **Sad** (nový) | — | víčka svěšená k **vnějším** koutkům, vnitřní zvednutá (tare-me), koutky dolů, lehké našpulení, pohled mírně dolů, skleslá ramena |

### Thinking

Dříve: pohled trvale odvrácený nahoru (působilo nezaujatě). Nyní: pohled putuje mezi několika místy (nahoru vlevo,
nahoru vpravo, dolů) a **pravidelně se krátce vrací k uživateli**; náklon hlavy se mění s pohledem (±7°); výraz
zamyšlení pomalu sílí a slábne (0,45–0,7); ruka u brady z klipu Thinking (horní polovina těla) se pohybuje. Ověřeno
18 snímky po 0,6 s (`faces-2026-11-17T18-29-23-658Z`, f047–f064).

### Regrese (živě, po všech změnách)

Situace: 233–240 snímků/s, p99 ≤ 6,4 ms, kravata 0 mm průniku, sukně max 8 mm. Rychlé přechody: bez skoků v jednom snímku
(nejrychlejší kost 1 691°/s = plynulý pohyb ruky při gestu přerušujícím přemýšlení); kravata odpadá od těla jen při
předklonu. VRM self-test 29/29.

### Zbývající nedostatky (2. kolo)

1. Kop v breakdance a rychlé taneční změny: klouby sukně až 15 mm ve stehně v ~15 snímcích (tanec jen na požádání).
2. Síť sukně mezi klouby může stehno při extrémních pózách lehce protnout (fyzika pracuje s klouby, ne s plochou).
3. Měření smutku/zlosti je vizuální; posouzení přirozenosti je na tobě.

---

# 1. kolo

Prototyp: `prototypes/p1-vrm`. Model Esper Zero, převodník VRM a funkční části z P1 zůstaly; P2 nezahájeno.

## Jak se testovalo

- **Živě v reálném čase:** skutečné okno Microsoft Edge 157 s viditelnou aktivní kartou (vlastní dočasný profil,
  tvůj profil Edge nedotčen), `tools/run_live_test.ps1`. Stránka v režimu `?test=…` měří **každý snímek** a posílá
  výsledky a průběžné snímky na lokální server (`AIRA-Next-data/test-runs/<běh>/`). Detekce zakrytí okna je
  vypnutá, aby se vykreslovalo plnou rychlostí, i když okno překryje jiné okno; karta zůstává aktivní a
  `document.visibilityState = visible` (zapsáno v každém výsledku).
- **Měřeno každý snímek** (`src/harness.js`): ruka v trupu, ruka v hlavě, předloktí v trupu, překryv stehen,
  natočení hlavy proti hrudníku (> 70°), zkroucení trupu (> 45°), zkroucení zápěstí proti kosti předloktí (> 70°),
  skok rotace libovolné kosti (> 900°/s, se záznamem kdy a v jakém klipu), kravata: průnik do hrudníku a odstup
  horní části od hrudníku (levitace).
- **Snímky pohybu:** 5 snímků na klip, filmové pásy po 0,5–1 s u scénářů, 10 snímků/s u řeči
  (`tools/contact_sheet.py` je skládá do přehledů).
- Scénáře: `clips` (každý klip zvlášť), `situations`, `tie`, `faces`, `rapid` (rychlé přechody), `long` (dlouhý běh).

## Opravené problémy

| # | Problém (tvůj popis / měření) | Příčina | Oprava |
|---|---|---|---|
| 1 | **Idle: hlava a ruce se protáčejí a procházejí tělem** (měřeno: hlava proti hrudníku až 180°, rameno skok 42 000°/s, předloktí v trupu 192 snímků) | `AnimationMixer` zapisuje do kosti jen při změně hodnoty; procedurální vrstva násobila rotaci přímo v kosti, takže se přídavky (dýchání, natočení hlavy) u držených hodnot **sčítaly snímek po snímku** | Vrstva vždy začíná z posledního výstupu mixeru (`mixerPose`) a odchylky počítá znovu; nic se nesčítá. Po opravě Idle: hlava ≤ 9°, 0 průniků, 0 skoků |
| 2 | **Female Standing Pose: trup a hlava se otáčejí** | Stejná chyba (1) + soubor Mixamo je ve skutečnosti módní póza (boky natočené ~80°, noha zvednutá dozadu) – jako neutrální postoj nepoužitelná | Nový **neutrální postoj** (`life.js`, klip „Neutral“): uvolněné paže mírně před tělem, měkké lokty, váha lehce na pravé noze, rovný trup a hlava. Jemné pohyby procedurálně: dýchání, pomalé přenášení váhy (~11 s) vyrovnané páteří, mikropohyby hlavy. Female Standing Pose zůstala v katalogu jen jako póza |
| 3 | Skok paže o 23° v jednom snímku, když gesto přišlo během přechodu | three.js `fadeOut`/`crossFadeTo` začíná vždy od váhy 1 | Vlastní prolínání vah (`director.js`): všechny aktivní akce lineárně z **aktuální** váhy k cíli; součet vah zůstává 1 i při přerušeném přechodu. Rychlé přechody: max. 1 037°/s jen na špičce prstu v plynulém pohybu (dříve 7 226°/s skokem) |
| 4 | Kosti bez klipu přecházely skokem | Neutrální póza řídila jen část kostí | Neutrální póza řídí všech 54 kostí; každý klip si chybějící kosti doplní z neutrální pózy (`completeClip`) |
| 5 | „Zkroucený bonbon“ na zápěstí (Look Around: 273 snímků > 100°) | Kosti `Bone-*-ForeArm-Twist` řídí ve hře omezovače, humanoidní klipy je nehýbou | `twist.js` rozkládá rotaci ruky kolem osy předloktí na tyto kosti (30 % + 35 %); zbytkové zkroucení všech klipů ≤ 46°, 0 snímků nad limit |
| 6 | **Kravata visí ve vzduchu** | Kolider hrudníku byl jedna kapsle (Spine2→Neck, r 9 cm), která u krku vyčnívala **před** košili (povrch tam jen 4–8 cm před páteří) a držela kravatu ve vzduchu; pružina kravaty měla tuhost 1,0 a gravitaci 0,05 | Kravata má vlastní kosti (`Bn_r_tie_001–005`, uzel u krku → vrchol poprsí) – využity. Převodník staví **9 koulí podle změřené přední plochy košile** (výšky 1,08–1,35 m). Kravata: tuhost 0,35, gravitace 0,55, tlumení 0,75, poloměr 8 mm |
| 7 | Mixamo „Thinking“ se otáčí bokem a kříží nohy | Je to celé „představení“ | Odvozený klip „Thinking (upper body)“: ruce z klipu (ruka u brady), hlava a trup ztlumené na 40–50 %, nohy a boky z neutrálního postoje |
| 8 | Postava při přechodech klouzala | Horizontální posun boků v Mixamo | Animace přehrávané na místě (výška boků zachována) |
| 9 | Emoce slabé | Malé pózy kostí; obočí kryje ofina | Přepracované výrazy (`face_poses.py`), viz níže |
| 11 | Dlouhý běh: v akcích nečinnosti hluboký předklon, hlava 62°, překřížené nohy, kravata odlétá (48 mm) | „Look Around“ je na postavu zobrazenou celý den příliš výrazná | Vyřazena z automatických akcí (zůstává protažení krku a paží); ověřovací 5min běh viz níže |
| 10 | Ústa příliš otevřená, hranatá, mechanická | Plné pózy, rychlé skoky mezi tvary | Menší tvary, strop 0,45–0,62, kulaté o/u, plynulé prolínání sousedních samohlásek, otevírání podle **skutečného zvuku** |

## Systém situací (`catalog.js`, `director.js`)

Animace se vybírají podle situace a kontextu, ne náhodně (varianty se střídají po pořadí):

| Situace | Tělo | Postoj (procedurální) | Pohled |
|---|---|---|---|
| Idle | neutrální postoj; po 25 s nečinnosti a s pauzou 40 s: protažení krku ↔ protažení paží | — | za kurzorem, sakády |
| Listening | neutrální postoj | hlava mírně nakloněná a vpřed, hrudník vpřed | na uživatele |
| Thinking | „Thinking (upper body)“ | hlava nakloněná, mírně vzhůru | stranou nahoru |
| Speaking | neutrální postoj | pohyb hlavy podle energie řeči, pomalé pohupování | na uživatele, krátké odvrácení |
| Greeting | „Standing Greeting“ / „Original_Greeting“ jednou, pak zpět | — | — |
| Relaxed | herní „Original_Idle“ (ruka v bok) | ramena dolů | — |
| Sitting | „Sitting down“ jednou a drží; odchod přes „Sit To Stand“ | — | — |
| Happy / Sad / Angry / Confused / Surprised | (beze změny těla) | radost: hrudník nahoru; smutek: ramena dopředu a dolů; zlost: ramena nahoru; zmatení: náklon hlavy | — |

- Gesta (pozdrav, poděkování) jsou jednorázová a vrací se do základu situace; při sezení se nespouští.
- Tance jen na výslovný požadavek. Chůze, ležení a visení jsou v katalogu vyhrazené (potřebují pohyb okna,
  podlahu či úchyt – P4/E4).

## Emoce (snímky: `test-runs/faces-*`)

| Emoce | Jak je udělaná (váha 0,8) |
|---|---|
| Happy | „usmívající se oči“ (dolní víčka nahoru), zvednuté tváře, koutky nahoru a do stran, mírně pootevřená ústa |
| Sad | vnitřní obočí nahoru, svěšená horní víčka, koutky dolů, „špulení“ dolního rtu, ramena dopředu |
| Angry | obočí do V a k sobě, spuštěná horní a zvednutá dolní víčka (pohled „zpod obočí“), sevřené rty, napjaté tváře |
| Thinking | jedno obočí nahoru, druhé oko přimhouřené, ústa posunutá do strany a sevřená, náklon hlavy |
| Confused | nesouměrné obočí, jedno oko víc otevřené, pootevřená nerovná ústa, náklon hlavy |
| Surprised, Relaxed | ponechány, jemně doladěny |

Obočí je u tohoto modelu z velké části pod ofinou; emoce proto nesou hlavně víčka, tváře a ústa.

## Mluvení (`speech.js`)

- Skutečný hlas AIRY (Pocket TTS, tři ukázkové věty v `AIRA-Next-data/speech`). Otevření úst sleduje **obálku
  hlasitosti přehrávaného bufferu** (10 ms, kompenzace `outputLatency`) → synchronní se zvukem.
- Tvar samohlásky: slabičné vrcholy obálky se v pořadí přiřadí samohláskám věty (dvojhlásky ou/au/eu = 1 slabika),
  mezi sousedními se plynule prolíná; mezi slabikami se ústa přirozeně přivírají, v pauzách zavřou.
- Pohyb hlavy během řeči: drobná kývnutí podle energie řeči a pomalé pohupování; pohled občas krátce uhne.
- Plné rozpoznání samohlásek ze zvuku (wLipSync) zůstává v P3.

## Výsledky měření (Edge, karta viditelná, RTX 4070, monitor ~240 Hz)

| Test | Výsledek |
|---|---|
| Plynulost | 227–239 snímků/s, p50 4,2 ms, p99 4,6–6,1 ms ve všech scénářích (limit obnovovací frekvence) |
| Idle / neutrální postoj | hlava ≤ 9° / ≤ 2°, 0 průniků, 0 skoků, 0 zkroucení |
| Všech 24 klipů (20 Mixamo, 2 herní, odvozený Thinking, neutrální) | ruka/předloktí v trupu: 0 ve všech; zkroucení zápěstí ≤ 46° (limit 70°); viz tabulka níže |
| Situace (16 kroků, 64 snímků) | plynulé přechody; kravata 0 mm průnik |
| Rychlé přechody (20 změn po 0,3–1,2 s) | 0 skoků těla; jen plynulý pohyb prstu při vstávání (1 037°/s); 2 snímky kravata 15 mm v hrudníku při hlubokém předklonu |
| Kravata (stoj, idle, chůze, poklona, otočení, sezení, rychlé přechody) | stoj/idle: leží na hrudi (odstup 8 mm), pod poprsím visí; chůze: pohupuje se se zpožděním; poklona: gravitací odpadne od hrudi; sezení: leží na hrudi; průnik 0 mm kromě krátkých hlubokých předklonů (≤ 15 mm) |
| Dlouhý běh 10 min (idle s automatickými akcemi) | 238–240 snímků/s po celou dobu, p99 4,6–5,5 ms; JS heap 42–64 MB bez růstu, 14 textur konstantně (žádné úniky). Okno bylo ~10 s skryté (zaznamenáno, vyřazeno z měření). Nalezeno: akce „Look Around“ → viz oprava 11 |
| Ověřovací běh 5 min po opravě 11 | okno viditelné celou dobu; 237–240 snímků/s, p99 ≤ 5,1 ms; heap 41–69 MB bez růstu; **0 příznaků** (průniky, překryv stehen, zkroucení, skoky, kravata); hlava max. 40° (protažení krku), kravata odstup ≤ 14 mm, průnik 0 mm, nejrychlejší kost 660°/s |

### Jednotlivé klipy Mixamo (každý zvlášť, 5 snímků + měření)

| Klip | Výsledek | Použití |
|---|---|---|
| Standing Greeting, Standing Greeting (1) | v pořádku | pozdrav |
| Thankful | v pořádku | poděkování |
| Thinking | v pořádku (celé představení s otočením) | odvozená horní polovina → přemýšlení |
| Neck Stretching, Arm Stretching | v pořádku | akce při dlouhé nečinnosti |
| Look Around | hluboký předklon, hlava až 62°, nohy se kříží | vyřazeno po dlouhém běhu |
| Waving | mává oběma rukama nad hlavou | vyhrazeno (příliš velké pro pozdrav) |
| Sitting down / Sit To Stand | v pořádku; překřížené nohy se počítají jako „překryv stehen“ (záměr) | sezení |
| Rumba, Snake Hip Hop, Breakdance Uprock | taneční pohyby v pořádku; při Breakdance a Snake kravata odlétá od těla (rychlý pohyb, odstup do 48 mm) | jen na požádání |
| Walking, Female Start/Stop Walking | v pořádku na místě | vyhrazeno (pohyb okna – P4) |
| Laying Idle, Situp To Idle, Stand To Freehang | potřebují podlahu / úchyt nad hlavou | vyhrazeno |
| Female Standing Pose | módní póza s nohou dozadu | vyhrazeno |

Velké skoky v testu jednotlivých klipů (až 42 000°/s) vznikaly jen na švu smyčky u jednorázových klipů, které test
přehrával dokola; režisér je přehrává jednou. U smyčkových základů (Original_Idle, neutrální) skoky nejsou.

## Zbývající nedostatky

1. Při velmi hlubokém předklonu (vstávání, Look Around) může kravata krátce zajet do hrudníku (≤ 15 mm).
2. Hrot kravaty se při chůzi občas mírně stočí.
3. Tvar samohlásek se zatím odhaduje z textu přiřazeného ke slabikám zvuku; přesné rozpoznání ze zvuku = P3.
4. Pocket TTS v jednom požadavku vynechal třetí větu ukázky (aplikace posílá věty po jedné, tam se to neprojeví).
5. Emoce „Thinking“ a „Confused“ jsou v detailu jemné; obočí je pod ofinou.
6. Oči při velkém otočení hlavy (akce nečinnosti) občas přeskočí rychleji, než je u lidských sakád obvyklé
   (jednou 4 758°/s v 10min běhu).
7. Hodnocení „přirozenosti“ je subjektivní – snímky a měření ji podporují, ale konečné slovo je tvoje.

## Jak si to prohlédnout

```bash
py D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py
```

Otevři `http://127.0.0.1:5173/`. Panel: **Situace** (nečinná, poslouchá, přemýšlí, mluví, odpočívá, sedí),
**Emoce** se silou, **Gesta**, **Řeč** (tři věty skutečným hlasem AIRY), tvary úst, kamera. Klip napřímo a
přepínače fyziky/dýchání jsou v sekci Diagnostika.
