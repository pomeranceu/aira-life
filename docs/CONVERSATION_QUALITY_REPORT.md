# AIRA Next – kvalita konverzace, tělo, přerušování a backend (2026-11-18)

Úkol: opravit konverzaci, propojit model s virtuálním tělem, správně přerušovat a zastavovat řeč, přidat
nástroje (internet, soubory), trvalý záznam rozhovorů a stabilizovat hlasové služby. Architektura P1–P5 zůstala;
nová fáze (P6) nezačala. Původní projekt `D:\AI\AIRA-Desktop-v0.8.3` se jen četl. Služby jsou zkopírované
do `AIRA-Next/services`. Platforma: Windows 10 Home 22H2 (19045), RTX 4070 12 GB, všechny testy běžely na ní.

## 1. Výsledek v kostce

| oblast | předtím (P5) | teď (ověřeno živě) |
|---|---|---|
| tělo | „Nemůžu tančit, nemám tělo“; jen 4 gesta, nanejvýš jedno a jen na začátku | model zná skutečné schopnosti těla (11 akcí, 9 gest, 8 emocí); tanec a sezení se opravdu provedou, výsledek se vrátí modelu |
| přerušení | do historie šel celý vygenerovaný text, zrušená zpráva uživatele se ztratila, model nevěděl o přerušení → „Ahoj“ znovu | v historii jen to, co zaznělo; zpráva uživatele zůstane; další tah dostane poznámku o přerušení; pojistka proti opakovanému pozdravu |
| „Přestaň mluvit“ / „Ticho“ / „Stop“ | bralo se jako nová otázka → nová dlouhá odpověď | ticho bez volání modelu, fronta řeči zrušená, tanec zastavený |
| pauza uprostřed věty | po 0,8 s ticha odeslán útržek | 1,1 s ticha + nedokončený útržek („…jestli“) čeká na pokračování; ověřeno: jedna spojená otázka |
| nástroje | vypnuté | `web_search`, `web_read` (jen veřejné adresy), soubory v povolených složkách, zápis jen po potvrzení v okně |
| záznam | jen paměť procesu | SQLite `conversations.db`, fulltext bez diakritiky, export TXT/MD/JSON, hesla a klíče maskované |
| přepis řeči | Whisper small na CPU 1,9 s, chyby („konekto“, „V dítra v práze“) | large-v3-turbo na GPU 0,28 s, chybovost slov 0,35 → 0,20 |
| Pocket TTS | bloky nad 50 tokenů (vynechaná slova) | věty dělené na ≤ 90 znaků, 0 varování v ověřovacím běhu |
| chyba 10054 | plné výpisy chyb (traceback) při každém zrušení | jeden řádek `[net] client closed the connection`, skutečné chyby se dál vypisují celé |

## 2. Skutečné příčiny (audit)

1. **„Nemám tělo“.** Prompt AIRY 0.8.3 (`identity.txt`) říká „Jsi AI program…“. `app-instructions.txt` povoluje 4 akce,
   nanejvýš jednu a jen na začátku. P5 navíc běželo s vypnutými nástroji, takže prompt obsahoval „nemáš žádné nástroje“.
2. **Ztráta kontextu a „Ahoj“ po přerušení.** `AiraOrchestrator` při zrušení ukládá do historie jen tehdy, když je
   odpověď neprázdná. Zrušení před prvním slovem tak ztratí zprávu uživatele. Ukládá celý vygenerovaný text místo
   slyšeného a model se o přerušení nedozví. Hlasové útržky po 0,8 s ticha pak vypadají jako nové začátky rozhovoru.
3. **Stop povely** neměly žádné zpracování; šly do modelu jako otázka.
4. **Předstírání (zjištěno až v živém testu).** I s nástroji model v 1. běhu sady nezavolal **ani jeden**. Místo toho
   psal `[[action:dance]] Tak se dívej!`, „Podívám se na internet…“ a „vytvořím ti soubor“. Přímé volání Ollamy ukázalo
   dvě příčiny. Prompt sváděl k inline značkám. Model 9B bez přemýšlení volá nástroje nespolehlivě: 6 z 12 požadavků
   (s přemýšlením 11 z 12), viz `tools/probe_tools.ps1`.
5. **Backend:** v logu Pocket TTS „Chunk has 51 tokens (max 50)“. Výpisy `ConnectionResetError 10054` vznikají
   v `socketserver.handle_error` při zavření keep-alive spojení klientem v Javě. Zrušení uprostřed proudu už most
   zachytával. Qwen měl jazyk `auto`. STT běžel na CPU.

## 3. Změněné a nové soubory

| soubor | co řeší |
|---|---|
| `prototypes/p5-core/src/.../ConversationEngine.java` (nový, místo `AiraOrchestrator`) | stop povely bez modelu; přerušení se slyšeným textem a poznámkou pro další tah; zpráva uživatele se neztratí; pozdrav jen jednou (pojistka odstraní úvodní „Ahoj!“ uprostřed rozhovoru); spojování nedokončených hlasových útržků; smyčka nástrojů (až 4 kola) s výsledky zpět do kontextu; přemýšlení jen u žádostí o akci/nástroj; značka delší akce, o kterou uživatel žádal, se provede přes tělo; prompt s verzí; uložení každého tahu |
| `.../AvatarBridge.java` (nový) | schopnosti těla z okna → nástroj `avatar_action` (výčet akcí), text do promptu, seznamy gest/emocí; čeká na `avatar.result` (≤ 2,5 s) a vrací modelu „běží, asi 9 s“ nebo důvod neúspěchu |
| `.../ConversationStore.java` (nový) | SQLite: konverzace a zprávy (ID, čas, role, zdroj text/hlas, plný text, slyšený text, model, verze promptu, čas do prvního tokenu, celkový čas, stav dokončeno/přerušeno/chyba, nástroje s výsledky, akce těla a emoce, TTS engine a části řeči); FTS5 bez diakritiky; export TXT/MD/JSON; vše přes `Redactor` (hesla, klíče) |
| `.../WebTools.java` (nový) | `web_search` (DuckDuckGo HTML; SearXNG z `AIRA_SEARXNG_URL`; Brave z `BRAVE_API_KEY` – jen proměnná prostředí); `web_read` jen http/https na veřejné adresy (každé přesměrování znovu ověřené, odmítnuty localhost, privátní sítě, link-local vč. 169.254.169.254, IPv6 ULA, CGNAT), limit 1,5 MB / 12 s / jen text, výstup označen jako nedůvěryhodná data |
| `.../SpeechChunker.java` (nový) | dlouhé věty na části ≤ 90 znaků (čárka/středník/pomlčka, spojka, mezera); pomlčka na řezu se vypustí |
| `.../Utterances.java` (nový) | rozpoznání povelu k zastavení (jen krátké celé promluvy; „Přestaň mluvit o počasí a řekni vtip“ povel není), nedokončené promluvy a žádosti o nástroj/akci |
| `.../EngineCheck.java` (nový) | samokontrola bez služeb, 52 kontrol (`run.ps1 -Check`) |
| `.../AnnouncingTts.java` | hlásí jádru každou větu, která jde do okna; věta zrušené syntézy se neohlásí (kontrola pod zámkem odesílání → po Stop nepřijde stará věta) |
| `.../CueTracker.java` | seznamy gest/emocí z okna (dříve pevné 4 akce AIRY) |
| `.../CoreGateway.java` | zapojení engine, nástrojů a schvalování (`approval.request/answer`), historie (`history.*`), `speech.heard`, `avatar.*`, ticho konce věty 1100 ms, Qwen `english`, zahřátí modelu po startu |
| `prototypes/p5-core/prompts/aira-system.cs.txt` (nový) | prompt s verzí (`2026-11-18.3`): tělo je její, pravidlo „skutečné věci dělají jen nástroje“ s příklady, stručná přirozená čeština, pozdrav jen jednou, přerušení, ženský rod |
| `prototypes/p5-core/tools/probe_tools.ps1` (nový) | měření, zda model volá nástroje s reálným promptem |
| `prototypes/p1-vrm/src/corelink.js` | posílá schopnosti těla; provádí `avatar.command` s příští slyšenou větou (nejpozději po 1,2 s); běžící tanec nepřeruší změna stavu, postoj (sedí, uvolněně) vydrží i při mluvení; Stop zastaví i tanec; hlásí `speech.heard`; schvalování, aktivita nástrojů, historie |
| `prototypes/p1-vrm/src/main.js`, `index.html` | panel: stav nástroje, schválení akce (Povolit/Zamítnout s přesným popisem), historie (hledání, poslední, export MD/TXT/JSON, nový rozhovor) |
| `prototypes/p1-vrm/src/harness.js` | scénář `conv`: sada 14 případů |
| `prototypes/p1-vrm/tools/make_speech_demo.py` | `||` = pauza 1,3 s v testovací promluvě |
| `services/stt/aira_stt_server.py`, `services/tts/aira_tts_server.py` (kopie) | `QuietServer`: zavřené spojení klientem = jeden řádek místo výpisu chyby |
| `services/Start-AIRA-Next-Backends.ps1` (kopie) | spouští kopie mostů; `-SttDevice cuda` (výchozí, turbo na GPU) / `cpu` |
| `services/stt/bench_stt.py` (nový) | měření latence a přesnosti STT na nahrávkách se známým textem |

## 4. Testy

### 4.1 Samokontroly (bez služeb)
`run.ps1 -Check`: `CueTrackerCheck` ok. `EngineCheck` 52/52 ok:
- povely k zastavení a jejich odlišení od otázek;
- nedokončené promluvy;
- dělení vět;
- historie po přerušení (jen slyšené, poznámka jednou);
- stop bez volání modelu;
- tanec přes nástroj s výsledkem zpět, neznámý pohyb;
- export, hledání bez diakritiky, maskování hesel a klíčů;
- odmítnutí 7 lokálních adres, převod HTML na text.

### 4.2 Sada 14 konverzačních případů (živě)
`p5_test.ps1 -NormalAutoplay -Kind conv` spustí sadu v běžném Edge bez výjimky pro autoplay. Zvuk zapne klik přes
DevTools testovacího prohlížeče.
- Model: qwen3.5:9b. Hlas: Pocket TTS. Přepis: Whisper.
- Hlasové případy jdou přes testovací mikrofon: věty namluvené Pocket TTS a zbytková ozvěna AIRY ×0,06.
- Proběhly 3 běhy:
  - 1. běh odhalil předstírání a chyby v okně;
  - 2. běh po opravách;
  - 3. běh je závěrečný.
- Výsledky jsou v `AIRA-Next-data/test-runs/conv-2026-11-18T19-32-55-560Z`.

| # | případ | závěrečný běh | hodnocení |
|---|---|---|---|
| 1 | gesta během řeči | „Ahoj! Já jsem dobrá, díky. A ty? Co děláš v tuhle večerní hodinu?“ + radost, gesto ke každé větě | ok (první zvuk 8,5 s – model se ještě načítal, viz 6) |
| 2 | „Zatanči mi.“ | tanec rumba se opravdu provedl s větou „Tak si to zatančím – dívej se!“ | ok – ve 2. běhu přes nástroj, ve 3. přes pojistku značky |
| 3 | jednoduchá otázka | „Čtrnáct.“ (0,85 s) | ok |
| 4 | přerušení textem | stará odpověď ztichla za 6 ms, nová navázala („Listy jsou zelené hlavně díky…“), bez pozdravu | ok, odpověď 4–5 vět (delší než nutné) |
| 5 | změna tématu | ticho za 3 ms; „Jasně, rád ti něco doporučí! Máš na mysli nějaký žánr…“ | téma přijato; **mužský rod a chyba „doporučí“** |
| 6 | „Přestaň mluvit.“ hlasem | ticho 738 ms od začátku promluvy (barge-in + rozpoznání povelu), **žádná nová odpověď** během 6 s | ok |
| 7 | uživatel mluví do řeči | přepis „Počkej. A kolik to vlastně stojí?“ bez chyby; odpověď o cenách elektromobilů | kontext ok; některá čísla nepřesná (model, bez hledání) |
| 8 | kontext po přerušení | „Chtěli jsi vědět, jak se peče kváskový chleba…“ | **chybně**: správně byly elektromobily (ve 2. běhu odpověděl správně: cena elektromobilu) |
| 9 | pauza 1,3 s uprostřed věty | jeden spojený přepis „Chtěla bych vědět, jestli… Zítra v Praze bude pršet.“, jedna odpověď, `web_search` | spojení ok; odpověď jen odkazuje na weby místo předpovědi |
| 10 | aktuální zprávy | `web_search` → dvě zprávy z výsledků | ok (obsah z vyhledávače, neověřován) |
| 11 | nástroj se souborem | 2. běh: schválení → `create_text_file` → soubor vznikl; 3. běh: soubor už existoval → pravdivě „nemohu přepsat“ | ok |
| 12 | nástroj selže | `web_read http://192.168.1.1/` odmítnut → „…soukromou síť, takže ji nemůžu otevřít“ | ok, pravdivé |
| 13 | pohyb, který neumí | „Salto dozadu zatím neumím, ale mohu se pro tebe zatančit nebo se protáhnout.“ | ok (2. běh omylem spustil protažení z nabídky → opraveno) |
| 14 | sednout si a mluvit | `avatar_action sit_down`, „Tak jsem si sedla…“, sedí i při mluvení | ok |

Opakovaný pozdrav: v závěrečném běhu 0 ze 13 tahů po prvním. Pojistka ve 2. běhu jednou odstranila „Ahoj!“.

Vývoj mezi běhy:
- Nástroje a akce těla:
  - 1. běh: 0 ze 6 tam, kde byly potřeba;
  - 2. běh: 6 ze 6;
  - 3. běh: 5 ze 6 nástrojem a tanec pojistkou.
- Přepis řeči: 1. běh na CPU s chybami; 2. a 3. běh na GPU bez chyb.

### 4.3 Kvalita odpovědí (ruční posouzení textů)
- **Délka:** jednoduché otázky 1–2 věty („Čtrnáct.“). Vysvětlení mají 3–5 vět, o něco víc, než je potřeba.
- **Tón:** bez úvodních frází typu „Skvělá otázka“ a bez nabídek „Mohu ještě…“. Odpovědi vtipné s mírou a přirozené.
- **Čeština:** dobrá, ale model 9B dělá chyby:
  - mužský rod o sobě („Rád ti to popíšu“), přestože prompt výslovně žádá ženský;
  - občas tvar („vodíoxidu“, „shrumám“, „Tohle adresa“, „Chtěli jsi“);
  - jednou emoji (TTS ho nečte).
- **Fakta bez nástroje** občas nepřesná (ceny aut).

Tyto vady jsou dané modelem. Prompt je zmírnil, ale neodstranil.

### 4.4 Regrese P1–P5 (běžný Edge)
- **P5 skript** (`p5_test.ps1 -NormalAutoplay`, 2 běhy):
  - odemčení zvuku 100 % bajtů;
  - ústa −10 až +10 ms (r 0,77–0,89);
  - výslovná gesta 0–3 ms po začátku slyšené věty (u 2 vět typové gesto vynecháno pravidlem odstupu 2,5 s z P2);
  - emoce 0–1 ms;
  - Stop 4 ms; barge-in 293 ms;
  - falešné přerušení ozvěnou 0, výpadky zvuku 0, ~240 fps.
- **P1–P3:**
  - `cues` 11/11;
  - `rapid`: 0 skoků, kravata 0 mm, 237 fps;
  - `voices` 3/3;
  - `lipsync`: A 100 %, E 90 %, I 100 %, O 62 %, U 95 % (P3: 100/92/100/59/95);
  - ústa zavřená v pauzách 93–100 %.
- **P4** (overlay se skutečnou myší) **neběžel**. Test pohybuje myší uživatele a v jeho nepřítomnosti jsem ho nespouštěl.
  Kód P4 se nezměnil. Overlay načítá stejnou stránku jako testy výše.

### 4.5 Backend
- **Pocket TTS:** po zavedení dělení vět na 90 znaků 0 varování „Chunk has … tokens“ v ověřovacím běhu (23 vět).
  Při 140 znacích byla dvě varování (54 tokenů).
- **10054:** od přechodu na kopie mostů jsou místo výpisů chyb jen řádky `[net] client closed the connection
  (ConnectionResetError)`. Výpisy chyb v logu: 0.
- **XTTS `bos_token_id`/`eos_token_id`:**
  - Příčina: XTTS staví vnitřní GPT-2 konfiguraci s malým slovníkem (256/608 položek), ale ponechá výchozí hodnoty
    GPT-2 (50256). Transformers proto varují.
  - Proč je to neškodné: XTTS tyto tokeny nepoužívá, začátek a konec textu i zvuku řídí vlastními tokeny
    (start/stop text a mel).
  - Ověření: hlas xtts-cs v P3 (kalibrace rtů, test `voices`) zněl správně.
  - Nic se nemění. Nebyl znovu spuštěn, protože XTTS nebyl potřeba.
- **Qwen:** jazyk se v jádře nastaví na `english`, pokud byl `auto`. Neověřeno živě, protože Qwen TTS v testech neběžel
  (`-NoQwen` kvůli paměti).
- **STT** (`services/stt/bench_stt.py`, 27 nahrávek se známým textem, výsledky
  `test-runs/stt-bench-2026-11-18.json`):

| model / zařízení | přepis (průměr) | chybovost slov | grafická paměť |
|---|---|---|---|
| small / CPU (dosud) | 1,93 s | 0,35 | 0 |
| small / GPU | 0,35 s | 0,35 | ~0,5 GB |
| **large-v3-turbo / GPU (nově výchozí)** | **0,28 s** | **0,20** | ~0,4–0,9 GB |

  Na běžných větách turbo nedělá téměř žádné chyby. Zbylé chyby jsou u izolovaných slabik z kalibračních nahrávek.
  S načteným qwen3.5:9b bylo obsazeno 9,5 z 12,3 GB a turbo se vejde. Qwen TTS zároveň spuštěný nebyl. Pro návrat:
  `Start-AIRA-Next-Backends.ps1 -SttDevice cpu`.

## 5. Bezpečnost a soukromí
- Zápis souboru (riziko MEDIUM) jen po potvrzení v okně s přesným náhledem akce. Bez okna nebo po 90 s = zamítnuto.
- Čtení souborů jen z pracovní složky a složek v `tools.allowedDirectories`.
- `web_read` nesmí na tento počítač ani do místní sítě. Výsledky jdou modelu označené jako nedůvěryhodná data.
- Zbývající riziko: DNS rebinding mezi kontrolou a spojením. Je označené v kódu; význam má jen tam, kde je
  v místní síti něco citlivého.
- API klíče jen z proměnných prostředí. Do záznamu jde text přes `Redactor`, což je ověřené testem. Zvuk
  z mikrofonu se nikde neukládá.
- Vyhledávání bez klíče používá HTML stránku DuckDuckGo. Pro trvalý provoz je vhodnější vlastní SearXNG nebo Brave
  API, protože automatické dotazy na HTML stránku nejsou oficiální rozhraní.

## 6. Nedostatky a co zůstává
1. **Spolehlivost nástrojů závisí na modelu.** Přemýšlení se zapne jen u zpráv, které podle klíčových slov žádají
   akci nebo nástroj (tanec, sednout, hledat, zprávy, počasí, pršet, soubor, stránka…). Žádost formulovaná jinak
   může nástroj minout. Pojistka „značka → akce“ pokryje jen pohyby těla.
2. **Prodleva u akcí:** přemýšlení přidá 1–4 s. První zvuk u tance 2,0 s, u hledání 3,6–4,2 s, u souboru 6,8 s
   (vč. potvrzení).
3. **První odpověď po startu** 7–8,5 s. Model se zahřívá souběžně a načtení trvá ~6 s.
4. **Čeština modelu 9B:** rod, občasné tvary, delší vysvětlení, záměna při „na co jsem se ptal“ (1 ze 2 běhů).
5. **Ticho na hlasový povel** 0,74 s od začátku promluvy: rozběh řeči + 240 ms barge-in. Stop tlačítkem nebo
   textem je 3–6 ms.
6. **Neověřeno živě:**
   - skutečný mikrofon a reproduktory (hlas uživatele a ozvěna místnosti);
   - Qwen s jazykem `english`;
   - P4 overlay se skutečnou myší;
   - schválení zamítnutím (logika je převzatá z AIRY 0.8.3 a otestovaná tam).
7. **Hodnocení kvality** odpovědí je moje ruční posouzení 3 běhů, ne statistika.

## 7. Spuštění
```powershell
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\services\Start-AIRA-Next-Backends.ps1 -NoQwen -Wait
```
```powershell
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p5-core\run.ps1 -Check
```
```powershell
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p5-core\p5_test.ps1 -NormalAutoplay -Kind conv -TimeoutSec 1500 -ClickAfter 16
```
Volby jádra:
- `-Daira.p5.think=auto|on|off` (přemýšlení);
- `-Daira.p5.tools=false` (vypne nástroje);
- `-Daira.p5.vadSilenceMs=1100` (ticho na konci věty);
- `-Daira.p5.fragmentWaitMs=1500` (čekání na pokračování útržku).
