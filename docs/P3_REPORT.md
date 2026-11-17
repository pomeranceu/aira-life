# P3 – Synchronizace rtů wLipSync s českým profilem (zpráva)

Datum: 2026-11-18. Prototyp: `prototypes/p1-vrm` (stejná laboratoř postavy jako P1/P2; animační systém P1/P2
se neměnil, P3 mění jen zdroj tvaru úst v `speech.js`).
Kritérium podle architektury (kap. 6.4, roadmapa): **posun rtů ≤ 60 ms, uzavřená ústa v pauzách,
rozlišitelné a, e, i, o, u při pomalém přehrání, schválení uživatelem.**
**Stav: P3 uzavřeno, schváleno uživatelem 2026-11-18** („vizuálně dobře, další ladění zatím není prioritou“).
Navazující požadavky na hlas: architektura kap. 11.5, 6.4a a etapa V1.

## Ke kontrole

`D:\AI\AIRA-Next-data\p3\`:
- `p3-lipsync.webm` (80 s): detail obličeje; každá věta nejdřív s **wLipSync**, pak s **RMS** (záloha) pro
  srovnání. Dole: režim, aktuální tvar a otevření; vlevo nahoře bílý pruh = otevření úst v daném snímku.
  Doporučení: přehrát zpomaleně (0,25–0,5×) části „cal-a…cal-u“ (jedna samohláska na větu).
- `p3-vowels.png`: nejotevřenější snímek každé testovací věty: horní řada wLipSync, dolní RMS.
- `p3-mouth-stills-1.png`, `-2.png`: snímky po 250 ms ze všech jednovokálových vět.
- `p3-*.json`: naměřená data (kalibrace, zpoždění, video).

## Co vzniklo

| Část | Soubor | Popis |
|---|---|---|
| Knihovna | `vendor/wlipsync` (v `fetch_vendor.ps1`, sha512) | wLipSync 1.3.1, MIT, bez závislostí. Uzel AudioWorklet + WASM. |
| Český profil | `src/lipsync-profile-cs.json` | 12 položek: A, E, I, O, U po dvou (různá slova) + 2× **S** (souhlásky → ústa se přivřou). 24 kalibračních MFCC na položku, 16 kHz, okno 1024 vzorků, 24 melových pásem, kosinová podobnost. |
| Kalibrace | `src/lipsync.js` (`MfccEngine`), `?test=calibrate` | Profil spočítán **týmž WASM**, který běží za chodu (offline po blocích jako AudioWorklet), takže profil a běh se nemohou rozcházet. Kalibrační řeč: hlas AIRY (Pocket TTS), věty s jedinou samohláskou (`cal-<v>-train`, `-train2`), test na jiných slovech (`cal-<v>-test`). Vybráno z 24 kombinací parametrů podle přesnosti na testu. |
| Přehrávač | `src/speech.js` | Režimy `?lips=wlipsync` (výchozí), `rms` (hlasitost → „aa“, záloha z architektury), `text` (metoda P1). Zdroj jde do analýzy hned, slyšitelný zvuk se pozdrží o `LIP_LEAD − outputLatency`. Když wLipSync selže, přepne se na `text`. |
| Měření | `?test=lipsync`, `?test=lipvideo`, `video-lag.html` | Zpoždění po snímcích proti slyšené obálce; nahrávka obličeje; zpoždění změřené přímo z videa (pruh × zvuková stopa). |

## Výsledky (Edge, viditelné okno; zařízení hlásí výstupní latenci 56 ms)

**Rozpoznání samohlásek** (převažující tvar úst při hlasitých snímcích, oddělená testovací slova):

| | A | E | I | O | U |
|---|---|---|---|---|---|
| wLipSync, za chodu | 100 % | 92 % | 100 % | 59 % (zbytek hlavně A) | 95 % |
| RMS | jen „aa“ | – | – | – | – |
| offline po oknech (vč. přechodů) | 87 % | 64 % | 99 % | 66 % | 85 % → celkem 79 % |

O se plete s A: obě jsou otevřená ústa, takže je to nejméně viditelná záměna. Na snímcích v `p3-vowels.png` má
wLipSync pět odlišných tvarů (A otevřený ovál, E široká plochá, I úzká se zuby, O velká zaoblená, U malá
úzká). RMS má všude stejné „aa“.

**Posun úst proti zvuku:**
- Vnitřní měření, otevření úst proti obálce právě slyšeného zvuku, 9 vět:
  - wLipSync **−60 až +30 ms**, medián **0 ms** (8 z 9 vět v ±35 ms);
  - RMS −5 až +20 ms.
  - Před kompenzací byl wLipSync 65–100 ms pozadu (okno 64 ms + vyhlazení).
- Na nahrávce, 4 běhy: wLipSync a RMS mají ve stejném videu prakticky stejný posun. Rozdíl wLipSync − RMS má
  medián −5 ms a 29 z 32 vět je v ±40 ms. Výjimkou je pokaždé věta „Ahoj, jsem Aira…“ (−50 až −65 ms, ústa
  dřív).
  - Absolutní hodnota ve videu (~100–135 ms i pro RMS) je zkreslení vnitřního nahrávání (MediaRecorder bere
    zvuk z grafu před výstupem do zařízení a kolísá mezi běhy o desítky ms).
  - Proto je měřítkem RMS ve stejném videu, které je podle vnitřního měření se slyšeným zvukem sesazené.
- **Ústa v pauzách** (≥ 100 ms ticha): zavřená v **92–100 %** snímků (RMS 100 %).
- Regrese: `rapid` 0 skoků, kravata 0 mm, 237 fps; `cues` 11/11; validátor katalogu ok.

## Chyby nalezené během P3

1. **wLipSync kopíruje do MFCC jen tolik koeficientů, kolik má profil položek** (`execute`: `i <= profile.mfccCount`).
   Profil s 5 samohláskami by porovnával jen 5 z 12 koeficientů. První kalibrace proto vyšla na úrovni náhody
   (25 %). Řešení: profil má vždy 12 položek.
2. **Výchozí rozsah hlasitosti knihovny** (−2,5…−1,5 log RMS) by u hlasu AIRY otevřel ústa naplno už v polovině
   řeči. Rozsah je změřen: −2,4…−0,85.
3. **Kompenzace:** první konstanta (45 ms) byla menší než latence zařízení (56 ms), takže se nepoužila.
   Zpoždění zpracování (~115 ms) je teď změřené.
4. **Zavřené samohlásky** e, i, u skoro neotevíraly ústa. Řešení: gama 0,7 a jen částečné přivření třídou S.
5. **Pocket TTS** usekával delší vstup, proto syntéza po větách (P2).

## Omezení a rozhodnutí na později

- **Slyšitelná řeč je pozdržena o ~60 ms** (115 ms zpracování − 56 ms latence zařízení), aby ústa nebyla
  pozadu. U streamované řeči v P5/E5 se to přičte k době do prvního zvuku.
- Profil platí pro hlas Pocket TTS AIRY. Pro Qwen/XTTS nebo angličtinu se vygeneruje další stejným postupem
  (`?test=calibrate`, ~2 min) – architektura 6.4 bod 2.
- Automatické měření na skutečné nahrávce obrazovky z reproduktorů (např. OBS) jsem neudělal. Vnitřní
  nahrávání má vlastní posun; konečný soud je na tvém poslechu a pohledu.
- Tvary úst jsou výrazy z P1 s měkkými stropy (P1 kolo 1: „měkčí ústa“). Větší otevření je jen otázka
  `VISEME_GAIN` v `life.js`.

## Spuštění

```bash
D:\AI\voice-envs\xtts\Scripts\python.exe D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py 5173
```

`http://127.0.0.1:5173/` (wLipSync), `?lips=rms` nebo `?lips=text` pro srovnání; panel Řeč přehraje věty.
Testy: `run_live_test.ps1 -Query "mute=1&test=lipsync"` (`calibrate`, `lipvideo`; analýza videa
`-Page video-lag.html -Query "run=<složka>"`).

**Do P4 se nepokračuje bez schválení.**
