# P5 – jádro AIRY bez okna + streamovaná řeč, gesta a přerušování (prototyp)

Jádro AIRY 0.8.3 (třídy **beze změny** z `D:\AI\AIRA-Desktop-v0.8.3\target\classes`, jen čtení),
vyměněné jsou jen dva konce podle architektury (kap. 5.2): zvukový výstup jde do okna postavy a mikrofon
přichází z okna. Jedno spojení WebSocket na 127.0.0.1 s tokenem. Výsledky: `docs/P5_REPORT.md`.

| Soubor | Účel |
|---|---|
| `src/.../ConversationEngine.java` | řízení konverzace (místo `AiraOrchestrator`): povely k zastavení, přerušení se zachováním slyšeného textu, poznámky pro další tah, nástroje, tělo, prompt s verzí, spojování nedokončených hlasových promluv |
| `src/.../AvatarBridge.java` | tělo pro model: schopnosti z okna, nástroj `avatar_action` s výsledkem, seznam gest a emocí |
| `src/.../ConversationStore.java` | trvalý záznam rozhovorů (SQLite + fulltext, export TXT/MD/JSON, maskování hesel a klíčů) |
| `src/.../WebTools.java` | `web_search` (DuckDuckGo / SearXNG / Brave) a `web_read` (jen veřejné adresy) |
| `src/.../SpeechChunker.java` | dělení příliš dlouhých vět před TTS (≤ 140 znaků) |
| `src/.../Utterances.java` | rozpoznání povelu k zastavení a nedokončené promluvy |
| `src/.../EngineCheck.java` | samokontrola logiky konverzace bez služeb (`run.ps1 -Check`) |
| `prompts/aira-system.cs.txt` | systémový prompt s verzí (první řádek), `{AVATAR_CAPABILITIES}` doplní jádro |
| `src/.../CoreGateway.java` | zapojení jádra AIRY, WebSocket server (token, jen 127.0.0.1), události → protokol, povely z okna |
| `src/.../UiPcmLine.java` | „zvukové zařízení“ = okno postavy (rozhraní `PcmLine` z `AudioOutputService`); řízení toku podle potvrzení přehraných bajtů |
| `src/.../AnnouncingTts.java` | obal TTS: `speech.begin` (text, gesta věty, hlas) a `speech.end` (bajty) |
| `src/.../CueTracker.java` | pozice značek `[[emotion:x]]`/`[[action:y]]` v proudu → gesta ke správné větě (obal poskytovatele a výstupu řeči, orchestrátor beze změny) |
| `src/.../ScriptOrModelProvider.java` | testy: zpráva `SCRIPT:<text>` = přesně tato odpověď streamovaná tempem modelu; jinak Ollama |
| `src/.../CueTrackerCheck.java` | samokontrola sledování značek se skutečným parserem a segmentérem AIRY |
| `run.ps1` | překlad (`javac`, JDK 21, bez Mavenu) a spuštění; `-Check` = samokontrola |
| `p5_test.ps1` | `-Kind conv` = sada 14 konverzačních případů s živým modelem; automatický test v okně Edge (odemčení zvuku, skript, Stop, nová otázka, ozvěna, barge-in, živá odpověď), `-Record` = video, `-NormalAutoplay` = běžný Edge bez výjimky pro autoplay (klik přes DevTools testovacího prohlížeče, `p1-vrm/tools/cdp_click.ps1`), `-Kind p5long -Extra minutes=15` = dlouhý běh |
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
