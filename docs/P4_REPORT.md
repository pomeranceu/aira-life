# P4 – Overlay okno postavy na Windows (zpráva)

Datum: 2026-11-18. Prototyp: `prototypes/p4-overlay` (Electron 45.3.4) + režim `?overlay=1` prohlížeče
`prototypes/p1-vrm`. Animační systém P1–P3 se nekopíruje ani nemění: okno načte tutéž stránku.
Kritérium (architektura, roadmapa): **funguje na obou monitorech; ≤ 0,4 GB VRAM; 30/60 snímků/s.**
**Stav: P4 uzavřeno, schváleno uživatelem 2026-11-18; cílová platforma výhradně Windows 10 x64.**

## Ke kontrole

`D:\AI\AIRA-Next-data\p4\`:
- `p4-overview.png` – šest snímků obrazovky (jen plocha okna nad testovací sondou s šachovnicí):
  start, po tažení, po zmenšení, na monitoru 0, na monitoru 1, po přetažení přes hranici monitorů.
- `01…05-*.png` jednotlivě; `p4-ui-results.json`, `p4-perf-results.json` – naměřená data.
- Vyzkoušet naživo (viz `prototypes/p4-overlay/README.md`): spustit, chytit postavu a táhnout, Ctrl + kolečko,
  klikat vedle postavy do oken pod ní. Konec: Ctrl+Alt+Q.

## Jak to funguje

| Vlastnost | Řešení |
|---|---|
| Průhlednost | `transparent: true`, bez rámu a stínu; WebGL s alfou, stránka bez pozadí od prvního snímku |
| Klikání skrz mimo postavu | okno standardně ignoruje myš (`setIgnoreMouseEvents(true, {forward: true})`); stránka po každém vykreslení přečte alfu **jednoho pixelu pod kurzorem** (`readPixels`, práh 40/255) a hlásí „nad postavou ano/ne“; okno přepne příjem myši |
| Tažení | stisk na postavě → hlavní proces sleduje kurzor (8 ms) a posouvá okno; po puštění se okno vrátí do pracovní plochy monitoru |
| Změna velikosti | Ctrl + kolečko nad postavou, ×1,1 na krok (0,66–1,5 na zprávu), poměr stran pevný, **spodní střed zůstává** (nohy nestojí jinde) |
| Více monitorů a DPI | poloha a hranice podle monitoru, na kterém okno je; stránka při změně `devicePixelRatio` přepočítá rozlišení (`matchMedia` na DPR, i bez změny velikosti) |
| Snímky/s | `--fps=60` nebo `30` (omezení ve smyčce vykreslování, `backgroundThrottling: false`) |
| Bezpečnost | `contextIsolation`, `sandbox`, bez Node ve stránce; preload nabízí jen 5 zpráv; testovací API jen s `--test` a jen na 127.0.0.1 |

## Výsledky (Windows 10 Home 19045, RTX 4070, monitory 2560×1440 a 1920×1080, oba 100 %)

**Ovládání, skutečné vstupy myši (`SendInput`), 5 skupin po 7 kliknutích:**
- Klikání skrz: **35/35** ve dvou bězích po sobě. Body:
  - průhledné rohy a mezera mezi nohama → klik došel do okna pod postavou;
  - obličej, trup a sukně → klik došel do postavy.
  - Testováno při startu, po zmenšení, na monitoru 0, na monitoru 1 a po přetažení přes hranici monitorů.
- Tažení: posun přesně −300/−120 px. Tažení daleko za roh obrazovky → okno skončí uvnitř pracovní plochy.
- Ctrl + kolečko: 2 kroky dolů = ×0,827 (1/1,1²), spodní hrana na místě; krok nahoru funguje.
- Přetažení postavy z jednoho monitoru na druhý myší: okno přejde, renderer dál běží 60 fps, kliknutí
  na novém monitoru fungují.

**Výkon (20 s klidové animace, testovací sonda skrytá):**

| | 60 fps | 30 fps | cíl |
|---|---|---|---|
| snímky/s | 60,0 | 30,0 | 30/60 ✔ |
| **VRAM (vyhrazená, všechny procesy okna)** | **201 MB** | 201 MB | ≤ 400 MB ✔ |
| GPU 3D vytížení | 3,0 % | 2,2 % | |
| CPU (součet procesů Electronu) | 1,6 % (max 2,3) | 1,0 % (max 1,5) | |
| CPU na snímek ve stránce | 1,1 ms | 1,0 ms | |
| RAM (working set, součet 5 procesů) | ~820 MB | ~830 MB | (rozpočet RAM řeší E7) |

## Chyby a zjištění během P4

1. **Dvakrát deklarovaná proměnná** v nové smyčce snímků (`now`) – stránka se nenačetla; opraveno.
2. **Průhledné pozadí až po načtení** modelu – třída `overlay` se teď nastaví hned při startu.
3. Testovací nástroj – nic z toho nebyla chyba aplikace, ale bez opravy by test lhal:
   - `SetCursorPos` neprojde nízkoúrovňovým háčkem myši, přes který Electron přeposílá pohyb, takže
     stránka nic neviděla. Test teď hýbe myší přes `SendInput` jako člověk.
   - Struktura `INPUT` měla 48 místo 40 bajtů, Windows vstup tiše odmítal.
   - První kliknutí do neaktivní sondy spotřeboval Windows na aktivaci okna. Bylo prokázáno, že nedošlo
     ani do postavy (`got=none`), a sonda se proto před testem aktivuje.
4. **Simulace škálování 150 %** (`--force-device-scale-factor=1.5`):
   - Renderer funguje: DPR 1,5, vykreslování v plném rozlišení, test pixelu zasahuje.
   - Electron ale s tímto přepínačem hlásí monitory přeškálované dvakrát (2560 px jako 1138 DIP), takže
     simulace pro více monitorů neplatí. Test proto převádí souřadnice vždy přes `screen.dipToScreenPoint`,
     tedy připravený i na skutečné rozdílné škálování.

## Neověřeno / omezení

- **Skutečné rozdílné škálování monitorů** (např. 150 % na jednom). Oba tvoje monitory jsou na 100 % a
  měnit systémová nastavení nemám. Pokud chceš, nastav v Nastavení → Systém → Obrazovka jednomu monitoru
  125/150 % a spusť `p4_test.ps1 -Only ui` (~2 min), nebo mi dej vědět a spustím ho.
- **Pořadí mezi „vždy navrchu“ okny:** jiná aplikace na ploše s vyšší úrovní (na snímcích kočičí nálepka
  vpravo dole) je nad postavou. Úroveň a chování ve hře / na celé obrazovce řeší E4 a E7.
- Platforma: testováno na Windows 10 Home 22H2 (19045), což je podle rozhodnutí 2026-11-18 jediná cílová
  platforma (architektura kap. 11.6). Windows 11 se netestuje.
- Test pixelu bere jeden pixel. Na průsvitných okrajích vlasů (alfa < 40) jde klik skrz – záměr.

**Do P5 se nepokračuje bez schválení.**
