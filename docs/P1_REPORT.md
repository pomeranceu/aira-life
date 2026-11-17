# P1 – VRM postava: vyhodnocení (2026-11-17)

Cíl P1: správné vykreslení VRM postavy, kostra, obličejové blendshapes, idle animace, základní ovládání.
Prototyp: `prototypes/p1-vrm` (spuštění v jeho `README.md`). Model a animace: `D:\AI\AIRA-Next-data` (mimo git).

## Shrnutí

| Oblast | Výsledek |
|---|---|
| Převod Esper Zero → VRM 1.0 | ✅ skriptem bez Blenderu, 8–13 s; 31 MB místo 262 MB |
| Kostra a humanoid | ✅ 54 humanoidních kostí (vč. prstů, očí), T-póza, +Z vpřed, metry; 29/29 automatických kontrol |
| Obličejové blendshapes | ✅ 15 výrazů zapečených z obličejových kostí; ⚠ smutek/vztek jemné, obočí kryje ofina |
| Idle | ✅ herní `Original_Idle` (smyčka 5 s) + procedurální vrstva (dýchání, pohupování, mikropohyby hlavy) |
| Oči | ✅ automatické mrkání (i dvojité), pohled za kurzorem/do kamery se sakádami, hlava se částečně natáčí |
| Fyzika | ✅ vlasy, sukně, mašle (43 řetězců); sukně v klidu visí přirozeně |
| Další animace | ✅ 20 animací Mixamo retargetovaných za běhu; ❌ 23 klipů `Ext_*` staré aplikace nepoužitelné (rozbité ve zdroji) |
| Ovládání | ✅ výběr pohybu, emoce + síla, samohlásky, ukázka řeči, záběry, velikost, otočení, kostra, styl stínování |
| Výkon | ✅ 1,1–1,8 ms/snímek (1024×768), 0,19 GB VRAM |
| Plynulost pohybu naživo | ⚠ **neověřeno** – panel prohlížeče byl skrytý (Chromium ho škrtí na 1 snímek/s); ověřeny jen statické snímky v přesných časech |

**Verdikt:** technicky P1 splňuje cíle. Před pokračováním je potřeba, abys plynulost pohybu posoudil naživo
(postup níže) – podle pravidla „animace se neprohlásí za funkční bez vizuálního testu“.

## Zjištění o modelu (mění plán)

1. **Tvarové klíče:** glTF ze Sketchfabu má 178 morph targetů, ale všechny jsou totožné a poškozené (posun ~150 m,
   nikde nepoužité). Původní `Esper Zero.fbx` (vlastní čtečka binárního FBX, `tools/fbx_io.py`) má 178
   pojmenovaných kanálů (`jawOpen_a/yi/wu/ei/o`, `biyan`, `kaixin`, `beishang`…), ale data obsahují jen dva
   tvary dýchání – obličejové jsou prázdné zástupné položky.
2. **Obličej je nariggovaný kostmi:** čelist (`Bon_yachi_lo/up`), rty, koutky, 6 víček na oko, koutky očí,
   obočí, tváře, oční bulvy. Výrazy jsou proto definované jako pózy těchto kostí (`tools/face_poses.py`)
   a zapečené do standardních VRM blendshapes. Výhoda: standardní VRM výrazy pro three-vrm i budoucí lip-sync.
3. **Klidová póza:** vazba ve tvaru A (paže 36,7° pod vodorovnou); převodník přesváže síť do T-pózy.
4. **Kosti bez vah** (koncové `_end`, pomocné `Bone_head`, `mouth`) mají ve zdroji nesmyslné vazební matice
   (0,8–1,5 m od rodiče); poloha se bere z hierarchie. Bez opravy se při prolínání klipů obličej „roztahoval“.
5. **Klipy `Ext_*`** (vyrobené starou aplikací skriptem v Blenderu): pánev se uprostřed klipu otáčí o
   110–146°; v jejich zprávě stojí, že výsledek nebyl vizuálně ověřen. Nahrazeno retargetem původních FBX.
6. **Obličejové materiály:** hra stíní obličej vlastní maskou; při osvětlení podle normál vznikaly skvrny.
   Obličej, oči a řasy se kreslí bez osvětlení (u anime postav běžné), tělo a vlasy kresleným (toon) stínováním.

## Výkon (RTX 4070, Chromium/ANGLE D3D11 – stejný engine jako Electron)

| Měření | Hodnota | Metoda |
|---|---|---|
| Snímek celé postavy 1024×768 | ⌀ 1,8 ms (p95 2,4 ms), teoreticky ~560 snímků/s | `__p1.bench(300)`: aktualizace + vykreslení + `readPixels` (synchronizace GPU) |
| Detail obličeje | ⌀ 1,0–1,1 ms | totéž |
| Animace + pružiny + pohled + výrazy | 0,3 ms CPU/snímek | totéž |
| Vyhrazená VRAM | **+192 MB** (+119 MB sdílené systémové paměti) | čítače Windows „GPU Process Memory“, se stránkou vs. bez WebGL |
| Geometrie | 85 235 trojúhelníků, 10 draw calls, 13 textur | `renderer.info` |
| Načtení | VRM 0,3–0,5 s; s 20 FBX 2,6–3,0 s | `performance.now()` |
| JS heap | ~100 MB | `performance.memory` |

Rozpočet z architektury (≤ 0,4 GB VRAM, 60 snímků/s) je splněný s rezervou; 60 snímků/s vytíží GPU ~11 %.

## Kompatibilita

- VRM 1.0 + three-vrm 3.5.5 + three 0.185.1: humanoid, výrazy, look-at (kosti), spring bones, normalizovaný rig.
- Mixamo FBX → VRM: algoritmus z příkladu three-vrm (MIT); rozšířen o korekci, pokud by zdroj odpočíval v A-póze
  (zdejších 20 souborů odpočívá v T-póze, korekce je pro ně bez účinku).
- VRMA (`three-vrm-animation`) je připravené, zatím bez souborů (pixiv VRMA si uživatel stahuje sám).
- Stejný kód poběží i s modelem z VRoid Studia (VRM 1.0) – architektura kap. 6.6.

## Ověřeno vizuálně (snímky v prohlížeči)

Klidový postoj (procedurální i herní idle), sukně s fyzikou, obličej neutrální, `aa ih ou ee oh` a zavřená
ústa, zavřené oči, emoce `happy relaxed sad angry surprised thinking`, pohled vlevo/vpravo/nahoru, Mixamo
`Thinking`, `Standing Greeting`, `Thankful`, `Female Standing Pose`, `Sitting down`, `Waving`, prolínání klipů
bez artefaktů.

## Známé nedostatky a co zbývá

1. **Plynulost pohybu naživo neověřena** (viz výše). Také nebyl ověřen šev smyčky `Original_Idle`.
2. Smutek a vztek jsou slabé; obočí je pod ofinou. Doladit pózy (`face_poses.py`), případně přidat posun ofiny.
3. Samohláska „o“ je trochu hranatá.
4. Po přechodu z klipu do uvolněné pózy se kosti, které nová póza neřídí, vrátí do výchozí polohy skokem (po 0,6 s).
5. Prohlížeč má dvě výchozí hodnoty specifické pro Esper Zero: název idle klipu a jména obličejových materiálů
   (pro neosvětlené kreslení). V E4 je přesune `model.json`.
6. Animace Mixamo zkontrolovány v 6 z 20 klipů.
7. Kreslené stínování je jednoduchý `MeshToonMaterial`; MToon (VRM standard) se vyzkouší v E4.

## Jak to posoudit naživo

```bash
py D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py
```

Pak v prohlížeči otevři `http://127.0.0.1:5173/`. Vyzkoušej: pohyb myší (pohled), emoce, tlačítka samohlásek
(držet), „Ukázka“, přepínání pohybů (Original_Idle ↔ Mixamo), vypnutí fyziky, záběry.
