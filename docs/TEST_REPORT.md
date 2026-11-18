# AIRA Next – test report

## 2026-11-18 – P5 kritická oprava (vypadávání vět, tělo, identita)

Podrobně v `docs/P5_CRITICAL_FIX_REPORT.md`.
- **Příčina vypadávání:** Pocket TTS končí po první větě bloku, na číslici a na pomlčce (změřeno přepisem zvuku). Dále se slepovaly věty před nástrojem a tečka v názvu ukončila větu. Oprava: jedna věta na požadavek, čísla a zkratky slovy, věta před nástrojem do řeči hned.
- **Hlasový rozhovor** 4,1 min / 40 vět: 0 ztrát textu, kontrola zvuku bez výpadku úseku.
- **Sada 14:** 1 náhodný výpadek Pocketu (zachycen kontrolou).
- **Tělo:** každý pokyn i oznámený pohyb se provedl a animační systém ho potvrdil (sednout, tanec vsedě, vstát + protáhnout se, úklona, uvolnit se).
- **„Přestaň mluvit“** 0,43–0,76 s, bez nové odpovědi (9 běhů). Identita konzistentní, pravdivě k otázce na AI.
- **Regrese** P5 a P1–P3 bez změny; `EngineCheck` 74/74.
- **Nedostatky:** rod a tvary modelu 9B, prodleva přemýšlení u nástrojů, nedeterminismus Pocketu; neověřen skutečný mikrofon.

## 2026-11-18 – konverzace, tělo, přerušování, nástroje, backend

Podrobně v `docs/CONVERSATION_QUALITY_REPORT.md`.
- **Samokontroly:** `EngineCheck` 52/52, `CueTrackerCheck` ok.
- **Sada 14 případů** (běžný Edge, qwen3.5:9b, 3 běhy):
  - v závěrečném běhu tanec, sezení, internet, selhání nástroje a neznámý pohyb proběhly správně;
  - Stop povel bez nové odpovědi;
  - pauza 1,3 s spojena do jedné otázky;
  - 0 opakovaných pozdravů.
- **Slabiny modelu:** mužský rod, občasné tvary, 1× chybné „na co jsem se ptal“.
- **Regrese:**
  - P5: ústa −10 až +10 ms, gesta 0–3 ms, Stop 4 ms, barge-in 293 ms, 0 falešných přerušení;
  - `cues` 11/11, `rapid` 0 skoků, `voices` 3/3, `lipsync` jako P3.
- **Backend:**
  - Pocket 0 varování o tokenech;
  - 10054 bez výpisů chyb;
  - STT turbo na GPU 0,28 s (CPU small 1,93 s), chybovost 0,20 (0,35).
- **Neověřeno:** P4 se skutečnou myší (nespuštěn), skutečný mikrofon, Qwen `english`.

## 2026-11-18 – P5 oprava po živém testu (běžný Edge, bez výjimky pro autoplay)

- Samostatná postava bez jádra: připravená 2,7 s, hýbe se. Jádro neběží: postava běží, stav v panelu, nový pokus po 3 s;
  jádro spuštěné později se připojí samo.
- Odemčení zvuku prvním kliknutím (přes DevTools testovacího prohlížeče): 31 položek ve frontě, 100 % bajtů přehráno (3 běhy).
- Streamovaný hlas: gesta 0–4 ms, emoce 0 ms, ústa −10 až +10 ms; Stop 10 ms; barge-in 254 ms; 0 falešných přerušení.
- Regrese: `rapid`, `cues`, kontaktní listy gest (běžný Edge), `voices`, `lipsync`, validátor, `CueTrackerCheck`, P4 34/35.
- Dlouhý běh 15 min: halda 46–70 MB bez trendu, 0 výpadků, 0 odpojení, 0 chyb, 238,5–240 fps.

## 2026-11-18 – P5 jádro, streamovaná řeč, přerušování

`prototypes/p5-core/p5_test.ps1` (Edge, Ollama qwen3.5:9b, Whisper, Pocket TTS naživo; mikrofon testovací), podrobně `docs/P5_REPORT.md`:
- Gesto po začátku slyšené věty 0–3 ms (18/19), emoce 0–5 ms, ústa −10 až +20 ms (r 0,79–0,89).
- Stop → ticho 5 ms; barge-in 250–306 ms; falešné přerušení zbytkovou ozvěnou 0; navazování vět bez výpadku.
- `CueTrackerCheck` (skutečný parser a segmentér AIRY, rozsekání po 1–7 znacích) ok.
- Regrese: `rapid`, `cues`, `voices`, `lipsync`, validátor katalogu, P4 34/35 (artefakt sondy `got=none`).

Neověřeno: skutečný mikrofon + reproduktory + potlačení ozvěny (`p5_live.ps1`, uživatel).

## 2026-11-18 – P4 overlay okno

`prototypes/p4-overlay/tools/p4_test.ps1`, skutečné vstupy myši, dva monitory (2560×1440, 1920×1080, 100 %).
- Klikání skrz / na postavu: 35/35 (2× po sobě).
- Tažení přesně; okno puštěné mimo obrazovku se vrátí; Ctrl + kolečko ×0,827 po 2 krocích, nohy na místě.
- Přetažení mezi monitory: funguje.
- 60 fps: VRAM 201 MB, CPU 1,6 %, GPU 3 %. 30 fps: VRAM 201 MB, CPU 1,0 %.
- `voices`: profil podle hlasu (pocket-cs → wLipSync, qwen-en a xtts-cs → RMS) 3/3.

Neověřeno: skutečně rozdílné škálování monitorů (systémové nastavení).
Platforma testů: Windows 10 Home 22H2 (19045) = jediná cílová platforma (architektura kap. 11.6).

## 2026-11-18 – P3 synchronizace rtů

Podrobnosti v `docs/P3_REPORT.md`. Edge, viditelné okno, výstupní latence zařízení 56 ms.
- Kalibrace: 24 kombinací parametrů; vybraný profil 79 % správně po oknech na oddělených slovech.
- Za chodu (převažující tvar): A 100 %, E 92 %, I 100 %, O 59 %, U 95 %.
- Posun úst proti slyšenému zvuku (vnitřní): −60 až +30 ms, medián 0 ms; RMS −5 až +20 ms.
- Na videu: wLipSync − RMS medián −5 ms, 29/32 vět v ±40 ms.
- Ústa zavřená v pauzách ≥ 100 ms: 92–100 %.
- Regrese: `rapid` 0 skoků, kravata 0 mm; `cues` 11/11; validátor katalogu ok.

Neověřeno: nahrávka obrazovky s reálným zvukem z reproduktorů (OBS); posouzení uživatelem.

## 2026-11-17 – P2 vrstvy animace

Vše ve viditelném okně Edge, podrobnosti v `docs/P2_REPORT.md`:
- `demo` 125 s: 239,6 fps, p99 5,6 ms, kravata 0 mm, průniky rukou 0, skoky těla ≤ 3 hraniční snímky (≤ 4,7° za snímek).
- `interrupt` 5 kol: průniky 0, zápěstí ≤ 35°, skoky 0–3 hraniční snímky za kolo.
- `rapid` (regrese P1): 0 skoků, kravata 0 mm.
- `cues` 11/11, `validate_catalog.py --self-test` ok, 46 kontaktních listů gest.
- Video 124,5 s se zvukem 124,4 s (ověřeno přes `video-sheet.html`).

Neověřeno: schválení vzhledu gest uživatelem (nahrávka); gesta se živou streamovanou řečí (P5).

## 2026-11-17 – P1 doladění animací (živé testy)

Živě v okně Microsoft Edge 157 s viditelnou kartou, měření každého snímku, výsledky v
`AIRA-Next-data/test-runs/`. Shrnutí a tabulky: `docs/P1_ANIMATION_REPORT.md`.
- Scénáře `clips` (24 klipů), `situations`, `tie`, `faces`, `rapid`, `long` (10 min + 5 min ověření).
- 227–240 snímků/s, p99 ≤ 6,1 ms; žádný únik paměti v 10 min.
- `test_converted_vrm.py` po změnách kolideru a výrazů: 29/29 ok.

## 2026-11-17 – P1 VRM postava

### Automaticky
- `prototypes/p1-vrm/tools/test_converted_vrm.py`: **29/29 ok** (VRM 1.0, meta zakazuje redistribuci, humanoid,
  T-póza obou paží 0,0°, výška 1,33 m hlava–chodidla, +Z vpřed, levá strana +X, rodiče ramen a očí, koncové a
  obličejové kosti ≤ 0,15 m od rodiče, 13 výrazů hýbe obličejem 4–34 mm, look-at kostmi, 43 pružin, idle klip,
  konečné hodnoty klíčů, 31 MB).
- `__p1.bench`: ⌀ 1,79 ms/snímek celá postava, 1,04–1,09 ms detail obličeje (1024×768, RTX 4070).
- VRAM: +192 MB vyhrazené, +119 MB sdílené (čítače GPU Process Memory).

### Vizuálně (snímky ve vestavěném prohlížeči; panel byl skrytý → snímky v přesných časech přes `__p1.seek`)
- Model bez klipu a s herním idle: správně, sukně s fyzikou visí přirozeně.
- Opraveno během testu: postava vzhůru nohama (chybějící otočení os), sukně nafouknutá kolidery, skvrny na
  obličeji (toon stínování), obličej „roztažený“ při prolínání (kosti bez vah), klipy `Ext_*` naklopené
  (rozbité ve zdroji → vyřazeny, Mixamo retarget), pohled za kurzorem jen 3–5° (cíl za kamerou).
- Výrazy, samohlásky, mrkání, pohled, 6 animací Mixamo: viz `docs/P1_REPORT.md`.

### Neověřeno
- Plynulost pohybu naživo při 60 snímcích/s, šev smyčky idle, chování pružin v pohybu.
- 14 z 20 animací Mixamo.
