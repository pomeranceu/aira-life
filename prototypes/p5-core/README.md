# P5 – jádro AIRY bez okna + streamovaná řeč, gesta a přerušování (prototyp)

Jádro AIRY 0.8.3 (třídy **beze změny** z `D:\AI\AIRA-Desktop-v0.8.3\target\classes`, jen čtení),
vyměněné jsou jen dva konce podle architektury (kap. 5.2): zvukový výstup jde do okna postavy a mikrofon
přichází z okna. Jedno spojení WebSocket na 127.0.0.1 s tokenem. Výsledky: `docs/P5_REPORT.md`.

| Soubor | Účel |
|---|---|
| `src/.../ConversationEngine.java` | řízení konverzace (místo `AiraOrchestrator`): povely k zastavení, přerušení se zachováním slyšeného textu, poznámky pro další tah, nástroje, tělo, prompt s verzí, spojování nedokončených hlasových promluv |
| `src/.../AvatarBridge.java` | tělo: schopnosti a stav z okna (pozice, co právě dělá), strukturované příkazy `avatar.command` s potvrzením `avatar.result` a skutečným začátkem/koncem `avatar.event`, rozpoznání oznámeného pohybu („sednu si“) |
| `src/.../ConversationStore.java` | trvalý záznam rozhovorů (SQLite + fulltext, export TXT/MD/JSON, maskování hesel a klíčů) |
| `src/.../WebTools.java` | `web_search` (DuckDuckGo / SearXNG / Brave) a `web_read` (jen veřejné adresy) |
| `src/.../SpeechChunker.java` | text pro hlas po jedné větě (Pocket po první větě končí), nejvýš 90 znaků, krátké věty připojené k sousední; nic se nezahodí |
| `src/.../TtsText.java` | text pro český hlas: čísla slovy, zkratky, pomlčky a uvozovky (na nich Pocket končil); zobrazený text beze změny |
| `src/.../SpeechTrace.java` | záznam všech fází řeči (`<home>/trace/speech-<datum>.jsonl`) a porovnání slov |
| `tools/analyze_trace.py` | výpis záznamu po tazích: model → viditelný text → části → text pro hlas → zvuk → slyšeno, kontrola zvuku, verdikt |
| `tools/probe_tools.ps1` | volá model přímo s promptem AIRY: volá nástroje? (`-Think`, `-Asks 'a|b'`) |
| `src/.../Utterances.java` | rozpoznání povelu k zastavení, nedokončené promluvy, pokynu k pohybu („vstaň a protáhni se“) a žádosti o nástroj |
| `src/.../EngineCheck.java` | samokontrola logiky konverzace bez služeb (`run.ps1 -Check`) |
| `prompts/aira-system.cs.txt` | systémový prompt s verzí (první řádek), `{AVATAR_CAPABILITIES}` doplní jádro |
| `src/.../CoreGateway.java` | zapojení jádra AIRY, WebSocket server (token, jen 127.0.0.1), události → protokol, povely z okna |
| `src/.../UiPcmLine.java` | „zvukové zařízení“ = okno postavy (rozhraní `PcmLine` z `AudioOutputService`); řízení toku podle potvrzení přehraných bajtů |
| `src/.../AnnouncingTts.java` | obal TTS: `speech.begin` (text, gesta věty, hlas) a `speech.end` (bajty) |
| `src/.../CueTracker.java` | pozice značek `[[emotion:x]]`/`[[action:y]]` v proudu → gesta ke správné větě (obal poskytovatele a výstupu řeči, orchestrátor beze změny) |
| `src/.../ScriptOrModelProvider.java` | testy: zpráva `SCRIPT:<text>` = přesně tato odpověď streamovaná tempem modelu; jinak Ollama |
| `src/.../CueTrackerCheck.java` | samokontrola sledování značek se skutečným parserem a segmentérem AIRY |
| `run.ps1` | překlad (`javac`, JDK 21, bez Mavenu) a spuštění; `-Check` = samokontrola |
| `p5_test.ps1` | `-Kind voice` = souvislý hlasový rozhovor (testovací mikrofon); `-Kind conv` = sada 14 konverzačních případů s živým modelem; `-VerifySpeech` = jádro přepíše zvuk každé věty a porovná slova; automatický test v okně Edge (odemčení zvuku, skript, Stop, nová otázka, ozvěna, barge-in, živá odpověď), `-Record` = video, `-NormalAutoplay` = běžný Edge bez výjimky pro autoplay (klik přes DevTools testovacího prohlížeče, `p1-vrm/tools/cdp_click.ps1`), `-Kind p5long -Extra minutes=15` = dlouhý běh |
| `p5_live.ps1` | ruční test se skutečným mikrofonem a reproduktory |
| `../p1-vrm/src/corelink.js` | klient v okně postavy: přehrávání proudu, rty, gesta a stavy podle zvukových hodin, mikrofon 16 kHz |

Knihovny (`lib/`, mimo git, ověřené SHA-1 z Maven Central): Java-WebSocket 1.6.0 (MIT), slf4j-api 2.0.13 (MIT).
Data: vlastní složka `D:\AI\AIRA-Next-data\p5-home` (`conversations.db` = historie rozhovorů, `workspace` = pracovní složka nástrojů); `~/.aira` se neotevírá. Nástroje zapnuté (`-Daira.p5.tools=false` vypne); zápis souboru jen po potvrzení v okně. Vyhledávání: výchozí DuckDuckGo; `AIRA_SEARXNG_URL` nebo `BRAVE_API_KEY` (jen proměnná prostředí, nikdy v kódu ani v konfiguraci).

```bash
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p5-core\run.ps1 -Check
```

```bash
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p5-core\p5_test.ps1 -NormalAutoplay -Record -ClickAfter 16
```

Okno postavy funguje i bez jádra (samostatný avatar); stav spojení a výzva k zapnutí zvuku jsou v panelu
„Rozhovor s jádrem“. Zvuk se zapne prvním kliknutím nebo klávesou do stránky (pravidlo prohlížeče).

```bash
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p5-core\p5_live.ps1
```

## Hovor s AIROU (`AIRA.cmd`)

`start_aira.ps1` spustí Whisper, Pocket TTS, SearXNG, Ollamu, jádro s `-Daira.p5.brain=window` a okno `?brain=window`. Mozek se volí v okně:

- **Ovládání aplikací** (`AppControl`, `tools/apps.ps1`): `spotify_play`, `media_control` (přehrávač a hlasitost), `app_look`, `app_click`, `app_type`
  přes UI Automation a média Windows, bez pohybu myší. Kliknutí a psaní potvrzuje uživatel v okně AIRY. Příkazové řádky, správci hesel, Claude a okno AIRY
  jsou zakázané. Jasné příkazy k hudbě a otevření stránek vykoná jádro rovnou (`AgentPlan.media`, `AgentPlan.page`).
- **Otevři to**: jádro si 15 minut pamatuje odkazy z posledního `web_search` nebo `video_search`. „Otevři to“, „pusť to druhé“ i „najdi … a otevři to“
  vykoná samo (`AgentPlan.found`, `beforeOpening`); model je má navíc v situaci. `video_search` bere nejnovější videa tvůrce z veřejného přehledu kanálu.
- **Textový model** (`p1-vrm/src/cloud.js`): řeč zůstává v jádru (VAD, Whisper, Pocket TTS), odpovídá textový Gemini nebo model z NVIDIA API (`OpenAiProvider`,
  klíč z aistudio.google.com nebo build.nvidia.com se zadává v okně) nebo model nainstalovaný v Ollamě (bez klíče a bez limitu). Místnímu modelu jádro u povelů
  nejdřív vybere nástroj bez povahy (`ConversationEngine.runDesktop`), s povahou nástroje nevolal.
  Při zavolání jádro vybraný model vyzkouší (u „NVIDIA · nejrychlejší“ vezme první, který odpoví, `OpenAiProvider.pick`); když žádný do 2,5 s, použije místní.
  **Jazyk se řídí mozkem** (`brain.set`, pole `lang`): česky jen Gemini, NVIDIA i místní model celé anglicky (přepis, pokyny, odpovědi i hlas), i když na místní
  hovor spadne sám. Hlasy jsou v `p1-vrm/src/voices.js`: textové modely Anna, Azelma, Eve a Jane
  (Pocket TTS, česky i anglicky, hotový hlas se stáhne při prvním výběru), česky navíc a jako výchozí původní hlas AIRY; Gemini Live má 30 vlastních. Výběr pošle `voice.set` a zazní ukázka. Když anglicky
  Pocket neběží, zaskočí Zira. Po změně jazyka začíná rozhovor znovu, paměť zůstává.
  AIRA čeká na jméno nebo tři tlesknutí (`Attention`, `p1-vrm/src/claps.js`), pak 3 minuty poslouchá bez oslovení; „to je všechno“ ji uspí hned.
  Přepis řeči, která není pro ni, se zahodí: nezobrazí se, neuloží ani neodešle.
- **Gemini Live** (`p1-vrm/src/gemini.js`, výchozí): poslech, myšlení i hlas přímo z okna, jádro jen provádí nástroje. Po vyčerpání denního
  limitu `gemini-live-1` přejde na `gemini-4-live`. Po 3 minutách ticha usne: Googlu jde jen ticho a jádro čeká na jméno (`mic.start` s `mode: wake`).
  Prodlevu odpovědi zapisuje do trace jako `live.latency`.

Nástroje v počítači jsou v `DesktopTools`, povahy v `p1-vrm/src/personas.js`, společný panel v `p1-vrm/src/panel.js`.
Klíč se zadává v panelu a zůstává v prohlížeči. Bezplatný klíč má 20 požadavků denně (reset o půlnoci pacifického času);
připojením je i změna povahy nebo hlasu během hovoru. Paměť a úkoly: `p5-home/pamet.txt`, `p5-home/ukoly.txt`.
