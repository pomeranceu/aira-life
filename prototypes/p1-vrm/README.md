# P1 – VRM postava (prototyp)

Samostatný prototyp: převod Esper Zero do VRM 1.0 a prohlížeč s idle, mrkáním, pohledem, výrazy a ovládáním.
Výsledky: `docs/P1_REPORT.md`.

## Data mimo git

`D:\AI\AIRA-Next-data` (nebo proměnná `AIRA_NEXT_DATA`):
- `models/esper-zero/esper-zero.vrm` – výstup převodníku (osobní použití, neredistribuovat)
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
| `src/clips.js` | klipy VRM → normalizovaný rig three-vrm |
| `src/mixamo.js` | retarget Mixamo FBX → VRM |
| `src/life.js` | procedurální vrstvy: uvolněná póza, dýchání, pohled, mrkání, emoce, samohlásky |
| `serve.py` | statický server jen na 127.0.0.1 |

Testovací háčky v konzoli: `__p1.seek(clip, t)`, `__p1.bench(n)`, `__p1.hold(výraz, váha)`, `__p1.pointer(x, y)`,
`__p1.frame('face'|'bust'|'full')`, `__p1.stats()`.
