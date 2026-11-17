# P1 – doladění animací, mimiky a fyziky: report (2026-11-17)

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
