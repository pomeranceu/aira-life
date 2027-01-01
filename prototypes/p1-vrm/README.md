# P1 – VRM postava (prototyp)

Samostatný prototyp: převod Esper Zero do VRM 1.0 a prohlížeč s idle, mrkáním, pohledem, výrazy a ovládáním.
Výsledky: `docs/P1_REPORT.md`.

## Data mimo git

`D:\AI\AIRA-Next-data` (nebo proměnná `AIRA_NEXT_DATA`):
- `models/esper-zero/esper-zero.vrm` – výstup převodníku (osobní použití, neredistribuovat)
- `animations/bvh/dance_*.bvh` – další tance z Mixamo převedené XR Animatorem (kopie z `D:\AI\_research\open-vrm-companion\assets\animations`; osobní použití, neredistribuovat)
- `animations/mixamo/*.fbx` + `index.json` – kopie animací z `AIRA-Desktop-v0.8.3/assets/animations/fbx`

## Spuštění

```bash
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p1-vrm\tools\fetch_vendor.ps1
```

(jednou; stáhne three 0.185.1 a three-vrm 3.5.5 do `vendor/`, ověří sha512)

```bash
py D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py
```

Otevři `http://127.0.0.1:5173/` (jiný model: `?model=./models/<id>/<soubor>.vrm`).

## Převod modelu znovu

Potřebuje Python s numpy (použit `D:\AI\voice-envs\xtts`, nic se do něj neinstaluje).

```bash
cd D:\AI\AIRA-Next\prototypes\p1-vrm\tools
```

```bash
D:\AI\voice-envs\xtts\Scripts\python.exe convert_to_vrm.py D:\AI\AIRA-Desktop-v0.8.3\assets\esper-zero\scene_rigged_animated.glb D:\AI\AIRA-Desktop-v0.8.3\assets\esper-zero\textures D:\AI\AIRA-Next-data\models\esper-zero\esper-zero.vrm
```

```bash
D:\AI\voice-envs\xtts\Scripts\python.exe test_converted_vrm.py
```

## Soubory

| Soubor | Účel |
|---|---|
| `tools/convert_to_vrm.py` | převodník (T-póza, výrazy z kostí, VRM 1.0, spring bones, klipy) |
| `tools/face_poses.py` | definice výrazů jako pózy obličejových kostí – sem se ladí mimika |
| `tools/test_converted_vrm.py` | 29 kontrol výstupního VRM |
| `tools/glb_io.py`, `tools/fbx_io.py`, `tools/fbx_shapes.py` | čtení/zápis GLB, čtení binárního FBX |
| `tools/analyze_*.py`, `check_*.py`, `scan_fbx.py`, `face_bones.py`, `debug_mapping.py` | diagnostika použitá při zjištěních v P1_REPORT |
| `src/main.js` | scéna, načtení, UI, měření, testovací háčky `window.__p1` |
| `src/catalog.json` | katalog animací (P2): id, zdroj, vrstva, maska, smyčka, tagy, váha, cooldown, klíče gest |
| `src/catalog.js` | načtení katalogu, výběr variant podle tagu (vážený round-robin + cooldown), pravidla časování |
| `src/gestures.js` | vrstva gest přes libovolný základ: maskované (klip/VRMA) a aditivní (klíče ve stupních) |
| `src/cues.js` | gesta z textu: značky `[[action:x]]` a typ věty (otázka, výčet, zápor, nejistota…) |
| `tools/validate_catalog.py` | validátor katalogu (`--self-test`) |
| `tools/make_vrma.py` | vlastní testovací VRMA (`cheer`) do `AIRA-Next-data/animations/vrma` |
| `video-sheet.html` | kontrola nahraného WebM (délka, zvuk, kontaktní listy) bez ffmpeg |
| `src/director.js` | stavový automat situací, vlastní prolínání vah, jednorázová gesta, sezení |
| `src/life.js` | neutrální postoj, dýchání, postoj podle situace/emoce, pohled, mrkání, výrazy, ústa |
| `src/speech.js` | přehrávání řeči; ústa z wLipSync (`?lips=wlipsync`, výchozí), `rms` nebo `text` (P1); kompenzace zpoždění |
| `src/lipsync.js` | P3: offline běh WASM wLipSync (MFCC), sestavení profilu; profily `src/lipsync/<engine>-<jazyk>.json` (dnes `pocket-cs`) |
| `video-lag.html` | P3: posun rtů změřený přímo z nahraného videa |
| `src/corelink.js` | P5: klient jádra (`?core=<port>&token=…`): proud řeči, gesta/emoce podle slyšené věty, stavy, přerušení, mikrofon |
| `src/twist.js` | kosti rotace předloktí (proti zkroucení zápěstí) |
| `src/clips.js` | klipy VRM → normalizovaný rig; doplnění kostí; horní polovina těla |
| `src/mixamo.js` | retarget Mixamo FBX → VRM, na místě |
| `src/harness.js` | živé testy v reálném čase (`?test=clips|situations|tie|faces|rapid|long|gestures|interrupt|cues|demo`) |
| `tools/run_live_test.ps1` | spustí test ve viditelném okně Edge s dočasným profilem a počká na výsledky |
| `tools/contact_sheet.py` | skládá snímky z testů do přehledů |
| `tools/make_speech_demo.py` | ukázkové věty hlasem AIRY (Pocket TTS) do `AIRA-Next-data/speech` |
| `tools/props/build.ps1` | předměty do rukou (`props/props.glb`): potisk z `atlas.html`, modely z `make_props.py` v Blenderu na pozadí; deštník a nálepky postav (`props/<postava>.png`) jen s `-PicturesOnly` |
| `tools/analyze_tie.py` | kosti kravaty a přední plocha hrudníku |
| `characters.json`, `src/avatar.js` | další postavy k výběru v okně hovoru (zdroj, velikost, otisk, licence) a převod pohybů AIRY na cizí tělo; vlastní VRM stačí dát do `<data>/models/<jméno>/<jméno>.vrm` |
| `serve.py` | statický server jen na 127.0.0.1; `/models/index.json` = seznam postav, `POST /models/<id>/download` stáhne postavu z `characters.json`; `POST /p1-log/…` ukládá výsledky testů |

Živý test (příklad):

```bash
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p1-vrm\tools\run_live_test.ps1 -Query "test=situations&mute=1"
```

Testovací háčky v konzoli: `__p1.setState(s)`, `__p1.emotion(e)`, `__p1.gesture(g)`, `__p1.speak(n)`,
`__p1.clip(název)`, `__p1.bench(n)`, `__p1.advance(n, dt)`, `__p1.hold(výraz, váha)`, `__p1.pointer(x, y)`,
`__p1.frame('face'|'bust'|'full')`, `__p1.stats()`.
