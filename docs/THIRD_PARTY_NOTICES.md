# Third-party notices (AIRA Next)

Vlastní kód AIRA Life: jen pro osobní nekomerční použití (viz `LICENSE`). Komponenty níže mají vlastní licence, které
zůstávají v platnosti. Modely, textury a animace nejsou v gitu; leží v `D:\AI\AIRA-Next-data`.

## Knihovny použité v prototypu P1 (stažené `prototypes/p1-vrm/tools/fetch_vendor.ps1`, ověřený sha512)

| Komponenta | Verze | Licence | Použití |
|---|---|---|---|
| three.js | 0.185.1 | MIT | 3D renderer, GLTFLoader, FBXLoader, OrbitControls |
| fflate (součást three/examples) | dle three 0.185.1 | MIT | dekomprese FBX |
| @pixiv/three-vrm | 3.5.5 | MIT | VRM 1.0: humanoid, výrazy, look-at, spring bones |
| @pixiv/three-vrm-animation | 3.5.5 | MIT | VRMA soubory (P2: složka vlastních animací) |
| Electron (OpenJS Foundation) | 45.3.4 | MIT (Chromium a další: `vendor/electron/LICENSES.chromium.html`) | P4: okno postavy; binárka z GitHub releases, SHA-256 ověřené |
| Java-WebSocket (TooTallNate a přispěvatelé) | 1.6.0 | MIT | P5: WebSocket server jádra; JAR z Maven Central, SHA-1 ověřené |
| SLF4J API | 2.0.13 | MIT | P5: závislost Java-WebSocket |
| wlipsync (Noeri Huisman, port uLipSync od hecomi) | 1.3.1 | MIT | P3: synchronizace rtů ze zvuku (AudioWorklet + WASM); český profil je náš vlastní, spočítaný z hlasu AIRY |

## Převzaté algoritmy a postupy

| Zdroj | Licence | Co | Kde |
|---|---|---|---|
| pixiv/three-vrm, příklad `loadMixamoAnimation` | MIT | retarget Mixamo → normalizovaný humanoid VRM | `prototypes/p1-vrm/src/mixamo.js` (přepsáno, rozšířeno o korekci A-pózy) |

Kód z ARPAHLS/avatar (MIT), Hannah (MIT) a xiaokeai-aihuman (Apache-2.0) se zatím nepřebírá; při převzetí
se jejich licenční texty (a u xiaokeai i `NOTICE`) uloží do `third_party/` a hlavička souboru uvede původ.
Z Vtubecord (bez licence) se nepřebírá nic.

## Postava a animace (mimo git, jen osobní použití)

| Položka | Stav práv | Poznámka |
|---|---|---|
| Esper Zero (`esper-zero.vrm`) | sporné: postava z hry *Neverness to Everness*; upload na Sketchfab (Jun Hungry) uvádí CC-BY 4.0, uploader ale práva ke hře nevlastní | VRM meta: `allowRedistribution: false`, `commercialUsage: personalNonProfit`, `avatarPermission: onlyAuthor` |
| Animace Mixamo (20 FBX) | Adobe Mixamo: použití v projektech ano, redistribuce samotných souborů ne | kopie v `AIRA-Next-data/animations/mixamo` |
| Herní klipy `Original_Idle`, `Original_Greeting` | součást modelu | stejné omezení jako model |

## Hlas a AI (beze změny oproti AIRA 2.0)

| Komponenta | Licence |
|---|---|
| Pocket TTS + `vvolhejn/pocket-tts-czech` | balíček dle upstreamu; váhy CC-BY 4.0 (ParCzech4Speech, ÚFAL UK) – nutné uvedení autorů |
| XTTS-v2 (`coqui-tts`) | kód MPL-2.0, váhy Coqui Public Model License (jen nekomerčně; přijato uživatelem 2026-11-17) |
| Qwen3-TTS, `qwen3.5:9b`, Ollama | dle upstreamu |
| faster-whisper, Whisper | MIT (kód), licence modelů dle checkpointu |

## Nástroje (nejsou součástí aplikace)

Python + numpy (BSD) pro převodní skripty v `prototypes/p1-vrm/tools`.
