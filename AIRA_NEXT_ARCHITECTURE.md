# AIRA Next – architektura nové aplikace

Stav: návrh schválen 2026-11-17; prototypy P1–P4 hotové (viz `docs/TASKS.md`).
**Cílová platforma: výhradně Windows 10 x64** (rozhodnutí uživatele 2026-11-18, kap. 11.6). Windows 11 se
nepodporuje ani netestuje.
Podklady:
- zdrojové kódy pěti projektů naklonované jen ke čtení do `D:\AI\_research\` (nic z nich se nespouštělo);
- současná AIRA v `D:\AI\AIRA-Desktop-v0.8.3` (větev `aira-2.0`; zůstává beze změny);
- měření VRAM z `docs/VOICE_PIPELINE.md` současné AIRY.

Značení: ✅ ano, ◐ částečně, ❌ ne. Odhad = zatím nezměřeno, ověří se v prototypu.

---

## 1. Porovnání pěti projektů

### 1.1 Přehled

| | xiaokeai-aihuman | ARPAHLS/avatar | Vtubecord | Hannah | open-vrm-companion |
|---|---|---|---|---|---|
| Co to je | Kompletní 3D společnice (Čína), desktopový mazlíček | Čistý VRM „stage“ a overlay bez AI | AI VTuber s Live2D a Discordem | 3D asistentka s gesty z AI modelu | Demo, dva HTML soubory |
| Licence kódu | Apache-2.0 (+ NOTICE; jméno „xiaoke.ai“ chráněno) | MIT | **žádná** (bez souboru LICENSE = všechna práva vyhrazena) | MIT | MIT |
| Frontend | Vue 3 + TypeScript + three.js 0.185 + three-vrm 3.5 + naive-ui | React 19 + @react-three/fiber 9 + three 0.178 + three-vrm 3.4 | React 18 + Tailwind + pixi-live2d-display 0.4 | React 18 + R3F 8 + three 0.167 + three-vrm 3.5 | Čisté HTML, three 0.160 z CDN |
| Desktopová obálka | Electron 35 | Electron 34 | Tauri | Electron 33 | žádná (prohlížeč) |
| Backend | Python FastAPI | žádný | Python FastAPI | Node.js (ESM) + Python sidecary | Python Flask |
| Formát postavy | VRM, MMD (PMX), GLB | VRM 0/1 | Live2D | VRM | VRM |
| Animace | procedurální idle (sinusy), MMD/VMD motion, tanec, kamera, mocap z webkamery | VRMA klipy, crossfade, sekvence | Live2D motion3 + parametrové presety | idle procedurálně, 7 předpečených gest, co-speech gesta z modelu text→pohyb | BVH klipy (z Mixamo) |
| Emoce | 4 (happy, angry, sad, relaxed) + ruční morph targety | ❌ | ~15 parametrových presetů | mapování emocí na VRM výrazy | ~10 výrazů s doznívá­ním |
| Synchronizace rtů | hlasitost (RMS) → jediný tvar „aa“ | hlasitost → cyklování 5 vizémů (bez fonémů) | hlasitost → MouthOpenY | **z textu** (písmena → vizémy, časování odhadem) | hlasitost |
| Oči | mrkání | mrkání | Live2D parametry | mrkání, sakády, look-at | mrkání, look-at na kameru |
| Windows | ✅ (start.bat, Electron) | ✅ (NSIS instalátor) | ✅ (NSIS/MSI) | ◐ (primárně Linux; Electron overlay i na Windows) | ❌ (start.sh) |
| Ollama | ◐ přes OpenAI-kompatibilní API | ❌ | ✅ | ✅ nativně | ◐ výměnou endpointu (výchozí Groq cloud) |
| Testy | 4 pytest soubory | node --test, CI, validace licencí assetů | 4 unit testy | vitest + jest, ~25 souborů | ❌ |
| Aktivita (k 2026-11-17) | 23 commitů 26. 8.–12. 10. 2026, 1 autor, 0 hvězd | 74 commitů 31. 7.–6. 9. 2026, v0.8.0, 33 hvězd, 20 otevřených issues | 15 commitů za jediný den 27. 8. 2026, 1 hvězda | 329 commitů 21. 7.–6. 9. 2026, v1.0.17, 4 hvězdy | 22 commitů za jediný den, **archivováno** |

### 1.2 Co ukázal zdrojový kód (nejen README)

**xiaokeai-aihuman** (`companion/frontend/src/engine`, `features/performance`, `desktop/main.js`)
- Nejširší funkčnost. Zahrnuje režisér výstupu (`performance/orchestrator.ts`), který dělí text na věty pro TTS a převádí značky odpovědi na výraz, pohyb, tanec a záběr kamery.
- Dále: MMD fyziku přes ammo.wasm, mocap z webkamery (MediaPipe), potlačení ozvěny (`@ennuicastr/webrtcaec3.js`) a režim průhledného mazlíčka.
  - Klikání skrz okno řeší `setIgnoreMouseEvents(true, {forward:true})` a přepíná ho podle toho, co je pod kurzorem.
- Engine je monolit: `stage.ts` má 1429 řádků.
- Synchronizace rtů (`lipsync.ts`, 45 řádků) je jen RMS hlasitost vynásobená 7, která řídí jediný tvar „aa“. Idle (`idle.ts`) jsou tři sinusovky.
- Užitečný je **adaptér pro ne-VRM modely** (`engine/avatar/mesh.ts` + `mappings.ts`): mapa kostí a tvarových klíčů pro GLB (ARKit/Mixamo) a PMX.
- Backend duplikuje vše, co AIRA už má (LLM brána, ASR sherpa-onnx, Qwen TTS, mem0 paměť, embeddingy). Má konfliktní piny `transformers==4.57.3` a cloudové služby (dashscope, edge-tts).
- Většina obsahu (tarot, hudba, kamery VMD, čínské persony) je pro AIRU zbytečná. Assety stažené z aplaybox obvykle zakazují komerční použití i redistribuci.

**ARPAHLS/avatar** (`avatar/src/components/avatar`, `hooks`, `lib/stageCommands.js`, `electron/main.cjs`)
- Nejčistší a nejlépe udržovaný kód.
  - `VrmAvatar.jsx` správně uvolňuje GPU paměť při výměně modelu (`VRMUtils.deepDispose`).
  - Řeší otočení VRM 0.x a odděluje uživatelskou transformaci od korekce modelu.
  - `useVrmAnimation.js`: VRMA s omezenou cache (24), crossfade 0,65 s, sekvence intro/smyčka a číslo generace proti souběhu požadavků.
- Všechny změny stavu jdou přes jednu validovanou vrstvu příkazů (`stageCommands.js`) sdílenou menu, klávesovými zkratkami i lokálním API („agent bus“ na 127.0.0.1 s tokenem, volitelně MCP).
- Electron okno je průhledné, bez rámu, volitelně vždy navrchu, s přichytáváním do mřížky 3×3 a předvolbami velikosti.
- Slabiny:
  - synchronizace rtů jen cykluje vizémy podle hlasitosti (`useAmplitudeLipSync.js`), není z fonémů;
  - chybí emoce, look-at i sakády;
  - nemá žádnou AI část;
  - nekontroluje klikání skrz průhledné pixely (celé okno je klikatelné).
- Dokumentace licencí assetů je strojově čitelná (`docs/assets-manifest.yml`) a kontroluje se v CI.

**Vtubecord** (`frontend/src/hooks/useLive2d.ts`, `backend/app`)
- Live2D přes `pixi-live2d-display` 0.4. Knihovna se už nevyvíjí a potřebuje proprietární Cubism Core (`live2dcubismcore.min.js`).
- Výrazy jsou ručně laděné sady parametrů pro stavy (listening, speaking, thinking…). Ústa se otevírají podle hlasitosti.
- Backend je velký FastAPI (`routes.py` 4233 řádků, `discord_bridge.py` 1710) s integracemi Discord, Spotify a OBS.
- **Repozitář nemá licenci**, takže kód nesmíme převzít. Historie je jednorázový export z jednoho dne.
- Live2D je 2D. Pro Esper Zero (3D) nepoužitelné.

**Hannah** (`frontend/src/components/VrmAvatar.jsx`, `retarget/`, `backend/src/pipeline`)
- Nejlepší „živost“ postavy:
  - auto look-at s limity;
  - sakády očí, mrkání a procedurální dýchání a pohupování po kloubech;
  - návrat z gesta do idle s časovou konstantou;
  - mapování emocí a vizémů na VRM výrazy podle toho, co model skutečně má.
- Co-speech gesta generuje vlastní model text→pohyb (sidecar :8005, záloha EMAGE). Výstup ve formátu SMPL-X se přepočítává na VRM kostru.
  - Pohyb je přirozený, ale stojí VRAM a tělový model SMPL-X má **nekomerční výzkumnou licenci**.
- Synchronizace rtů (`pipeline/lipsync.js`) se **počítá z textu** podle písmen, ne ze zvuku, takže se rty rozcházejí se skutečnou řečí.
- README uvádí „~14 GB VRAM v typické relaci“, což je nad naším rozpočtem.
- Nástroj terminál pouští příkazy z modelu a zastavuje jen ty, které odpovídají regulárnímu výrazu `DANGER` (`tools.js`). To **porušuje naše pravidlo** (žádný neomezený shell z modelu).
- Spouštění je primárně bash (Linux, Hyprland, X11).

**open-vrm-companion** (`webui.html` 2875 řádků, `groq_bridge.py`)
- Dva velké HTML soubory s importy z CDN za běhu a cloudovým Groq API.
- BVH animace pocházejí z Mixamo, jejichž samostatné soubory se nesmí redistribuovat.
- Paměť je JSON a textový soubor. Repozitář je archivovaný.
- Použitelná je jen drobnost: nastavení rozsahu look-at pro VRM 0.x.

### 1.3 Hodnocení pro AIRU (1 = nevhodné, 5 = výborné)

| Kritérium | xiaokeai | avatar | Vtubecord | Hannah | open-vrm |
|---|---|---|---|---|---|
| Kvalita kódu a udržitelnost | 3 | **5** | 2 | 4 | 1 |
| Animace a živost postavy | 4 | 3 | 3 (2D) | **5** | 2 |
| Emoce a ovládání avatara | 4 | 3 | 4 | **4** | 3 |
| Synchronizace rtů | 2 | 2 | 2 | 2 | 2 |
| Desktopové okno (průhlednost, overlay) | **5** | 4 | 2 | 3 | 0 |
| Windows | 4 | **5** | 4 | 2 | 1 |
| Napojení na backend AIRY | 2 (vlastní duplicitní backend) | **5** (čistý renderer s API) | 1 | 2 | 1 |
| VRAM | 2 | **5** | 3 | 1 | 4 |
| Licence | 4 | **5** | 0 | 3 (kód ano, gesta ne) | 3 |

Žádný projekt nemá kvalitní synchronizaci rtů, protože všechny řídí ústa hlasitostí nebo odhadem z textu. To je hlavní mezera, kterou musíme vyřešit sami (kapitola 6.4), a to hotovou knihovnou, ne vlastním vývojem.

---

## 2. Doporučený základ

**Žádný z projektů nepřevezmeme celý.** Každý má jinou architekturu i backend. Spojení dvou z nich by vytvořilo právě ten „slepenec“, který nechceme.

Doporučuji tuto jednu architekturu:

1. **Nová desktopová aplikace na webových technologiích** (Electron + React + three.js + `@pixiv/three-vrm`). Je to standard, který používají čtyři z pěti zkoumaných projektů.
2. **Kostru postavy a okna převezmeme z ARPAHLS/avatar** (MIT):
   - načítání a uvolňování VRM;
   - přehrávač VRMA s crossfade a sekvencemi;
   - jedna validovaná vrstva příkazů;
   - průhledné overlay okno s přichytáváním a předvolbami velikosti.
3. **Živost postavy převezmeme z Hannah** (MIT):
   - look-at s limity, sakády, mrkání;
   - procedurální dýchání a pohupování;
   - mapování emocí a vizémů na VRM výrazy;
   - návrat z gesta do idle.

   Model text→pohyb a SMPL-X nepřebíráme (licence NC, VRAM).
4. **Z xiaokeai** (Apache-2.0, se zachováním NOTICE):
   - klikání skrz průhledné části okna;
   - adaptér mapy kostí a tvarových klíčů pro ne-VRM modely jako záložní cesta pro Esper Zero;
   - vyhlazování a skládání výrazů;
   - jako rezervu potlačení ozvěny WebRTC AEC3.
5. **Backend zůstane současné jádro AIRY** (Java 21, 119 testů) jako služba bez okna (`aira-core`). JavaFX frontend, kruhové menu ani renderer jMonkeyEngine s kopírováním snímků přes CPU (`EsperZero3DRenderer.java`, 2189 řádků) se nepřenášejí.
6. **Synchronizaci rtů ze skutečného zvuku zajistí knihovna wLipSync** (MIT; port uLipSync od hecomi do WebAudio). Rozpoznává samohlásky A, I, U, E, O z MFCC příznaků zvuku, a to přímo z bufferu, který hraje do reproduktorů. České samohlásky a, e, i, o, u odpovídají přesně pěti VRM vizémům `aa ee ih oh ou`. Záloha je hlasitost (RMS).

Proč ne celý fork:
- **xiaokeai:** přinesl by druhý backend s vlastním ASR, TTS a pamětí (duplicitní modely ve VRAM), konfliktní Python piny a množství nepotřebných funkcí (tarot, hudba, MMD kamery).
- **ARPAHLS/avatar:** je to jen renderer. Převezmeme jeho moduly, ne celé UI (VRoid Hub a GIF pozadí nepotřebujeme).
- **Hannah:** Linux-first, nebezpečný terminál, rozpočet 14 GB VRAM.

Proč zachovat Java jádro, a ne ho přepsat do TypeScriptu:
- Logiku orchestrace, paměti, nástrojů, schvalování, hlasu a proaktivity už pokrývá 119 testů a živé integrační testy.
- Přepis by znamenal tytéž funkce napsat a otestovat znovu bez přínosu pro uživatele.
- Cena: navíc jeden proces JVM (~0,3–0,5 GB RAM, 0 VRAM).
- Spojení s UI je jeden lokální protokol (kapitola 4.3), ne dvě nezávislé aplikace.
- Pokud se později ukáže, že JVM překáží, lze jádro přepsat za stejným protokolem bez zásahu do UI.

---

## 3. Finální technologický stack

Každá závislost je uvedena s důvodem. Přesné verze se zapíší a zamknou (`package-lock.json`, Maven) v etapě E0.

### 3.1 Desktop a UI

| Závislost | Licence | Proč |
|---|---|---|
| Electron (aktuální stabilní, nyní 45.x) | MIT | Průhledná okna bez rámu, klikání skrz (`setIgnoreMouseEvents` s `forward`), vždy navrchu, tray, globální zkratky, správa procesů. Ověřeno ve třech zkoumaných projektech na Windows. Tauri (WebView2) umí okno jen celé zprůhlednit pro myš a nemá volbu `forward`, takže stránka při klikání skrz nedostává pohyb myši. Přepínání podle pixelu pod kurzorem by se muselo psát v Rustu dotazováním polohy kurzoru. |
| React 19 + TypeScript + Vite | MIT | Nejrozšířenější kombinace. Kód z ARPAHLS i Hannah je v Reactu, takže převzetí je přímé. |
| three.js | MIT | 3D renderer. Žádný vlastní. |
| @react-three/fiber | MIT | Deklarativní scéna v Reactu. Převzaté moduly ho používají. |
| @pixiv/three-vrm, @pixiv/three-vrm-animation | MIT | VRM 0/1: výrazy, look-at, spring bones (vlasy, oblečení), VRMA animace a jejich přenos na libovolný humanoidní model. |
| wlipsync | MIT | Synchronizace rtů ze zvuku v AudioWorkletu. |
| zustand | MIT | Malý stavový kontejner (stav postavy, chat, nastavení). Používá ho Hannah i Vtubecord. |
| lucide-react | ISC | Ikony v jednotném stylu (ARPAHLS i Vtubecord). |

Styl: vlastní design tokeny v CSS (barvy, poloměry, stíny, typografie), světlý a tmavý režim. Bez UI knihovny, aby vzhled zůstal jednotný a závislostí bylo málo.

### 3.2 Jádro `aira-core` (přenesené)

| Závislost | Licence | Proč |
|---|---|---|
| Java 21, Maven | GPL+CE / Apache-2.0 | Beze změny. |
| Jackson 2.22, sqlite-jdbc 3.50, slf4j-jdk14 | Apache-2.0 / Apache-2.0 / MIT | Beze změny. |
| **Nově: Java-WebSocket** (`org.java-websocket`) | MIT | JDK nemá WebSocket server. Knihovna je malá a bez dalších závislostí, na rozdíl od Jetty nebo Javalinu. Slouží pro obousměrný proud (text, audio, události). |
| JUnit 5 | EPL-2.0 | Testy beze změny. |

### 3.3 Modelové služby (beze změny, jedna instance každé)

| Služba | Port | Zařízení |
|---|---|---|
| Ollama, `qwen3.5:9b`, kontext 8192 | 11434 | GPU |
| STT bridge, faster-whisper small | 8765 | CPU |
| Pocket TTS (čeština, výchozí) | 8766 | CPU |
| XTTS-v2 (volitelně místo Qwenu) | 8767 | GPU |
| Qwen3-TTS (angličtina) | 8080 | GPU |

### 3.4 Testy a nástroje

| Nástroj | Licence | Proč |
|---|---|---|
| Vitest | MIT | Jednotkové testy UI a animační logiky (výběr gesta, stavový automat, mapování výrazů). |
| Playwright (podpora Electronu) | Apache-2.0 | Vizuální testy: snímky obrazovky známých póz a stavů a nahrávky pro kontrolu uživatelem. |
| electron-builder | MIT | Instalátor až v etapě E9. |
| Blender + VRM Add-on for Blender | GPL / MIT | Převod Esper Zero do VRM a export VRMA. Jen nástroj, není součástí aplikace. |

---

## 4. Architektura frontend/backend

### 4.1 Procesy

```
┌──────────────────────── Electron (aira-next.exe) ────────────────────────┐
│ main proces: správa oken, tray, globální zkratky (PTT), spouští aira-core │
│                                                                          │
│  ┌──────── okno POSTAVA (overlay) ────────┐  ┌──── okno APLIKACE ─────┐  │
│  │ průhledné, bez rámu, volitelně navrchu │  │ navigace, chat,        │  │
│  │ three.js + three-vrm, animace,         │  │ historie, paměť,       │  │
│  │ přehrávání řeči + wLipSync,            │  │ nastavení, schvalování │  │
│  │ mikrofon (getUserMedia + AEC)          │  │                        │  │
│  └────────────────┬───────────────────────┘  └───────────┬────────────┘  │
└───────────────────┼──────────────────────────────────────┼──────────────┘
                    │ WebSocket 127.0.0.1 + token (JSON + binární audio)
┌───────────────────┴──────────────────────────────────────┴──────────────┐
│ aira-core (Java 21, bez okna)                                            │
│ Gateway ─ Orchestrator ─ PersonaPrompt ─ ReplyStreamParser ─ Segmenter   │
│ Memory (SQLite+FTS5) ─ ToolBroker+PathGuard+Approvals+Audit              │
│ Voice: VAD, UtteranceDetector, barge-in, TTS směrování, STT klient       │
│ Proactivity ─ Plugins ─ Health ─ Config                                  │
└───┬─────────────┬───────────────┬────────────────┬──────────────────────┘
    │ HTTP        │ HTTP          │ HTTP           │ HTTP
 Ollama        STT bridge     Pocket / XTTS     Qwen TTS
 (GPU)         (CPU)          (CPU / GPU)       (GPU)
```

Pravidla:
- **Logiku má jen jádro.** UI zobrazuje a posílá povely. Postava reaguje na události z jádra (stav, emoce, akce), nikdy sama nevolá model.
- **Zvuk je v okně postavy.** Řeč se přehrává přes WebAudio a analyzuje pro rty ze stejného bufferu, takže synchronizace je dána konstrukcí. Mikrofon je tamtéž: `getUserMedia` s `echoCancellation` potlačí vlastní řeč postavy pro barge-in. Rámce PCM 16 kHz jdou do jádra, kde zůstává VAD i STT. Pokud vestavěné potlačení ozvěny nebude stačit, použije se WebRTC AEC3 jako v xiaokeai (prototyp P5).
- **Jedna vrstva příkazů** podle ARPAHLS: menu, klávesy, hlasové značky z modelu i budoucí API volají stejné validované příkazy.
- Všechny porty jsou jen na `127.0.0.1`. Token pro WebSocket vygeneruje Electron při startu a předá ho jádru v proměnné prostředí. Nezapisuje se na disk.

### 4.2 Okna a ovládání

**Okno Postava (overlay)**
- Průhledné, bez rámu, s volitelným režimem „vždy navrchu“.
- Kliknutí mimo postavu propadne na plochu: kontroluje se alfa pod kurzorem jako v xiaokeai.
- Tažení postavou přesune okno. Ctrl + kolečko nebo táhlo v rohu mění velikost postavy. Přichytávání k okrajům a 3×3 pozicím podle ARPAHLS.
- Při najetí myší se zobrazí malý **panel rychlých akcí**: mikrofon, chat, Nerušit, Stop, Více. Panel nahrazuje kruhové menu.
- Kliknutí na postavu je interakce (postava zareaguje), dvojklik otevře chat.

**Okno Aplikace** (normální okno, levý navigační panel)
- **Domů:** velký náhled postavy, chat se streamováním, stav (poslouchá, přemýšlí, mluví) a tlačítko Stop.
- **Konverzace:** historie, fulltextové hledání (FTS5), pokračování ve starší konverzaci, export.
- **Paměť:** uložené vzpomínky, návrhy ke schválení, mazání.
- **Postava:** výběr modelu, velikost a pozice, test animací a výrazů, kalibrace synchronizace rtů, chování (aktivita, procházky).
- **Hlas:** TTS engine (Pocket, XTTS, Qwen, Windows záloha), hlas, STT, mikrofon, push-to-talk, barge-in.
- **Nástroje a oprávnění:** povolené složky a aplikace, žádosti o schválení, auditní log.
- **Proaktivita:** zapnutí, intervaly, tichý čas, denní limit.
- **Nastavení systému:** stav služeb, spuštění služeb, VRAM a výkon, logy, autostart.
- **O aplikaci:** verze a licence třetích stran.

**Tray:** zobrazit nebo skrýt postavu, otevřít aplikaci, Nerušit, „Zastavit řeč a generování“, Ukončit.

**Push-to-talk:**
- Držení F2 funguje v kterémkoli okně AIRY.
- Globální PTT mimo AIRU vyžaduje zachytit puštění klávesy. Electron `globalShortcut` hlásí jen stisk, takže v E5 se rozhodne mezi přepínacím režimem (stisk = začni, stisk = konec) a knihovnou pro globální klávesy, jejíž přidání se zvlášť zdůvodní.

### 4.3 Protokol UI ↔ jádro (verze 1)

Jedno WebSocket spojení na okno, zprávy JSON `{v:1, type, id?, ...}` a binární rámce pro audio s krátkou hlavičkou.

| Směr | Typ | Obsah |
|---|---|---|
| UI → jádro | `chat.send` | text, id konverzace |
| UI → jádro | `turn.stop` | zastaví generování i řeč (Stop, barge-in, tray) |
| UI → jádro | `mic.start` / `mic.stop` / binární `mic.pcm` | PTT nebo trvalé naslouchání, PCM s16le 16 kHz |
| UI → jádro | `approval.answer` | token, ano/ne |
| UI → jádro | `settings.get/set`, `memory.*`, `history.*`, `services.start`, `health.get` | správa |
| UI → jádro | `user.activity` | kliknutí na postavu, psaní (proaktivita) |
| jádro → UI | `turn.state` | `idle`, `listening`, `user_speaking`, `transcribing`, `thinking`, `speaking`, `error` |
| jádro → UI | `chat.delta` / `chat.done` | text bez značek |
| jádro → UI | `avatar.cue` | `{emotion, intensity, action}` ze značek `[[emotion:x]]`, `[[action:y]]` |
| jádro → UI | `speech.begin` / binární `speech.pcm` / `speech.end` | věta (id, jazyk), PCM s formátem z hlaviček TTS |
| jádro → UI | `speech.flush` | okamžité ztišení (barge-in, Stop) |
| jádro → UI | `approval.request` | nástroj, riziko, náhled akce, token, platnost |
| jádro → UI | `transcript` | přepis řeči uživatele |
| jádro → UI | `health` | stav služeb |

Smlouvu protokolu pokryjí testy na obou stranách (JSON schémata ve sdílené složce `protocol/`).

Upřesnění z prototypu P5 (2026-11-18, `docs/P5_REPORT.md`):
- **`speech.begin`** nese `seq`, `text`, `engine`, `lang`, `rate`, `channels` a **`cues`**. `cues` jsou značky
  věty s polohou: `{kind: emotion|action, value, at 0..1}`.
- **`speech.end`** nese `seq` a `bytes`.
- **Binární rámce:** `[1][uint32 generace][PCM s16le]` = řeč v pořadí přehrávání, `[2][PCM 16 kHz, 20 ms]` =
  mikrofon.
- **Nová zpráva UI → jádro `speech.played {gen, bytes}`.** Okno potvrzuje přehrané bajty a jádro drží výstup
  nejvýš 0,5 s napřed. Zvukové hodiny tak řídí okno a „AIRA mluví“ v jádře odpovídá slyšenému zvuku.
- **`speech.flush`** nese novou generaci, takže okno zahodí rámce, které dorazí po přerušení.
- **Výstup jádra je `PcmLine`** stávající `AudioOutputService` (okno místo zvukové karty). Pozice značek sleduje
  obal poskytovatele a výstupu řeči. Orchestrátor zůstává beze změny.
- **Práh VAD při řeči AIRY:** 1,5 místo 3, protože ozvěnu odstraní okno (`echoCancellation`). Ověřuje se živým
  testem s reproduktory; záloha je WebRTC AEC3.

---

## 5. Plán migrace stávajících funkcí

### 5.1 Soupis současné AIRY (shrnutí; plný soupis bude `docs/INVENTORY.md` v E0)

**Povely a ovládání**
- Kruhové menu: `chat`, `mic`, `voice`, `characters`, `memory`, `hide`, `settings`, `pause`, `dnd`, `movement`, `quit`.
- Tray: „Zastavit řeč a generování“.
- Klávesy: F2 podržet = push-to-talk.
- Barge-in: mluvení do řeči postavy ji přeruší.
- Tlačítko Stop v chatu.
- Kliknutí na postavu je interakce.
- Mluvené klíčové povely v kódu nejsou. Hlasem se jen vede konverzace.

**Značky v odpovědi modelu**
- Emoce: `neutral, happy, sad, confused, surprised`.
- Akce: `wave, nod, thanks, greeting, think, look, stretch`.
- Parser skryje dobře utvořenou značku i s neznámou hodnotou a účinek mají jen hodnoty z whitelistu.

**Animace Esper Zero**
- 25 klipů:
  - pozdravy, idle;
  - protažení (paže, krk);
  - tance (`Dance`, `Breakdance`, `Snake`);
  - vstup, držení a výstup pro `Hang`, `Lie` a `Sit`;
  - `Interact`, `Look`, `Nod`, `Think`;
  - chůze (start, smyčka, stop), `Wave`.
- Režimy chování: „Velmi aktivní“, „Občas aktivní“, „Reaktivní“, „Pouze na pokyn“ s intervaly procházek.

**Nástroje** (`ToolBroker`: povolení → známý nástroj → úroveň rizika → validace argumentů a PathGuard → schválení → audit)

| Nástroj | Riziko |
|---|---|
| `get_system_status`, `list_allowed_directory`, `search_files`, `read_text_file` (max. 64 kB), `suggest_memory` | LOW (bez dotazu) |
| `create_text_file`, `open_application` (jen z povoleného seznamu), `open_url` (http/https) | MEDIUM (jednorázový, časově omezený schvalovací token) |

**Data**
- SQLite (migrace V1–V3):
  - `conversations`, `messages`, `memory_entries`, `memory_tags`, `memory_sources`, `settings`, `tool_audit`, `memory_suggestions`;
  - FTS5 `memory_fts`, `messages_fts` s tokenizerem `unicode61 remove_diacritics 2` a triggery.
- Konfigurace `~/.aira/aira.properties`, ~50 klíčů ve skupinách `ai.*`, `tts.*`, `stt.*`, `voice.*`, `memory.*`, `persona.*`, `proactive.*`, `tools.*`, `plugins.*`, `character.*`.
- Profily postav (`CharacterRepository`: jméno, povaha, popis).

**Prompty a služby**
- Prompty: `prompts/identity.txt` a `prompts/app-instructions.txt`. `PersonaPromptBuilder` k nim přidává stručnost, formálnost, humor, jazyk, povahu a popis postavy, nástroje, proaktivitu, čas a schválené vzpomínky. Proměnlivý kontext je na konci kvůli cache prefixu.
- Proaktivita: ve výchozím stavu vypnutá; respektuje Nerušit, tichý čas, minimální interval a denní limit a čeká na 5 minut nečinnosti uživatele.
- Pluginy: `PluginApi`, `PluginRegistry`, `ClockPlugin`.
- Služby a spouštění: `tools/Start-AIRA-Backends.ps1`, bridge `tools/stt`, `tools/tts` a jejich testy.

### 5.2 Kam co přejde

| Funkce | Dnes | V AIRA Next | Testy |
|---|---|---|---|
| Config, eventy, cancellation, health, logování s redakcí | `cz.aira.core` | `core/` beze změny | `CoreTest` |
| Ollama provider, orchestrátor, parser, segmentace | `cz.aira.ai` | `core/` beze změny | `OllamaProviderContractTest`, `StreamParsingTest`, `OrchestratorTest` |
| Osobnost a prompty | `PersonaPromptBuilder`, `prompts/*.txt` | `core/` beze změny; texty se nemění | `CharacterAndPersonalityTest` |
| Paměť a historie | `cz.aira.memory` | `core/` beze změny; UI pro historii je nové | `MemoryEngineTest` |
| Nástroje a schvalování | `cz.aira.agent` | `core/` beze změny; `ApprovalDialog` (JavaFX) → `approval.request` + modální dialog v UI | `AgentSecurityTest` + nový test protokolu |
| TTS a STT | `cz.aira.voice.tts`, `.stt` | `core/` beze změny | `VoicePipelineTest`, `LiveBackendsIT` |
| Mikrofon a přehrávání | `AudioInputService`, `AudioOutputService` (javax.sound) | Zdroj PCM v jádře se vymění za proud z UI (`mic.pcm`) a výstup za `speech.pcm` do UI. Rozhraní pro VAD a barge-in zůstávají. | nové testy proudu, `VoicePipelineTest` |
| Barge-in a PTT | `VoiceSessionController`, F2 v `ChatWindow` | logika v jádře; klávesa v Electronu | stávající + vizuální test |
| Proaktivita | `ProactivityScheduler` | `core/` beze změny | stávající |
| Stavový automat postavy | `CharacterStateMachine`, `CharacterController` | Stavy počítá jádro (`turn.state`), animace řídí UI | stávající + Vitest |
| Profily postav | `CharacterRepository` | Do SQLite nebo JSON v jádře, migrace ze stávajícího souboru | nový test migrace |
| Pluginy | `cz.aira.plugin` | `core/` beze změny | stávající |
| Spouštění služeb | `Start-AIRA-Backends.ps1`, `AiraServices.startBackends` | `tools/` a `services/` beze změny; volá je jádro | stávající Python testy |
| **Nepřenáší se** | `cz.aira.desktop.*` (JavaFX, `RadialMenu`, `EsperZero3DRenderer`, `AvatarView`, `BehaviorController`, Live2D JNI) | nahrazeno novým UI a animačním systémem | — |

Data uživatele se nikdy nepřesouvají ani nepřepisují:
- AIRA Next při prvním startu nabídne **import kopie** `~/.aira` (databáze a nastavení) do vlastní složky `~/.aira-next`;
- původní data zůstanou nedotčená a obě verze mohou běžet vedle sebe (ne současně kvůli VRAM).

---

## 6. Plán avataru a animačního systému

### 6.1 Současný model Esper Zero: zjištění

Zjištěno z `assets/esper-zero/scene_rigged_animated.glb`:
- glTF 2.0, 85 235 trojúhelníků, 10 meshů, 1 skin s 646 klouby, 8 textur, **262 MB**;
- kostra 3ds Max Biped (`Bip001-*`) s obličejovými kostmi:
  - rty (`Bon_uplip*`, `Bon_Lolip*`, `Bon_colip*`) a `mouth`;
  - víčka (`BON_eyelid*`) a oční bulvy (`Bon_eyeball_L/R`);
  - obočí (`Bon_eyebrow*`);
- **178 tvarových klíčů (morph targets) bez jmen**: export ze Sketchfabu jména ztratil, proto stará aplikace ústa nehýbala;
- 25 předpečených klipů `AIRA_*`.

Výsledek: **není to VRM, ale dá se na VRM převést.** Humanoidní kosti Biped se mapují na VRM humanoid jedna ku jedné. Look-at lze typem „bone“ přes oční bulvy.

Postup (prototyp P1):
1. V Blenderu s VRM Add-on namapovat kosti, nastavit look-at přes kosti očí a spring bones pro vlasy a oblečení.
2. Projít 178 tvarových klíčů, pojmenovat je a vybrat ty pro `aa ih ou ee oh`, `blink`, `happy angry sad relaxed surprised`.
3. Exportovat VRM 1.0 s texturami zmenšenými na 2K (cíl ≤ 40 MB souboru a ≤ 300 MB VRAM, změřit).
4. Stávajících 25 klipů exportovat jako VRMA.

Zálohy:
- **Záloha A:** když tvarové klíče nebudou použitelné, obličej půjde řídit kostmi (rty, víčka, obočí) přes adaptér podle xiaokeai `mesh.ts`.
- **Záloha B:** vlastní model z VRoid Studia, který má výrazy i vizémy hotové.

Licence modelu (kapitola 8):
- Esper Zero je postava ze hry *Neverness to Everness*. Uploader na Sketchfabu uvádí CC-BY 4.0, ale práva ke hře mu nepatří.
- **Doporučení:** jen osobní použití, model nikdy necommitovat ani nedistribuovat.
- Pro veřejné vydání použít vlastní model.

### 6.1a Výsledek P1 (2026-11-17, podrobně `docs/P1_REPORT.md`)

- Převod do VRM 1.0 funguje skriptem bez Blenderu (`prototypes/p1-vrm/tools/convert_to_vrm.py`): T-póza,
  metry, humanoid (54 kostí včetně prstů a očí), look-at přes kosti očí, 43 řetězců spring bones.
- **Tvarové klíče v modelu nejsou použitelné ani v původním FBX** (178 kanálů jen jako prázdné zástupné
  položky; jména zůstala: `jawOpen_a/yi/wu/ei/o`, `biyan`, `kaixin`…). Obličej je ale plně nariggovaný
  kostmi, proto se výrazy **zapékají z póz obličejových kostí** do pojmenovaných blendshapes
  (`tools/face_poses.py`): `aa ih ou ee oh`, `blink(Left/Right)`, `happy relaxed sad angry surprised`,
  vlastní `thinking confused`.
- Klipy `Ext_*` staré aplikace jsou ve zdroji rozbité; místo nich se původní FBX z Mixamo retargetují za běhu.

### 6.2 Vrstvy animace (jedna smyčka, `useFrame`)

| Vrstva | Co dělá | Zdroj |
|---|---|---|
| 1. Základní póza | Smyčka podle stavu: idle (několik variant s náhodným střídáním), poslouchání, přemýšlení, mluvení | VRMA klipy, `AnimationMixer`, crossfade (ARPAHLS) |
| 2. Gesta | Jednorázové klipy (mávnutí, kývnutí, myšlení, díky…), jen horní polovina těla přes masku kostí, aditivně na vrstvu 1; po skončení návrat s časovou konstantou | VRMA + `AnimationUtils.makeClipAdditive`, filtrování stop podle kostí; návrat podle Hannah |
| 3. Procedurální život | Dýchání (hrudník), pohupování (pánev), mikropohyby hlavy; při řeči kývání hlavy podle obálky hlasitosti; při poslechu mírný náklon k uživateli | Hannah `idleOffset`, nové napojení na obálku řeči |
| 4. Oči | Look-at (kamera, kurzor, nebo směr řeči) s limity; sakády; mrkání (2–6 s, při změně pohledu častěji) | three-vrm `lookAt` + Hannah |
| 5. Obličej | Emoce s plynulým přechodem a doznívání; vizémy z wLipSync; priority: vizémy přebíjí ústa emoce (`overrideMouth`), mrkání se tlumí při úsměvu | three-vrm `expressionManager`, vyhlazování podle xiaokeai `ExpressionController` |
| 6. Fyzika | Vlasy, sukně, doplňky | three-vrm spring bones |

### 6.3 Stavový automat a reakce

Stavy přicházejí z jádra (`turn.state`):

| Stav | Chování postavy |
|---|---|
| `idle` | Idle varianty; občas se rozhlédne, protáhne nebo projde (podle nastavení aktivity). Při Nerušit klidnější idle, bez procházek. |
| `listening` / `user_speaking` | Pohled na uživatele, mírný náklon, občas kývne (vrstva 3 podle hlasitosti mikrofonu). Reakce do 100 ms od začátku řeči. |
| `transcribing` / `thinking` | Póza přemýšlení, pohled stranou nahoru, pomalejší mrkání. |
| `speaking` | Řečová idle smyčka, gesta podle `avatar.cue` a kývání hlavy podle obálky řeči. Rty z wLipSync. |
| `error` | Krátký „zmatený“ výraz, pak zpět do idle. |
| tažení okna | Klip „hang“ (vstup, držení, výstup), jak ho má Esper Zero. |

Gesta podle obsahu odpovědi:
- Primárně ze značek `[[action:...]]`, které už parser umí. Slovník se rozšíří a každé akci odpovídá **víc variant**, aby se gesta neopakovala.
- Bez značky se gesto vybere z typu věty (otázka → mírný náklon hlavy, výčet → gesto ruky) s omezením četnosti (cooldown).
- Žádný model text→pohyb se nespouští, kvůli VRAM (kapitola 7).

Rozšiřitelnost:
- Katalog animací v JSON: `id, soubor, vrstva, maska, smyčka/jednou, tagy (emoce, akce, stav), váha, cooldown`.
- Složka pro vlastní VRMA se načte bez úprav kódu.
- Validátor katalogu běží v testech.

### 6.4 Synchronizace rtů

1. Jádro posílá PCM věty (`speech.pcm`). UI ho hraje přes `AudioWorklet` a tentýž buffer posílá do wLipSync. Výstupem jsou váhy A, I, U, E, O, které jdou na `aa ih ou ee oh`.
2. Kalibrační profil wLipSync vznikne z nahrávek hlasu AIRY (Pocket TTS). Pro každou českou samohlásku se vygeneruje několik vzorků. Profil pro angličtinu (Qwen) se nahraje zvlášť.
3. Záloha: RMS hlasitost → `aa` (když profil chybí).
4. Kompenzace zpoždění výstupu `AudioContext.outputLatency`.
5. **Měřítko úspěchu (P3):** posun rtů proti zvuku ≤ 60 ms na nahrávce obrazovky, uzavřená ústa při pauzách a odlišitelné tvary pro a, e, i, o, u při pomalém přehrání. Posoudí uživatel. **Splněno a schváleno 2026-11-18** (`docs/P3_REPORT.md`).

### 6.4a Modulární TTS a profily lip-sync (rozhodnutí 11.5)

- **Engine = adaptér** v jádře (`cz.aira.voice.tts`) se stejným rozhraním: `id`, `jazyky`, `syntéza(věta) →
  PCM + formát`, stav (`ready / preparing / unavailable`), spouštění na vyžádání. Směrování podle jazyka
  věty a nastavení (výchozí `cs → pocket`, `en → qwen`). Nový engine = nový adaptér + záznam v konfiguraci.
- Každá věta `speech.begin` nese `engine` a `jazyk`, takže UI ví, čí hlas hraje.
- **Profil lip-sync na dvojici engine + jazyk:** `lipsync/<engine>-<jazyk>.json` (dnes `pocket-cs.json`).
  Chybí-li profil, UI použije RMS a v diagnostice ukáže „chybí kalibrace“. Kalibrace je skript, ne ruční
  práce: vygeneruje jednovokálové věty daným enginem, spočítá MFCC týmž WASM a vybere parametry podle
  přesnosti na oddělených slovech (postup z P3, ~2 min na dvojici).
- Porovnání enginů (etapa V1) používá tutéž sadu vět a stejné měření pro všechny enginy.

### 6.5 Zdroje animací a jejich licence

| Zdroj | Licence | Použití |
|---|---|---|
| 25 klipů Esper Zero (`AIRA_*`) | jako model (osobní použití) | převést do VRMA, necommitovat |
| VRoid Project, 7 volných VRMA (BOOTH) | pixiv: osobní i komerční použití s uvedením autora; zakázána redistribuce v extrahovatelné podobě | uživatel stáhne sám; v repozitáři jen odkaz a kredit |
| Mixamo | Adobe: použití v projektech ano, redistribuce samotných souborů ne | jen lokální převod skriptem uživatele, necommitovat |
| Vlastní nahrávky (mocap z webkamery, ruční animace v Blenderu) | vlastní | preferovaný dlouhodobý zdroj |

### 6.6 Výměna za vlastní model z VRoid Studia (legálně distribuovatelný)

- Aplikace pracuje jen s VRM 1.0 a s názvy výrazů ze specifikace (`aa ih ou ee oh blink happy angry sad
  relaxed surprised`) + volitelnými vlastními (`thinking`, `confused`). Kód prohlížeče P1 není vázaný na Esper Zero
  (model se volí parametrem `?model=`). V E4 přibude `models/<id>/model.json` (název, zdroj, licence, výchozí
  měřítko a záběr, idle klip), aby se specifika modelu držela jen u modelu.
- VRoid Studio exportuje VRM 1.0 přímo s T-pózou, výrazy a vizémy, spring bones a meta licencí – převodník
  se pro něj nepoužívá. Postup: export VRM 1.0 → složka `AIRA-Next-data/models/<id>/` → výběr v Nastavení → Postava.
- Animace: herní klipy Esper Zero jsou vázané na model (osobní použití). Pro distribuci se použijí jen
  animace s vhodnou licencí: vlastní (mocap/Blender) nebo VRMA s licencí dovolující redistribuci; Mixamo
  a pixiv VRMA se do instalátoru nedávají.
- Kontrola: `test_converted_vrm.py` ověří kterýkoli VRM (T-póza, orientace, humanoid, výrazy), takže stejný
  test projde i model z VRoidu.

---

## 7. Výkon a rozpočet VRAM (RTX 4070 12 GB, 32 GB RAM)

### 7.1 VRAM

| Část | VRAM | Poznámka |
|---|---|---|
| Ostatní aplikace na ploše | 2,7 GB (4,5 GB při hře) | změřeno 2026-11-17 |
| Ollama `qwen3.5:9b`, kontext 8192 | 5,6 GB | změřeno |
| Qwen TTS (angličtina) | 2,2 GB | změřeno; **nově se spouští, až je potřeba** (kapitola 7.3) |
| XTTS-v2 (volitelně, místo Qwenu) | 2,2 GB | změřeno |
| Okno postavy (Electron + three.js + VRM) | cíl ≤ 0,4 GB; **P1 změřeno 0,19 GB** (Esper Zero, 1024×768) | **P4 změřeno 0,20 GB** (Electron okno 469×756, 60 fps) |
| Okno aplikace | cíl ≤ 0,1 GB | odhad |
| aira-core (JVM), Pocket TTS, Whisper STT | 0 | CPU |
| **Čeština (Qwen neběží)** | **≈ 8,8 GB** | rezerva ~3,4 GB |
| **S angličtinou (Qwen běží)** | **≈ 11,0 GB** | rezerva ~1,2 GB; dnes změřeno 11,35 GB se starou aplikací |

### 7.2 RAM (odhady, změří E7)

| Část | RAM |
|---|---|
| Ollama (host) | 1–2 GB |
| aira-core | 0,3–0,5 GB |
| Electron (main + 2 okna) | 0,4–0,7 GB |
| Pocket TTS | ~1–1,5 GB |
| Whisper small | ~1 GB |
| Qwen TTS server | ~1–2 GB |
| **Celkem** | **≈ 5–8 GB z 32 GB** |

### 7.3 Pravidla

- **Jedna instance každého modelu.** Žádný druhý LLM, žádný model pro gesta (Hannah), žádný model pro embeddingy (paměť hledá přes FTS5), žádná druhá kopie Whisperu.
- **Qwen TTS na vyžádání:** jádro ho spustí s první anglickou větou a po 10 minutách bez angličtiny ho ukončí. Za čekání na první anglickou větu (několik sekund) se ušetří 2,2 GB. Spouštění XTTS se řídí stejným pravidlem.
- **Renderer:**
  - 60 snímků/s jen během řeči a animace, jinak 30;
  - 0, když je postava skrytá nebo zakrytá celoobrazovkovou aplikací;
  - textury VRM nejvýše 2K;
  - stíny jen jednoduché (blob pod postavou).
- **Okno aplikace** se při skrytí přestane vykreslovat (`backgroundThrottling`).
- **Při hře** (měřeno 4,5 GB jiných aplikací) stačí, že Qwen neběží; navíc půjde zapnout „herní režim“ (postava 30 snímků/s a menší, angličtina přes Windows hlas).
- VRAM a snímky/s ukazuje stránka Nastavení systému. Měří se jako dnes (`nvidia-smi`).

---

## 8. Licenční analýza

### 8.1 Zkoumané projekty: co smíme převzít

| Projekt | Kód | Assety | Co z něj bereme | Povinnosti |
|---|---|---|---|---|
| ARPAHLS/avatar | MIT | VRM vzorky z VRoid; VRMA (pixiv, kredit povinný); GIFy z GIPHY (u jednoho chybí zdroj) | kód modulů (VRM loader, VRMA přehrávač, příkazy, overlay) | ponechat copyright a text MIT v `third_party/`; **assety nepřebíráme** |
| Hannah | MIT | SMPL-X (nekomerční výzkumná licence), váhy gest z HF (licenci nutno ověřit, odvozeny od SMPL-X dat) | kód look-at, sakád, idle, mapování výrazů | text MIT v `third_party/`; **model gest ani SMPL-X nepřebíráme** |
| xiaokeai-aihuman | Apache-2.0 | modely, pohyby a hudba třetích stran (převážně zákaz komerce a redistribuce) | kód klikání skrz okno, adaptér kostí a tvarových klíčů, vyhlazování výrazů; případně AEC | zachovat `LICENSE` a `NOTICE`, označit změněné soubory; jméno „xiaoke.ai“ nepoužívat; assety nepřebíráme |
| Vtubecord | **bez licence** | Live2D vzorky (Live2D Free Material License), Cubism Core (proprietární) | **nic** (jen myšlenky, např. presety výrazů podle stavu) | — |
| open-vrm-companion | MIT (archivováno) | ukázkové VRM, BVH z Mixamo (nelze redistribuovat) | nic podstatného | — |

### 8.2 Knihovny a modely AIRA Next

| Komponenta | Licence | Poznámka |
|---|---|---|
| Electron, React, three.js, three-vrm, R3F, zustand, wlipsync, Vite, Vitest, electron-builder | MIT | ke každé knihovně v instalátoru licence (electron-builder umí přiložit) |
| Playwright | Apache-2.0 | jen pro vývoj |
| lucide-react | ISC | |
| Java-WebSocket | MIT | |
| Pocket TTS + `vvolhejn/pocket-tts-czech` | balíček podle upstreamu; váhy CC-BY 4.0 (z ParCzech4Speech, ÚFAL UK) | uvedení autorů v aplikaci (O aplikaci) |
| XTTS-v2 | kód MPL-2.0, váhy **CPML (jen nekomerčně)** | přijato uživatelem 2026-11-17; volitelné |
| Qwen3-TTS, `qwen3.5:9b`, Whisper | podle upstreamu (instaluje uživatel) | v `THIRD_PARTY_NOTICES.md` |
| Esper Zero | **sporné** (postava z komerční hry, upload s tvrzením CC-BY) | jen osobně, mimo git |

### 8.3 Důsledek

Kód AIRA Next může mít libovolnou licenci kompatibilní s MIT a Apache-2.0. Distribuce celku (s XTTS a Esper Zero) ale musí zůstat **osobní a nekomerční**. Licenci kódu nové aplikace zvolí uživatel (kapitola 11).

---

## 9. Struktura nového repozitáře

```
D:\AI\AIRA-Next\                 samostatný git repozitář
├── AIRA_NEXT_ARCHITECTURE.md     tento dokument
├── README.md
├── docs/
│   ├── INVENTORY.md              plný soupis povelů, nástrojů, API, dat (E0)
│   ├── PROTOCOL.md               protokol UI ↔ jádro
│   ├── ANIMATION.md              katalog animací, vrstvy, postup přidání klipu
│   ├── VOICE_PIPELINE.md         převzato a aktualizováno
│   ├── TEST_REPORT.md, TASKS.md, IMPLEMENTATION_STATUS.md
│   └── THIRD_PARTY_NOTICES.md
├── protocol/                     JSON schémata zpráv (sdílí UI i jádro, testy smlouvy)
├── desktop/                      Electron main + preload (okna, tray, zkratky, správa procesů)
├── ui/                           React + three.js (Vite)
│   └── src/
│       ├── app/                  okno Aplikace: navigace a stránky
│       ├── overlay/              okno Postava: panel rychlých akcí, klikání skrz
│       ├── avatar/               loader, vrstvy animace, výrazy, look-at, lip-sync, katalog
│       ├── audio/                přehrávání řeči, mikrofon, AudioWorklety
│       ├── core-client/          WebSocket klient protokolu
│       └── design/               tokeny, komponenty
├── core/                         Java 21 (Maven): přenesené balíčky cz.aira.* bez desktop + nový gateway
├── services/
│   ├── stt/                      aira_stt_server.py + testy (přeneseno)
│   └── tts/                      aira_tts_server.py + testy (přeneseno)
├── tools/                        Start-AIRA-Backends.ps1, dev-env, skripty převodu modelu
├── assets/                       jen manifest a malé vlastní soubory; modely a klipy mimo git (.gitignore)
├── prototypes/                   P1–P5, každý samostatně spustitelný, s README a výsledkem
└── third_party/                  licence převzatého kódu (ARPAHLS MIT, Hannah MIT, xiaokeai Apache-2.0 + NOTICE)
```

Převzatý kód má v hlavičce souboru původ (repozitář, commit, licence). Moduly se kopírují, nesubmodulují, protože se budou upravovat.

---

## 10. Postup vývoje po etapách

Každá etapa končí, až projdou testy a výsledek je zapsaný v `docs/TEST_REPORT.md`. Animace se nikdy neprohlásí za funkční bez vizuálního testu (snímky a krátká nahrávka, kterou schválí uživatel).

| Etapa | Obsah | Hotovo, když |
|---|---|---|
| **E0 Základ** | Repozitář, `.gitignore` pro modely, `docs/INVENTORY.md` (úplný soupis ze současné AIRY), licence třetích stran, zamčené verze | Soupis zkontrolovaný proti kódu; nic chybí |
| **E1 Prototypy** (každý zvlášť v `prototypes/`) | **P1** Esper Zero → VRM 1.0 (kosti, look-at, spring bones, tvarové klíče, 2K textury, VRMA z 25 klipů) | Model v three-vrm stojí, mrká, dívá se, vlasy se hýbou; snímky schválené; změřená VRAM |
| | **P2** Vrstvy animace: idle varianty + gesto horní poloviny + dýchání + sakády, přechody bez skoků | Nahrávka 2 min schválená uživatelem |
| | **P3** wLipSync s českým profilem na řeči Pocket TTS, porovnání s RMS | Posun ≤ 60 ms, samohlásky rozlišitelné, schváleno |
| | **P4** Overlay na Windows 10: průhlednost, klikání skrz mimo postavu, tažení, změna velikosti, více monitorů a DPI, VRAM a CPU | Funguje na obou monitorech; ≤ 0,4 GB VRAM; 30/60 snímků/s |
| | **P5** Jádro bez okna: gateway, streamovaný chat a Stop, mikrofon přes WebSocket, potlačení ozvěny a barge-in | Živý test: AIRA se nechá přerušit hlasem i během vlastní řeči |
| **E2 Jádro** | `core/` z AIRY bez `desktop`, gateway, protokol v1, migrace dat (import kopie) | 119 přenesených testů + testy protokolu zelené; `LiveBackendsIT` 5/5 |
| **E3 Aplikace** | Electron, okno Aplikace: navigace, chat, historie, paměť, nastavení, schvalování, tray | Vitest + Playwright snímky všech stránek; ruční průchod |
| **E4 Postava** | Okno Postava, animační systém z P1–P3, stavový automat, mapování značek na gesta, katalog | Vizuální testy každého stavu a gesta schválené; žádné skoky póz |
| **E5 Hlas** | PTT (F2, globální varianta), VAD, barge-in, lip-sync naživo, směrování TTS | Test skutečným mikrofonem uživatelem; latence změřené |
| **E6 Chování** | Proaktivita, Nerušit, pluginy, autostart, procházky a interakce s postavou | Testy pravidel proaktivity; ruční ověření |
| **E7 Výkon** | Qwen na vyžádání, limity snímků, herní režim, měření VRAM a RAM | Rozpočet z kapitoly 7 splněn měřením |
| **E8 Stabilizace** | Dlouhý běh (8 h), úniky paměti, chybové stavy služeb, dokumentace | Bez pádu a bez růstu VRAM/RAM; `FINAL_HANDOFF.md` |
| **E9 Instalátor** | electron-builder NSIS + přibalené JRE (jlink) + licence | Až po E8; instalace na čistý účet funguje |
| **V1 Kvalita hlasu** (samostatně, termín určí uživatel; nejdřív po E5) | Hodnocení hlasů: přirozenost, intonace, emoce, česká výslovnost, rytmus a pauzy. Porovnání dostupných lokálních českých neuronových TTS (licence, VRAM/CPU, latence, kvalita) na společné sadě vět; poslechový test naslepo; kalibrace lip-sync pro vybrané | Zpráva s nahrávkami a doporučením; výběr schválí uživatel |

Původní projekt `D:\AI\AIRA-Desktop-v0.8.3` se během všech etap jen čte.

---

## 11. Rozhodnutí uživatele (2026-11-17)

1. **Licence:** repozitář soukromý, vlastní kód *All rights reserved* (`LICENSE`); licence převzatých komponent
   zachované a uvedené (`docs/THIRD_PARTY_NOTICES.md`, `third_party/`).
2. **Avatar:** P1 s Esper Zero převedeným do VRM; model mimo zdrojový kód a mimo git (`D:\AI\AIRA-Next-data`).
   Výměna za vlastní distribuovatelný model z VRoid Studia – viz kapitola 6.6.
3. **Angličtina:** Qwen TTS se načítá až při první anglické větě; během načítání UI ukazuje
   „Připravuji anglický hlas…“ (stav `voice.preparing` v protokolu), věta se přehraje po načtení.
4. **Push-to-talk:** podržení F2 nahrává, uvolnění ukončí, **globálně i mimo okna AIRY**. Electron
   `globalShortcut` hlásí jen stisk, ne uvolnění, proto E5 přidá nízkoúrovňový háček klávesnice.
   Kandidát: `uiohook-napi` (MIT, nativní modul nad libuiohook). Zdůvodnění: jediný způsob, jak na Windows
   zachytit uvolnění klávesy mimo vlastní okno. Bezpečnost: háček reaguje jen na nastavenou klávesu, nic
   neukládá ani neloguje, jde vypnout; v UI je vidět, že je aktivní. Alternativa bez závislosti: malý
   pomocník přes `SetWindowsHookEx(WH_KEYBOARD_LL)` v jádře přes JNA – rozhodne se v E5 podle prototypu.
5. **Hlas (2026-11-18, při schválení P3):**
   - Výchozí zůstává **Pocket TTS pro češtinu** a **Qwen TTS pro angličtinu**.
   - TTS musí zůstat **modulární**: další engine se přidá bez zásahu do zbytku aplikace a engines půjdou
     porovnávat (kap. 6.4a).
   - **Každá dvojice engine + jazyk má vlastní kalibraci lip-sync** (vlastní profil wLipSync).
   - Kvalita samotného hlasu (přirozenost, intonace, emoce, česká výslovnost, rytmus a pauzy) se bude řešit
     **samostatně**: hodnocení kvality hlasů a porovnání dostupných lokálních českých neuronových TTS
     (etapa **V1** v kap. 10). Ladění lip-sync teď není priorita.
6. **Platforma (2026-11-18): výhradně Windows 10 x64.** Windows 11 se nepodporuje ani netestuje.
   Požadavky na kompatibilitu:
   - **Referenční systém** = PC uživatele: Windows 10 Home 22H2 (build 19045), x64, RTX 4070 12 GB,
     dva monitory (2560×1440 a 1920×1080). Testuje se jen tam, včetně instalátoru (E9).
   - **Použít jen API dostupná ve Windows 10:**
     - průhlednost okna přes DWM a `setIgnoreMouseEvents` (ověřeno v P4);
     - DPI „Per-Monitor v2“;
     - nízkoúrovňové háčky klávesnice a myši (F2, E5);
     - WASAPI a potlačení ozvěny v Chromiu;
     - Windows SAPI jako nouzový hlas.
   - **Nepoužívat funkce jen pro Windows 11:**
     - materiály Mica/Acrylic (`backgroundMaterial`);
     - Snap Layouts a zaoblené rohy přes DWM atributy Windows 11;
     - nová kontextová nabídka;
     - widgety;
     - Windows App SDK funkce vyžadující Windows 11.
   - Vzhled oken vlastní CSS a průhledností, ne systémovými materiály.
   - **Verze komponent** se volí podle podpory Windows 10 x64:
     - Electron 45 (Chromium);
     - JDK 21 a přibalené JRE;
     - Python bridge (Pocket, Qwen, XTTS, Whisper);
     - ovladač NVIDIA pro Windows 10.
     Když Chromium nebo Electron oznámí konec podpory Windows 10, zamkne se poslední podporovaná verze a
     bezpečnostní opravy se budou sledovat jen v ní.
   - **Instalátor (E9):** NSIS pro Windows 10 x64; žádný MSIX/Store, žádné závislosti na Windows 11.
   - **Testy** (prototypy i aplikace) běží jen na Windows 10. Testovací nástroje už jsou psané pro Windows
     PowerShell 5.1, který je součástí Windows 10, takže nic dalšího se instalovat nemusí.

## 12. Hlavní rizika

| Riziko | Dopad | Opatření |
|---|---|---|
| Tvarové klíče Esper Zero nepůjdou spolehlivě pojmenovat | Obličej bez vizémů | P1 jako první; záloha přes obličejové kosti, nebo VRoid model |
| Potlačení ozvěny v Chromiu nestačí pro barge-in | Postava přeruší sama sebe | P5; záloha WebRTC AEC3 (wasm) nebo dnešní energetický práh |
| Rezerva VRAM 1,2 GB, když běží Qwen | Výkyvy, přesun paměti mimo kartu | Qwen na vyžádání, limity snímků, herní režim |
| Klikání skrz průhledné pixely na Windows 10 s více monitory a DPI | Postava blokuje plochu | P4 před jakýmkoli UI (splněno, `docs/P4_REPORT.md`) |
| Chromium/Electron ukončí podporu Windows 10 | Nové verze Electronu nepůjdou spustit | sledovat oznámení; zamknout poslední verzi s podporou Windows 10 (kap. 11.6) |
| Windows 10 už nedostává bezpečnostní aktualizace od Microsoftu | Vyšší riziko systému | AIRA naslouchá jen na 127.0.0.1, nic nevystavuje do sítě; zbytek je na správě PC uživatele |
| Dva runtime (JVM + Electron) | Složitější instalace | Jeden protokol, jádro spouští Electron; instalátor přibalí JRE (E9) |
