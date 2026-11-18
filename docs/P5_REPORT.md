# P5 – Jádro bez okna, streamovaná řeč a synchronizace postavy (zpráva)

Datum: 2026-11-18. Prototypy: `prototypes/p5-core` (Java, jádro) + `prototypes/p1-vrm/src/corelink.js` (okno postavy).
Rozsah podle architektury: **jádro bez okna, gateway, streamovaný chat a Stop, mikrofon přes WebSocket, potlačení ozvěny,
barge-in**; kritérium „AIRA se nechá přerušit hlasem i během vlastní řeči“. Na přání uživatele hlavně:
synchronizace gest, mimiky, emocí a hlavy se skutečně přehrávanou streamovanou řečí, přirozené přechody poslech →
přemýšlení → řeč, zachování lip-sync z P3 a správné přerušování. **Čeká na posouzení.**

## Ke kontrole

`D:\AI\AIRA-Next-data\p5\`:
- `p5-demo.webm` (108 s, se zvukem): celý automatický test. Dole je krok, stav postavy, gesto, otevření úst a text
  odpovědi.
- `p5-video-sheet.jpg`: snímky z videa po 3 s.
- `p5-results.json`: všechna naměřená data (časová osa okna, gesta, stavy).

Průběh videa:

| čas | krok |
|---|---|
| 0–13 s | odpověď se značkami: `[[action:wave]]` mávne s první větou, `[[emotion:happy]]` na začátku druhé, otázka na konci → náklon hlavy |
| 14–27 s | zápor → zavrtění, `[[action:nod]]`, výčet → gesto rukou, `[[emotion:surprised]]` |
| 28–35 s | **Stop** uprostřed dlouhé věty |
| 35–46 s | **nová otázka během řeči**: první odpověď okamžitě skončí, přijde druhá |
| 46–58 s | zbytková ozvěna vlastního hlasu v mikrofonu (×0,06): **nesmí** přerušit |
| 58–86 s | **barge-in hlasem**: „uživatel“ (testovací mikrofon) mluví do řeči AIRY; přepis Whisper; odpovědi modelu |
| 87–106 s | **živá odpověď modelu** qwen3.5:9b se značkami (mávnutí, radost) |

Vlastní test se skutečným mikrofonem a reproduktory: `prototypes/p5-core/p5_live.ps1`. Otevře okno, klikni na
**Mikrofon** a mluv, i do řeči AIRY.

## Jak to funguje

```
Ollama → OllamaProvider → [CueTracker: pozice značek] → AiraOrchestrator → ReplyStreamParser → SentenceSegmenter
       → [CueTracker: značky k větě] → SpeechOutputController → [AnnouncingTts] → RoutingTts → Pocket TTS
       → AudioOutputService → [UiPcmLine] ══ WebSocket ══> okno postavy: WebAudio → reproduktory + wLipSync (P3)
okno: mikrofon (getUserMedia, echoCancellation) → 16 kHz, 20 ms ══> VoiceSessionController (VAD, barge-in) → Whisper
```

- **Jádro AIRY beze změny.** Použité třídy jsou přeložené třídy AIRY 0.8.3:
  - orchestrátor, Ollama, parser značek, segmentér vět;
  - TTS router a klienti, fronta přehrávání;
  - VAD, detektor promluvy, barge-in, STT.

  Vyměněné (v hranatých závorkách v nákresu) jsou jen konce a tenké obaly, jak plánuje architektura v kapitole 5.2.
- **Zvukové hodiny řídí okno.** Jádro posílá PCM v pořadí přehrávání a okno ho přehrává přes WebAudio. Potvrzuje
  přehrané bajty (`speech.played`) a `UiPcmLine` drží jádro nejvýš 0,5 s napřed. „AIRA mluví“ v jádře (práh
  barge-in, začátek a konec řeči) tak odpovídá zvuku, který je opravdu slyšet.
- **Gesta k větě.**
  - `CueTracker` zjistí, kde v textu značka byla. Orchestrátor si jinak pamatuje jen poslední emoci a akci kola.
  - Okno spustí gesta i emoci věty ve chvíli, kdy je věta **slyšet** (podle času zvuku, ne podle textu).
  - Uvnitř delší věty se gesto spustí v poměrné poloze značky.
  - Věta bez značky dostane gesto podle svého typu (P2).
- **Ústa** dál řídí wLipSync s profilem podle hlasu (P3) na stejném zvuku. Hlava kývá podle hlasitosti řeči (P1).
- **Stavy podle slyšeného, ne podle jádra.**
  - Přemýšlí: jen když odpověď nezazní do 0,25 s a uživatel nemluvil před chvílí.
  - Mluví: od prvního slyšitelného vzorku.
  - Klid: 0,7 s po posledním vzorku.
  - Poslech: hned, jak uživatel začne mluvit.
  - Emoce odpovědi se po 2,5 s ticha vrátí do neutrálu.
- **Přerušení** (Stop, barge-in, nová otázka) → `speech.flush`:
  - zdroje zvuku se zastaví a výstup se ztlumí za 5 ms, i ocas ve zpožďovací lince rtů;
  - naplánovaná gesta a emoce se zruší a běžící gesta doběhnou svým fadeOut, takže bez skoku;
  - ústa se zavřou;
  - při nové otázce postava přejde z řeči rovnou do přemýšlení.

## Výsledky (finální běh, Edge, 240 Hz; Ollama, Whisper, Pocket naživo)

| Měření | Výsledek |
|---|---|
| **Gesto po začátku slyšené věty** | **0–3 ms** u 18 z 19 vět (u 1 záměrně vynecháno pravidlem odstupu 2,5 s z P2) |
| **Emoce po začátku věty** | **0–5 ms** |
| **Ústa proti streamovanému zvuku** | posun **−10 až +20 ms**, korelace 0,79–0,89 (P3: ≤ 60 ms) |
| **Stop → ticho ve stránce** | 5 ms (+ 5 ms ztlumení); jádro: barge-in zastaví výstup za 0–2 ms |
| **Barge-in hlasem** | **250–306 ms** od začátku řeči uživatele (5 běhů s prahem 1,5); přepíše se celá jeho věta |
| **Falešné přerušení ozvěnou** (×0,06 ≈ zbytek po potlačení) | **0** |
| Navazování vět | 0 výpadků; PCM další věty přichází 340–380 ms před koncem předchozí |
| První zvuk od odeslání | skript 1,0–2,2 s (včetně simulovaných 0,4 s modelu); živý model 1,4–2,2 s; TTS první zvuk 97–231 ms |
| Plynulost | 236–240 fps; ruka v trupu 0; kravata 0 mm; nejrychlejší pohyb pravé ruky 1421 °/s (≤ 5,9° za snímek, mávnutí) |

**Zjištění: práh barge-in.**
- AIRA při své řeči ztrojnásobí práh VAD (`SPEAKING_GATE = 3`), protože ve staré aplikaci šla ozvěna do mikrofonu
  bez filtru.
- S tímto prahem projde jen 72 % rámců řeči uživatele. Barge-in pak trval 1,5–5 s a začátek věty se ztratil.
- V okně odstraní ozvěnu prohlížeč, proto obal VAD v gateway používá při řeči práh **1,5** (nastavitelné, kód
  jádra beze změny).

| práh | ozvěna v mikrofonu | falešné přerušení | barge-in | přepis |
|---|---|---|---|---|
| **1,5** | zbytek po potlačení ×0,06 | 0 | 301 ms | celý |
| 1,5 | bez potlačení ×0,25 | 2 | 306 ms | celý |
| 3 (AIRA) | bez potlačení ×0,25 | 0 | 5 086 ms | jen konec |

Práh 1,5 je tedy bezpečný jen **s** potlačením ozvěny. Jestli ho prohlížeč na tvém reproduktoru a mikrofonu
skutečně dosáhne, ukáže až živý test (`p5_live.ps1`). Kdyby nestačilo, architektura má zálohu WebRTC AEC3.

**Regrese P1–P4:**
- `rapid` 0–1 hraniční snímek, kravata 0 mm;
- `cues` 11/11, `voices` 3/3;
- lip-sync: posun −55 až +30 ms, samohlásky 94–100 %;
- validátor katalogu ok, `CueTrackerCheck` ok;
- okno P4 34/35. Jediný neúspěch je známý artefakt testu: první kliknutí do neaktivní testovací sondy
  (`got=none`), kliknutí nedostala ani postava.

## Chyby nalezené a opravené během P5

1. **Pozice značky o jeden znak vedle.** Parser AIRY za značkou spolkne mezeru. Pozice se teď počítá v písmenech
   (mezery se nepočítají) a zrcadlový parser dostává proud po znacích. Samokontrola ověřuje rozsekání po 1, 2, 3,
   4 i 7 znacích.
2. **Testovací mikrofon po dohrání nic neposílal**, takže detektor promluvy v jádře nikdy neviděl ticho. Worklet teď
   posílá rámce ticha každých 20 ms jako skutečný mikrofon.
3. **Barge-in trval 1,5–5 s** kvůli prahu ×3 (výše).
4. **Stop nechal dohrát 115 ms** ze zpožďovací linky rtů; teď se výstup okamžitě ztlumí.
5. **Probliknutí stavů** (klid 4 ms, přemýšlení 13–62 ms) při přerušení; teď je v přechodech hystereze.
6. **Emoce zůstávala na obličeji** i po domluvení; teď se po 2,5 s ticha vrátí do neutrálu.

## Omezení / rozhodnutí na později

- **Skutečný mikrofon + reproduktory + potlačení ozvěny** jsem netestoval. Bez tebe by test musel pouštět zvuk z tvých
  reproduktorů a chtít mluvit do mikrofonu. Připravený je `p5_live.ps1`.
- **Řeč uživatele s pauzami delšími než 0,8 s** se v jádře AIRY rozdělí na více promluv (`VAD_SILENCE_MS = 800`) a
  AIRA odpovídá po částech; další část ji pak přeruší. Je to logika jádra; v E5 navrhuji delší ticho nebo spojování
  promluv.
- **Značka těsně za koncem věty** („Ahoj! [[action:wave]] …“) přijde ve streamu až po odeslání věty do TTS. Gesto
  pak začne s následující větou. Značky na začátku věty (model je tak většinou píše) sedí přesně.
- **Slyšitelná řeč je pozdržená o 115 ms** kvůli rtům (P3). Na tvém zařízení Edge hlásí výstupní latenci 0 ms, proto
  se celé zpoždění aplikuje.
- **Prototyp používá přeložené třídy AIRY 0.8.3** a nemá vlastní build (Maven). Přenesení jádra do repozitáře řeší E2.
- **Data P5 jsou jen v paměti** (`p5-home`), nástroje jsou vypnuté a paměť AIRY se nepoužívá.

## Oprava po živém testu uživatele (2026-11-18)

**Problém:** v běžném Edge se postava nehýbala a stav zůstal na „Převádím 20 animací Mixamo…“.

**Příčina:**
- Načítání čekalo na připojení k jádru a připojení čekalo na `AudioContext.resume()`.
- Prohlížeč pustí zvuk až po kliknutí nebo klávese, takže `resume()` nikdy neskončilo a stránka se nepřepnula do
  připraveného stavu. Bez toho se animace neposouvá.
- Animace se přitom načetly celé (28 klipů za ~4 s). Text jen zůstal na poslední zprávě před zaseknutím.
- Automatické testy to nezachytily, protože Edge pouštěly s přepínačem, který ochranu autoplay vypíná.

**Oprava** (mění se jen napojení na jádro z P5, části z P1–P4 zůstávají):
1. **Postava běží hned po načtení** modelu a animací. Jádro se připojuje až potom a na zvuk nikdy nečeká.
2. **Zvuk podle pravidel prohlížeče.** Panel vyzve „klikni do stránky nebo stiskni klávesu“. První kliknutí nebo
   klávesa kdekoli na stránce zvuk zapne.
3. **Fronta během zamčeného zvuku.** `speech.begin`, PCM a `speech.end` čekají ve frontě ve správném pořadí a nic se
   nezahodí. Po odemčení se fronta přehraje. Stop nebo barge-in frontu záměrně vyprázdní.
4. **Spojení s jádrem:**
   - limit 5 s na odpověď;
   - stav v panelu (připojuji / připojeno / jádro neodpovídá / spojení se přerušilo / odmítlo token);
   - automatický nový pokus po 3 s;
   - bez jádra běží postava samostatně.
5. **Načítání animací:**
   - skutečný průběh „Převádím animace Mixamo n/20“;
   - limit 20 s na soubor;
   - souhrn souborů, které selhaly, s důvodem;
   - chybný soubor nezablokuje zbytek.
6. **Testy v běžném Edge, bez výjimky pro autoplay.** Kliknutí do testovací stránky posílá test přes protokol
   DevTools testovacího prohlížeče. Prohlížeč ho bere jako skutečnou akci uživatele, ale kurzor se nehne a do tvých
   oken se nic nedostane.
   - Původní pokus s kliknutím přes Windows (`SendInput`) byl nespolehlivý a jednou dopadl do okna Chrome
     uživatele; tato cesta se už nepoužívá.
   - Skript před startem ukončí zbytky přerušených testů (jen testovací profil Edge a jádra P5).

**Výsledky po opravě (běžný Edge, bez přepínače autoplay):**

| test | výsledek |
|---|---|
| samostatná postava (bez jádra) | připravená za 2,7 s, hýbe se, 240 fps |
| jádro neběží | postava běží, panel: „Jádro AIRY (port 5280) neodpovídá – další pokus za 3 s. Postava běží samostatně.“ |
| jádro spuštěné až po stránce | připojí se samo do 3 s |
| odemčení zvuku prvním kliknutím | 31 zpráv a bloků PCM ve frontě; po kliknutí přehráno 100 % bajtů každé věty (3 běhy) |
| streamovaný hlas | gesta 0–4 ms po začátku věty (17/19), emoce 0 ms, ústa −10 až +10 ms, 0 výpadků |
| Stop / barge-in | Stop 10 ms; barge-in 254 ms; 0 falešných přerušení ozvěnou |
| regrese P1–P4 | `rapid`, `cues`, kontaktní listy gest (běžný Edge), `voices`, `lipsync`, validátor, `CueTrackerCheck`, P4 34/35 (známý artefakt sondy) |
| dlouhodobý běh 15 min | 22 odpovědí (40 vět, část ukončená Stop nebo novou otázkou); 0 výpadků zvuku, 0 odpojení, 0 chyb |

**Dlouhodobý běh** (`p5_test.ps1 -Kind p5long -Extra minutes=15`, běžný Edge, zvuk odemčený prvním kliknutím):
- **Paměť:** halda JS kolísá 46–70 MB bez trendu (pila sběrače paměti). Textury (14) a geometrie (11) jsou
  konstantní.
- **Úklid:** po každé minutě nezůstaly žádné zdroje zvuku, fronta ani časovače (0 / 0 / 0).
- **Plynulost:** 238,5–240 fps, kravata 0 mm.
- **Rychlé pohyby:** jednotlivé snímky dosáhly až 1775 °/s, tj. ≤ 7,4° za snímek při 240 fps. Patří k rychlým gestům
  (mávnutí) a jejich přerušení, stejně jako v P2.

**Do další etapy se nepokračuje bez schválení.**
