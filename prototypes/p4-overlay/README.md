# AIRA Life – desktopová aplikace

`AIRA.cmd` (nebo zástupce „AIRA Life“) spustí Electron: postava stojí na ploše, jádro a služby běží skrytě
(`../p5-core/start_aira.ps1`, záznam `D:\AI\AIRA-Life-data\aira-life.log`). Najetí myší ukáže lištu (zavolat, napsat,
umlčet, nastavení, schovat), pravé tlačítko nabídku, tažení postavu přesune, Ctrl + kolečko změní velikost.
Ukončení v nabídce nebo u ikony vedle hodin zastaví i jádro. Vzhled je v `../p1-vrm/src/desktop.js`.

Původní zpráva k prototypu P4 následuje; testy se spouští s `--test`.

# P4 – okno postavy jako overlay na ploše (prototyp)

Electron 45 okno: průhledné, bez rámu, vždy navrchu; myš prochází skrz všude mimo postavu (test pixelu
pod kurzorem ve stránce), tažení postavy přesouvá okno, Ctrl + kolečko mění velikost (nohy zůstávají na místě),
okno se po puštění vrátí do pracovní plochy monitoru. Stránka je prohlížeč P1–P3 v režimu `?overlay=1`
(`prototypes/p1-vrm`, animační systém se nekopíruje). Výsledky: `docs/P4_REPORT.md`.

## Spuštění

Jednou: Electron 45.3.4 (`vendor/electron`, mimo git; staženo z GitHub releases, SHA-256 ověřené podle
`SHASUMS256.txt`). Node.js není potřeba.

```bash
D:\AI\voice-envs\xtts\Scripts\python.exe D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py 5173
```

```bash
D:\AI\AIRA-Next\prototypes\p4-overlay\vendor\electron\electron.exe D:\AI\AIRA-Next\prototypes\p4-overlay --fps=60
```

Volby: `--fps=30|60`, `--display=<index>`, `--test` (testovací rozhraní na 127.0.0.1:5199 a sonda pod oknem).
Ukončení: **Ctrl+Alt+Q** (okno nemá rám).

## Test

```bash
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p4-overlay\tools\p4_test.ps1
```

Skutečné vstupy myši přes `SendInput` (kurzor se na chvíli pohybuje, na konci se vrátí). Snímky jsou jen
z plochy okna nad testovací sondou. `-Only ui|perf`.

| Soubor | Účel |
|---|---|
| `main.js` | okno, klikání skrz (`setIgnoreMouseEvents` + `forward`), tažení, změna velikosti, hranice monitoru, testovací API |
| `preload.js` | jediný most stránka → okno: `setHit`, `dragStart/End`, `resizeBy`, `report` |
| `../p1-vrm/src/overlay.js` | režim overlay ve stránce: test pixelu po vykreslení, tažení, kolečko, hlášení výkonu |
| `tools/desktop.ps1` | snímek obrazovky, `SendInput` (myš, kolečko, Ctrl), převod DIP → fyzické pixely přes Electron |
| `tools/p4_test.ps1` | celý test P4 |
