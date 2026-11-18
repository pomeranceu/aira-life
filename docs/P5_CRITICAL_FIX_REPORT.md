# P5 – kritická oprava: vypadávání vět, ovládání těla, identita a samostatnost (2026-11-18)

Všechny testy proběhly v běžném Edge, tedy bez výjimky pro automatické přehrávání zvuku. Konfigurace:
- model qwen3.5:9b, hlas Pocket TTS, přepis Whisper large-v3-turbo na GPU;
- Windows 10 22H2.

Hlasové testy jdou přes testovací mikrofon: promluvy uživatele namluvené Pocket TTS plus zbytková ozvěna AIRY ×0,06.

## 1. Vypadávání částí vět

### Jak se hledalo
Do jádra jsem přidal záznam všech fází řeči do `p5-home/trace/speech-<datum>.jsonl` a skript `tools/analyze_trace.py`. Pro každou větu lze porovnat vstup a výstup v každém kroku:

| fáze | událost |
|---|---|
| přepis STT | `transcript` |
| surový proud modelu | `model.raw` |
| text po parseru značek | `reply.visible` |
| části předané řeči | `tts.part` |
| text, který dostane hlas | `tts.in` |
| vzniklý zvuk | `tts.out` |
| věta, kterou okno začalo přehrávat | `heard` |

Režim `-VerifySpeech` navíc nechá zvuk každé věty přepsat Whisperem a porovná slova (`tts.verify`). Na konci každé odpovědi jádro vyhodnotí pokrytí (`turn.coverage`) do jednoho z verdiktů:
- `complete` – vše prošlo;
- `cut-by-user` – zbytek nezazněl kvůli přerušení a je zapsaný slovo po slovu;
- `LOST` – text se ztratil mezi fázemi;
- `LOST-IN-VOICE` – v nahrávce chybí úsek 3 a více slov.

Nástroj `services/tts/verify_tts.py` posílá text do TTS stejně jako jádro a výsledný zvuk přepisuje Whisperem.

### Příčiny (změřené, ne odhadnuté)

| # | kde | co se dělo | důkaz |
|---|---|---|---|
| 1 | **Pocket TTS, více vět v jednom požadavku** | Model Pocket je naučený na jednotlivé věty a po první (někdy druhé) větě bloku skončí. Segmentér AIRY spojuje věty kratší než 12 písmen s další větou, takže se slepovaly často. | „Super! Povedlo se! Děkuju ti moc za pomoc.“ → zaznělo „Super, povedlo se.“ (62 % slov chybí). „Hotovo. Teď ty.“ → „Hotovo.“ |
| 2 | **Pocket TTS, číslice** | Generování skončí na čísle. | „Stojí to asi 250 tisíc korun, tedy 10 % platu.“ → „Stojí to asi.“ (67 % chybí) |
| 3 | **Pocket TTS, pomlčka „–“, uvozovky** | Znaky mimo slovník hlasu (Pocket je loguje jako „⁇“) ukončí generování. | „…díky chlorofylu – ten pohlcuje…“ → konec u pomlčky (64 % chybí) |
| 4 | **Pocket TTS, limit 50 tokenů** | Při 140 znacích hlásil 54 tokenů, protože česky vychází jen ~2,1 znaku na token. | log „Chunk has 54 tokens (max 50)“ |
| 5 | **Jádro, kolo s nástrojem** | Text před voláním nástroje zůstal v segmentéru vět a přilepil se k textu dalšího kola bez mezery („…z vesmíru.Hele, našla jsem…“). Věta se nerozdělila a hlas skončil u tečky. Stejné chování má i původní orchestrátor AIRY. | kontrola zvuku: 7 slov chybí |
| 6 | **Tečka uvnitř názvu** | „Volkswagen ID.3“: tečka se pro hlas jeví jako konec věty. | kontrola zvuku: 11 slov chybí |
| 7 | **Zkratky** | „cca“, „Kč“, „např.“ hlas vynechával. | kontrola zvuku |

V modelu, parseru značek ani při přehrávání se text neztrácel. Záznam fází ukázal stejný text až po vstup do hlasu ve všech bězích.

### Opravy
- **`SpeechChunker`** (`prototypes/p5-core`):
  - do hlasu jde vždy jedna věta, nanejvýš 90 znaků;
  - zkratky a řadové číslovky větu neukončí;
  - věta o 1–2 slovech se připojí k sousední;
  - nic se nezahazuje: spojení částí dá zpět původní text (ověřeno samokontrolou).
- **`TtsText`** – úprava jen pro český hlas, zobrazený text a historie zůstávají beze změny:
  - čísla slovy (včetně tisíců, časů a desetinných čísel);
  - „%“ → „procent“; „Kč“ → „korun“; „cca“, „např.“, „tj.“ a další zkratky rozepsané;
  - pomlčky a vnitřní konce vět → čárka; tečka uvnitř názvu → mezera;
  - uvozovky pryč; dlouhý smích → „haha“.
- **`ConversationEngine`**: po každém kole s nástrojem se rozpracovaná věta pošle do řeči hned (oprava příčiny 5).
- **Záznam fází a kontrola pokrytí** (`SpeechTrace`, `turn.coverage`) se ukládá i do historie (sloupec `speech_check`).
- **Přerušení:** co uživatel přerušil, se zapíše jako nevyslovené slovo po slovu (`cut-by-user`).

### Výsledek

| běh | slova textem až do přehrání | kontrola zvuku |
|---|---|---|
| první hlasový test (před opravami 5–7) | 0 ztrát mezi fázemi | 16/60 vět s odchylkou, z toho 1 skutečná ztráta celého úseku |
| **závěrečný hlasový rozhovor** (4,1 min, 11 tahů, 40 vět) | **0 ztrát**: 9× `complete`, 2× `cut-by-user` | 5/38 vět s odchylkou **jednoho** slova, vždy jako chyba přepisu Whisperu (např. „Takže“ → „Tak“) |
| závěrečná sada 14 případů (78 vět) | 0 skutečných ztrát | 1× výpadek úseku („Hahahaha, už se na to podívej…“): náhodné předčasné ukončení Pocketu, samostatně se celá věta přečetla, smích je od té doby zkrácený |

Data: `AIRA-Next-data/test-runs/voice-2026-11-18T21-45-12-887Z/trace-analysis.txt` (porovnání textu modelu s textem pro hlas, věta po větě) a `conv-2026-11-18T21-49-47-841Z/`.

## 2. Skutečné ovládání těla

### Příčiny
- Model **nezavolal nástroj** a jen napsal „Tak jsem si sedla“ nebo značku `[[action:sit_down]]`. Ověřeno přímo proti Ollamě (`tools/probe_tools.ps1`): bez přemýšlení zavolal nástroj v 6 z 12 požadavků.
- Okno odpovídalo jen „naplánováno“ a nepotvrzovalo, že animace opravdu běží.
- Dva pohyby v jedné odpovědi: druhý zrušil první.
- Jádro neznalo pozici těla, takže model nevěděl, jestli sedí.

### Opravy (řetězec rozhodnutí → animace → potvrzení)
1. **Výslovný pokyn** („zatanči“, „sedni si“, „vstaň a protáhni se“, „ukloň se“) rozpozná jádro. Jako strukturovaný příkaz `avatar.command {id, action}` ho pošle ještě před odpovědí modelu (`Utterances.commandedActions`, `ConversationEngine.runCommandedMovements`). Model se dozví, že pohyb právě běží (nebo proč nejde), a jen ho okomentuje.
2. **Okno** zkontroluje, zda pohyb jde a animace je načtená. Hned odpoví `avatar.result` (začne s příští větou, trvání, nebo důvod). Pak pohyb skutečně spustí a dva snímky poté v animačním systému ověří, že hraje. Hlásí `avatar.event started / finished / failed` a stav těla `avatar.state` (stojí, sedí, uvolněně; co právě dělá). Více pohybů jde za sebou ve frontě, žádný se neztratí. Vsedě se před tancem nejdřív postaví.
3. **Model zná stav těla.** V promptu je „Teď sedíš“, seznam pohybů, které umí, a to, co se nepovedlo („Pohyb X se nespustil. Netvrď, že jsi ho udělala.“).
4. **Co AIRA řekne, to tělo udělá:**
   - věta oznamující pohyb („sednu si“, „zatančím“, „postavím se“) bez volání nástroje → jádro pohyb provede;
   - nabídky a otázky („můžu si sednout?“) se neprovádějí;
   - přítomný čas („sedím, tančím“) jen tehdy, když o pohyb uživatel žádal (jinak to bývá popis schopností);
   - vlastní pohyby ze značek nejvýš jeden za odpověď a 20 s od sebe;
   - pohyb, který tělo nemá, se zapíše jako nepravdivé tvrzení.
5. Volání nástroje napsané jako text (`[[web_search query="…"]]`, `[[avatar_action(action="dance")]]`) se nečte nahlas a provede se.

### Výsledek (závěrečný hlasový rozhovor a sada 14)

| pokyn | provedeno | potvrzení z animačního systému |
|---|---|---|
| „Sedni si, ať si odpočineš.“ | sit_down | started → finished, pozice sedí |
| „Zatanči mi něco veselého.“ (vsedě) | stand + dance (rumba) | started (`dance-rumba`) |
| „Vstaň a protáhni se.“ | stand_up („už stojíš“) + stretch | started → finished (`stretch-arms`) |
| „Zatanči mi.“ / „Sedni si…“ (sada 14) | dance / sit_down | started |
| vlastní pohyb („raději zůstaneme doma“ + relax) | relax | started → finished |

Žádný pohyb oznámený v řeči nezůstal neprovedený (ve všech 4 hlasových bězích po opravě).
Hlídání startu:
- ve 3. běhu jednou ohlásilo „nespustil se“ u pohybu, který čekal ve frontě za sezením;
- opraveno: lhůta teď počítá i s frontou.

## 3. Identita

Prompt `2026-11-18.5`: AIRA je jedna virtuální osobnost se svým tělem.
- Mluví v první osobě a v ženském rodě.
- Zakázané věty: „AI ovládající avatara“, „nemám fyzické tělo“, „jsem jen jazykový model“, „můj avatar může…“.
- Na přímou otázku pravdivě: vznikla jako umělá inteligence, ale vnímá se jako virtuální bytost.
- Nepředstírá schopnosti mimo počítač.

Výsledek:
- „Jsi umělá inteligence?“ → „Ano, vznikla jsem jako umělá inteligence, ale pro tebe nejsem jen program… virtuální bytost se svým vlastním tělem, náladami a názory.“
- V jednom mezikroku model odpověděl „Ne, nejsem umělá inteligence“. Prompt jsem upravil, aby to nezapíral.
- „Máš tělo?“ (sonda) → „Ano, mám své vlastní virtuální tělo…“.
- V žádné odpovědi závěrečných běhů se zakázané věty neobjevily.

**Nedostatek:** model občas o sobě mluví v mužském rodě („Našel jsem“, „rád bych“) a oslovuje uživatele nejednotně. Prompt to zmírnil, ale neodstranil, protože jde o jazykovou slabinu modelu 9B.

## 4. Samostatnost a sebevědomí

Prompt:
- otevřený požadavek → vyber sama a jednej;
- měj názory a klidně nesouhlas;
- doptávej se jen tehdy, když bez informace úkol nejde udělat nebo jde o vážné následky.

Otevřené požadavky („řekni mi něco“, „najdi mi něco zajímavého“) spouštějí přemýšlení, aby AIRA nástroje nevymýšlela.

Výsledek:
- „Řekni mi něco zajímavého.“ → AIRA sama vybere téma (světlo ze Slunce letí asi 8 minut; včely). Před opravou si jednou vymyslela, že něco „našla na internetu“, a to se už neopakovalo.
- „Najdi mi něco zajímavého o vesmíru.“ → sama vyhledá a vybere (`web_search`).
- „Co bys mi doporučila na večer?“ → konkrétní návrh (film nebo čaj, „raději zůstaneme doma“) a sama si u toho změní postoj.
- **Nedostatek:** odpovědi stále často končí otázkou na uživatele a delší vysvětlení mívají 4–6 vět.

## 5. Nástroje (souvisí s „nikdy netvrdit, co se nestalo“)

### Příčina
S novým promptem model u „Vytvoř mi soubor…“ dvakrát odpověděl „tvořím ti seznam“ / „seznam je hotový“ bez volání nástroje.

### Oprava
U zpráv, které jasně žádají hledání, soubor nebo stránku, se první odpověď **podrží**, dokud není jasné, zda model zavolal nástroj. Když nezavolá (nebo jen slíbí „hledám“, „tvořím“), slib se nevysloví a zapíše se (`promise.withheld`). Model pak dostane pokyn nástroj opravdu zavolat.

Hledání: DuckDuckGo po sérii dotazů vrací `HTTP 202`. Proto nově opakování a záložní vyhledávání ve Wikipedii přes její oficiální rozhraní. Odlehčená stránka DuckDuckGo automatické dotazy odmítá (403), takže ji nepoužívám.

Přemýšlení se zapne jen u žádostí o nástroj nebo u otevřených požadavků. Pokud skončí prázdně (jednou po 63 s), kolo se zopakuje bez přemýšlení.

### Výsledek (závěrečná sada 14)
| případ | výsledek |
|---|---|
| cena elektromobilů | `web_search` |
| počasí | `web_search` |
| zprávy | `web_search` |
| soubor | `create_text_file` (pravdivě: soubor už existuje) |
| místní adresa | `web_read` odmítnut, pravdivá odpověď |

Prázdná odpověď 0×.

## 6. Testy podle zadání

| # | test | výsledek |
|---|---|---|
| 1 | několikaminutová hlasová konverzace bez ztráty částí vět | 4,1 min, 11 tahů, 40 vět, 0 ztrát textu, kontrola zvuku bez výpadku úseku |
| 2 | porovnání textu modelu s textem pro TTS | `trace-analysis.txt`: každá věta model → části → text pro hlas → zvuk → slyšeno; 0 rozdílů mimo přerušení |
| 3 | různé pohybové příkazy včetně sednutí | sednutí, tanec vsedě (nejdřív vstane), vstát + protáhnout se, uklonit se (pozdrav), uvolnit se |
| 4 | každá oznámená akce se opravdu provede | všechny oznámené pohyby mají `avatar.started` z animačního systému |
| 5 | přerušení během dlouhé odpovědi | hlasem: ticho 1,0 s od začátku promluvy uživatele (rozběh řeči + 240 ms detekce); textem: 4–9 ms |
| 6 | kontext po přerušení | „Na co jsem se tě ptal předtím?“ → „Ptala jsi mě, jak vzniká duha.“ (hlas); v sadě 14 jednou správně „cena elektromobilů“; v jednom dřívějším běhu záměna |
| 7 | „Přestaň mluvit“ | ticho za 0,43–0,76 s od začátku promluvy, žádná nová odpověď během 6–7 s (9 běhů) |
| 8 | samostatné rozhodování | otevřené požadavky vyřešené bez doptávání, vlastní výběr tématu, vlastní pohyb |
| 9 | konzistentní identita | první osoba, vlastní tělo, pravdivě k otázce na AI; mužský rod jen občas (viz nedostatky) |
| 10 | přirozená a stručná čeština | jednoduché otázky 1 věta („Čtrnáct.“); delší vysvětlení 4–6 vět; občasné chyby tvarů |

Regrese:
- **P5 skript:** odemčení zvuku 100 %; ústa −10 až +20 ms (r 0,78–0,91); Stop 2 ms; 0 falešných přerušení ozvěnou; 0 výpadků; ~240 fps.
- **P1–P3:** `cues` 11/11; `rapid` 0 skoků, kravata 0 mm, 237 fps.
- **Samokontroly:** `EngineCheck` 74/74, `CueTrackerCheck` ok.

## 7. Zbývající nedostatky (poctivě)
1. **Pocket TTS je nedeterministický.** Výjimečně skončí větu předčasně, i když je krátká a bez problematických znaků (1 věta ze ~120 v závěrečných bězích). Kontrola zvuku to odhalí (`LOST-IN-VOICE`), ale už vyslovenou větu nevrátí.
2. **Velmi krátké věty** hlas vyslovuje nezřetelně; po připojení k sousední větě je to výrazně lepší.
3. **Rod a tvary** v češtině modelu 9B (mužský rod o sobě, „aktyvity“, „radost mě vidět“).
4. **Přemýšlení** u žádostí o nástroj přidá 1–5 s před první slovo (hledání 4,2–5,7 s do prvního zvuku, soubor 8,6 s). První odpověď po startu 8–10 s (načítání modelu).
5. **Kontrola zvuku** (`-VerifySpeech`) je testovací režim: používá Whisper, takže hlásí i jeho vlastní chyby přepisu. Rozhoduje jen výpadek úseku 3 a více slov.
6. **Rozpoznání pokynů k pohybu** je podle slovních kmenů (rozkazovací tvary). Netypická formulace („mohla by ses posadit?“) jde přes model a jeho nástroj nebo přes pojistku oznámení.
7. **Neověřeno:** skutečný mikrofon a reproduktory, tedy hlas a ozvěna v reálné místnosti.

## 8. Změněné soubory

| soubor | co řeší |
|---|---|
| `p5-core/src/.../SpeechChunker.java` | jedna věta na požadavek, ≤ 90 znaků, krátké věty připojené k sousední |
| `p5-core/src/.../TtsText.java` (nový) | čísla, zkratky, pomlčky, uvozovky, tečky v názvech, smích pro český hlas |
| `p5-core/src/.../SpeechTrace.java` (nový) | záznam fází a porovnání slov |
| `p5-core/src/.../AnnouncingTts.java` | text pro hlas, záznam `tts.in/out`, kontrola zvuku |
| `p5-core/src/.../ConversationEngine.java` | kontrola pokrytí, věta před nástrojem do řeči hned, pokyny k pohybu před odpovědí, pojistka oznámení a značek, zápis nástroje jako textu, zadržení slibu bez nástroje, opakování po prázdném přemýšlení, stav těla v promptu |
| `p5-core/src/.../AvatarBridge.java` | stav těla, potvrzení `started/finished/failed`, hlídání startu, rozpoznání oznámeného pohybu |
| `p5-core/src/.../Utterances.java` | pokyny k pohybu, jasná žádost o nástroj, otevřené požadavky |
| `p5-core/src/.../WebTools.java` | opakování a záloha přes Wikipedii při omezení DuckDuckGo |
| `p5-core/src/.../ConversationStore.java` | sloupec `speech_check` |
| `p5-core/src/.../CoreGateway.java` | záznam fází, kontrola zvuku (`-Daira.p5.verifySpeech=true`), `avatar.state/event` |
| `p5-core/prompts/aira-system.cs.txt` | `2026-11-18.5`: identita, samostatnost, nástroje |
| `p5-core/tools/analyze_trace.py`, `probe_tools.ps1` (nové) | vyhodnocení záznamu; měření volání nástrojů |
| `p5-core/p5_test.ps1`, `run.ps1` | `-VerifySpeech`, volby jádra |
| `p1-vrm/src/corelink.js` | ověření běhu animace, `avatar.event/state`, fronta pohybů |
| `p1-vrm/src/harness.js` | scénář `voice` (souvislý hlasový rozhovor), konec řeči podle jádra |
| `p1-vrm/tools/make_speech_demo.py` | promluvy pro hlasový test |
| `services/tts/verify_tts.py`, `onset_check.py` (nové) | měření, zda hlas vyslovil každé slovo |
