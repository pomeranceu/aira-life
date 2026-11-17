# Soupis současné AIRY (zdroj migrace)

Zdroj: `D:\AI\AIRA-Desktop-v0.8.3`, větev `aira-2.0` (commit `451adf1`), stav 2026-11-17.
Účel: nic se nesmí při migraci ztratit. Každá položka má v AIRA Next svůj cíl (sloupec „Cíl“).
Legenda cílů: **jádro** = přenáší se beze změny do `core/` · **UI** = nové rozhraní · **zrušeno** = nahrazeno.

## 1. Povely a ovládání

| Povel | Kde dnes | Co dělá | Cíl |
|---|---|---|---|
| `chat` | kruhové menu | otevře chat | UI: Domů / dvojklik na postavu |
| `mic` | kruhové menu | zapne/vypne naslouchání | UI: panel rychlých akcí |
| `voice` | kruhové menu | zapne/vypne hlasový výstup | UI: panel rychlých akcí, Hlas |
| `characters` | kruhové menu | správce postav | UI: Postava |
| `memory` | kruhové menu | nastavení → Paměť | UI: Paměť |
| `hide` | kruhové menu | skryje postavu | UI: tray, panel rychlých akcí |
| `settings` | kruhové menu | nastavení | UI: Nastavení |
| `pause` | kruhové menu | pozastaví animace a samostatnou aktivitu | UI: panel rychlých akcí |
| `dnd` | kruhové menu | Nerušit (blokuje proaktivitu, uspí postavu) | UI: panel rychlých akcí, tray |
| `movement` | kruhové menu | volný pohyb postavy po ploše | UI: Postava → chování |
| `quit` | kruhové menu | ukončí aplikaci | UI: tray |
| Zastavit řeč a generování | tray | `turn.stop` | UI: tray, tlačítko Stop |
| **F2 podržet** | chat (jen v okně) | push-to-talk: držení nahrává, puštění ukončí | UI: **globálně** (rozhodnutí 2026-11-17) |
| Barge-in | hlas | mluvení do řeči AIRY ji přeruší | jádro (`VoiceSessionController`) |
| Stop | chat | zastaví generování i řeč | UI |
| Kliknutí na postavu | avatar | interakce, zaznamená aktivitu uživatele | UI + `user.activity` |

Mluvené klíčové povely (např. „AIRO, stop“) v kódu **nejsou**; hlasem se vede jen konverzace.

## 2. Značky v odpovědi modelu (`ReplyStreamParser`)

- Tvar `[[emotion:x]]`, `[[action:y]]`, `[[avatar_action:y]]`. Dobře utvořená značka se z textu i řeči vždy skryje,
  účinek mají jen hodnoty z whitelistu (hodnota z druhého seznamu se zařadí správně).
- Emoce: `neutral, happy, sad, confused, surprised`.
- Akce: `wave, nod, thanks, greeting, think, look, stretch`.
- Cíl: jádro (beze změny); UI mapuje na výrazy a gesta (`avatar.cue`). Slovník se v E4 rozšíří.

## 3. Nástroje (`ToolBroker`)

Pořadí kontrol: nástroje povoleny → známý nástroj → úroveň rizika → validace argumentů + PathGuard →
schválení (MEDIUM/HIGH) → spuštění s časovým limitem 20 s → audit. Výstup zkrácen na 8000 znaků.

| Nástroj | Riziko | Parametry a limity |
|---|---|---|
| `get_system_status` | LOW | — ; stav modelu, hlasu, paměti |
| `list_allowed_directory` | LOW | `path?`; max. 200 položek |
| `search_files` | LOW | `query` (část názvu); max. 50 výsledků, 50 000 navštívených |
| `read_text_file` | LOW | `path`; UTF-8, prvních 64 kB |
| `suggest_memory` | LOW | návrh vzpomínky, uživatel schvaluje |
| `create_text_file` | MEDIUM | `file_name`, `content`; jen přímo do pracovní složky, přípony `.txt .md .csv .json .log`, max. 100 000 znaků, nikdy nepřepíše existující soubor (`CREATE_NEW`) |
| `open_application` | MEDIUM | `name` přesně ze seznamu povolených aplikací |
| `open_url` | MEDIUM | `url` jen http/https |

- Schvalování (`ApprovalService`): jednorázový token platný 90 s, náhled akce; dnes JavaFX `ApprovalDialog`.
- `PathGuard`: povolené kořeny, kanonická cesta, odmítá `..` a odkazy ven; zakázané složky
  (`.ssh, .gnupg, .aws, .azure, .kube, .docker, .ollama, .password-store, .mozilla, keychains, credentials,
  login data, user data, system32, syswow64, $recycle.bin, system volume information`), soubory
  (`.env, .netrc, .git-credentials, id_rsa…, wallet.dat, cookies, logins.json, key4.db, secrets.*…`) a přípony
  (`.pem .key .pfx .p12 .kdbx .keystore .jks .ppk .asc .gpg`); domovská složka AIRY je chráněná.
- Audit: tabulka `tool_audit`. Žádný neomezený shell.
- Cíl: jádro beze změny; dialog → `approval.request` / `approval.answer` + modální okno v UI.

## 4. Osobnost a prompty

- `src/main/resources/cz/aira/prompts/identity.txt` (identita, `{name}`, `{language}`),
  `app-instructions.txt` (pravidla aplikace, značky, nástroje). Texty se přenáší beze změny.
- `PersonaPromptBuilder` přidává: stručnost (`short|balanced|detailed`), formálnost (`informal|formal`),
  humor (`none|light|playful`), jazyk (`cs|en|sk|de`), povahu a popis postavy (max. 300 znaků),
  „bez nástrojů“, proaktivní režim (max. dvě nevtíravé věty), na konec den/čas a schválené vzpomínky
  (proměnlivý kontext na konci kvůli cache prefixu v Ollamě).
- Preferovaný model `qwen3.5:9b` (automatický výběr ho řadí první).

## 5. Data a soubory (domovská složka `~/.aira`, přepsatelná `aira.home`)

| Soubor | Obsah | Cíl |
|---|---|---|
| `aira.properties` | konfigurace (kap. 6), bez tajemství | import kopie do `~/.aira-next` |
| `aira.db` | SQLite (kap. 7) | import kopie |
| `settings.properties` | staré nastavení shellu: `freeMovement, doNotDisturb, paused, alwaysOnTop, live2dSdkPath` | import hodnot (kromě Live2D) |
| `characters/` + `character-state.properties` | profily postav: `id, name, description, personality, voice, activity, freeMovement, modelPath` | import, `modelPath` → VRM |
| `logs/`, `exports/`, `workspace/` | logy, exporty paměti, pracovní složka nástrojů | nové složky, staré se nemění |

Tajemství: jen z proměnných prostředí (`Secrets`), nikdy v souborech ani logu (`Redactor`).

## 6. Konfigurace (`AiraConfig`, výchozí hodnoty)

| Klíč | Výchozí |
|---|---|
| `ai.ollama.baseUrl` | `http://127.0.0.1:11434` |
| `ai.ollama.model`, `ai.ollama.toolModel` | prázdné (automatický výběr) |
| `ai.ollama.think` | `false` |
| `ai.connectTimeoutSeconds` / `requestTimeoutSeconds` / `stallTimeoutSeconds` | 5 / 120 / 60 |
| `ai.contextMessages`, `ai.temperature`, `ai.numCtx` | 24, 0.7, 8192 |
| `tts.enabled`, `tts.provider` | `true`, `auto` (`auto|neural|qwen|windows`) |
| `tts.neural.engine`, `tts.neural.baseUrl`, `tts.xtts.baseUrl`, `tts.neural.voice` | `pocket`, `:8766`, `:8767`, `aira-female-reference` |
| `tts.qwen.baseUrl`, `tts.qwen.voice`, `tts.qwen.language` | `:8080`, prázdné, `auto` |
| `tts.windows.voice`, `tts.windows.rate`, `tts.volume`, `tts.timeoutSeconds` | prázdné, 0, 1.0, 60 |
| `stt.baseUrl`, `stt.language`, `stt.timeoutSeconds` | `:8765`, `cs`, 60 |
| `voice.inputDevice`, `voice.mode` | prázdné, `push_to_talk` |
| `voice.vadSensitivity`, `voice.vadSilenceMs`, `voice.bargeIn` | 0.5, 800, `true` |
| `memory.saveHistory`, `memory.longTermEnabled`, `memory.autoApproveSuggestions` | `true`, `true`, `false` |
| `persona.brevity`, `persona.formality`, `persona.humor`, `persona.language` | `balanced`, `informal`, `light`, `cs` |
| `proactive.enabled`, `proactive.minIntervalMinutes`, `proactive.maxPerDay` | `false`, 90, 4 |
| `proactive.quietHoursStart`, `proactive.quietHoursEnd` | `22:00`, `08:00` |
| `tools.enabled`, `tools.allowedDirectories`, `tools.allowedApplications`, `tools.workspace` | `true`, prázdné, prázdné, prázdné |
| `plugins.enabled` | `aira.clock` |
| `character.emotions`, `character.lipSync` | `true`, `true` |

## 7. Databáze SQLite (migrace V1–V3)

- `conversations(id, title, project, created_at, updated_at)`
- `messages(id, conversation_id → conversations ON DELETE CASCADE, role, content, created_at)` + index
- `memory_entries(id, content, category, project, status, confidence, created_at, updated_at)` + index `status`
- `memory_tags(memory_id, tag)`, `memory_sources(id, memory_id, source_type, conversation_id, message_id, note)`
- `settings(key, value)`, `tool_audit(id, created_at, tool, risk, decision, arguments, outcome, detail)`
- V2: FTS5 `memory_fts(content, category)`, `messages_fts(content)`, tokenizer `unicode61 remove_diacritics 2`, triggery
- V3: `memory_suggestions(id, content, category, conversation_id, created_at)`
- `schema_version`. Paměť: max. 1000 znaků na vzpomínku, `SensitiveDataFilter` odmítá hesla, klíče, čísla karet,
  rodná čísla, IBAN a česká čísla účtů. FTS dotaz max. 12 termů se stop-slovy.

Cíl: jádro beze změny; migrace V4+ jen přidávají.

## 8. Události jádra (`AiraEvent`)

`ActivityChanged(OFFLINE|READY|LISTENING|THINKING|SPEAKING|ERROR|SLEEP)`, `TurnStarted(TEXT|VOICE|PROACTIVE)`,
`AssistantDelta`, `AssistantCompleted`, `TurnFailed`, `EmotionSuggested`, `ToolActivity`, `SpeechStarted`,
`SpeechFinished`, `SpeechLevel`, `SpeechFailed`, `MicrophoneStateChanged`, `MicrophoneLevel`, `ListeningChanged`,
`TranscriptReady`, `VoiceError`, `BargeIn`, `HealthChanged(HealthStatus)`, `MemorySuggested`, `MemoryChanged`,
`TurnMetrics`, `SpeechMetrics`.
Cíl: gateway je převádí na zprávy protokolu (architektura, kap. 4.3).

## 9. Proaktivita (`ProactivityScheduler`)

Ve výchozím stavu vypnutá. Kontrola každou minutu; povolí jen když: zapnuto, ne Nerušit, mimo tichý čas,
od posledního oslovení uplynul minimální interval, denní limit nevyčerpán, uživatel nečinný ≥ 5 min,
AIRA nic nedělá. Spuštění aplikace se počítá jako aktivita. Cíl: jádro beze změny.

## 10. Pluginy (`PluginApi` 2.0)

Kompilované Java třídy, nic se nestahuje. Manifest: `id` (`autor.nazev`), název, verze, autor, licence,
oprávnění `REGISTER_TOOLS | MEMORY_READ | MEMORY_SUGGEST`, deklarované nástroje, zdroje dat, min. verze.
Vestavěný `aira.clock`. Cíl: jádro beze změny.

## 11. Lokální služby a API

| Služba | Adresa | API |
|---|---|---|
| Ollama | `127.0.0.1:11434` | `/api/chat` (stream, tools, `num_ctx`, `keep_alive`), `/api/tags`, `/api/ps` |
| STT bridge (`tools/stt/aira_stt_server.py`) | `:8765` | `GET /health`, `POST /v1/transcribe?language=cs` (WAV nebo s16le 16 kHz) |
| Pocket TTS bridge | `:8766` | `GET /health`, `/ready`, `/v1/audio/voices`; `POST /v1/audio/speech` `{input, voice, response_format:"pcm", language}` → chunked s16le s hlavičkami `X-Audio-*`; chyby `{"error":{"message","type"}}`; zavření spojení zastaví syntézu |
| XTTS bridge (volitelný) | `:8767` | stejný protokol |
| Qwen3-TTS | `:8080` | stejný protokol (angličtina) |
| Windows SAPI | — | nouzová záloha |

Spouštění: `tools/Start-AIRA-Backends.ps1` (čte `tts.neural.engine`; xtts = bez Qwenu), logy `~/.aira/logs`.
Všechny služby jen na 127.0.0.1; audio ani text se v bridgích neukládají.

## 12. Postava a animace (nepřenáší se jako kód)

- 3D: Esper Zero (`assets/esper-zero/scene_rigged_animated.glb`), renderer jMonkeyEngine (`EsperZero3DRenderer`, offscreen + kopie přes CPU).
- 25 klipů: 2 herní (`Original_Greeting`, `Original_Idle`) a 23 `Ext_*` z Mixamo. **`Ext_*` jsou ve zdroji rozbité**
  (pánev se otáčí o 110–146°; zjištěno v P1), zdrojové FBX z Mixamo (20 souborů) jsou v `assets/animations/fbx`.
- Live2D (Cubism JNI) a 2D `AvatarView` – zrušeno.
- Cíl: VRM + animační systém (P1, E4).
