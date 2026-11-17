# P2 – Vrstvy animace (zpráva)

Datum: 2026-11-17. Prototyp: `prototypes/p1-vrm`. P2 rozšiřuje prohlížeč z P1, je to stejná laboratoř postavy.
Výstupní kritérium podle architektury: **dvouminutová nahrávka schválená uživatelem**.
**Stav: P2 uzavřeno, nahrávka, funkce, gesta i výsledky testů schváleny uživatelem 2026-11-17.**

## Nahrávka ke schválení

`D:\AI\AIRA-Next-data\p2\p2-demo-2min.webm`
- Délka 124,5 s, rozlišení 1256×808, 30 fps.
- Zvuk: hlas AIRY (Pocket TTS) běží ve videu, z reproduktorů během testu nic nehrálo.
- Dole je popisek situace a živý řádek se stavem, základním klipem a právě běžícím gestem.

Přehledy:
- `p2-demo-sheet-1.jpg` a `p2-demo-sheet-2.jpg` jsou snímky z videa po 2 s.
- `p2-gestures-overview.jpg` ukazuje gesta vestoje, vsedě a při přemýšlení.

Průběh videa:

| čas (s) | situace | co ukazuje |
|---|---|---|
| 0–6 | klid | neutrální postoj, dýchání, mrkání, sakády |
| 6–11 | pozdrav vestoje | celotělová varianta (Mixamo Standing Greeting) |
| 11–29 | varianty klidu | váha na levé noze, ruce sepnuté vpředu, ruka v bok (prolínání 1,2–1,6 s) |
| 29–37 | poslouchá | drobná přikývnutí (backchannel) |
| 37–43 | přemýšlí | ruka u brady, pohled bloudí |
| 43–68 | mluví | gesta podle typu věty: otázka → náklon hlavy, výčet → gesto rukou dlaněmi vzhůru, zápor → zavrtění, nejistota → pokrčení rameny |
| 68–73 | značky v textu | `[[action:celebrate]]` (vlastní VRMA „cheer“), `[[action:thanks]]`, radost |
| 73–95 | sedí | pozdrav = mávnutí jen horní polovinou, otázka, poděkování rukou; sed zůstává |
| 95–100 | vstává | |
| 100–106 | přerušování | 5 gest rychle po sobě bez skoků |
| 106–113 | odpočívá a mluví | oznamovací věty → drobné gesto (beat) |
| 113–121 | soubory VRMA | `cheer.vrma` z katalogu a `hands-up.vrma` jen vložený do složky |
| 121–125 | zpět do klidu | |

## Co je nové

| Část | Soubor | Popis |
|---|---|---|
| Vrstva gest | `src/gestures.js` | Gesto přes jakýkoli základ, i vsedě nebo při přemýšlení. **override**: klip nebo VRMA s maskou kostí (paže 1, páteř a hlava jen částečně). **additive**: klíčové snímky ve stupních (kývnutí, zavrtění, náklon, pokrčení, vysvětlování). Náběh a doběh smoothstep. Přerušené gesto doznívá svým vlastním `fadeOut`. |
| Katalog | `src/catalog.json`, `src/catalog.js` | Pole `id, source, layer, mask, loop, tags, weight, cooldown` (+ `fadeIn/fadeOut/range/speed/keys`). Výběr podle tagu a situace ve váženém round-robinu (ne náhodně), s cooldownem. Celotělová varianta jen vestoje, jinde se použije varianta stejného tagu pro horní polovinu. |
| Validátor | `tools/validate_catalog.py` | Schéma, tagy, kosti, masky, klíče (začátek a konec 0, rostoucí čas, ≤ 90°), existence souborů, povinné tagy pro režiséra. `--self-test` ověří, že 7 druhů rozbitého katalogu je odmítnuto. |
| Složka VRMA | `<data>/animations/vrma/` | Server vypisuje `index.json`. Soubor, který v katalogu není, se sám přidá jako gesto horní poloviny s tagem `action:<název>` a `custom`. Bez úprav kódu. |
| Testovací VRMA | `tools/make_vrma.py` | Vlastní gesto „cheer“ (bez cizí licence) jako důkaz, že nahrávání VRMA funguje. |
| Podněty z textu | `src/cues.js` | `[[action:x]]` patří k větě před značkou a gesto začne s touto větou. Věta bez značky dostane typ: otázka, výčet, zápor, nejistota, souhlas, zvolání nebo oznámení. Gesta podle typu věty mají odstup aspoň 2,5 s, značky se spouštějí vždy. |
| Režisér | `src/director.js` | Základ podle `state:*`, střídání postojů v klidu (32/41/36 s), protažení po dlouhém klidu, přikývnutí při poslechu (6/8,5/5,5/7,5 s), fronta gest pro řeč. Mluvení vsedě nechá postavu sedět. |
| Nahrávání | `src/harness.js` (`?test=demo`), `video-sheet.html` | Záznam plátna + řeči do WebM. Kontrola videa v Edge (délka, zvuk, kontaktní listy) bez ffmpeg. |

## Měření (Edge, viditelné okno, 240 Hz)

| test | výsledek |
|---|---|
| `demo` (125 s) | 239,6 fps, p99 5,6 ms; kravata průnik 0 mm; ruka v trupu/hlavě 0; zkroucení zápěstí max 28°; skoky těla 0–3 snímky ≤ 1118 °/s (≤ 4,7° za snímek) |
| `interrupt` (5 kol × 15 s přerušování, sedání a vstávání během gest) | skoky těla 0–3 za kolo, 886–1056 °/s na pravém zápěstí, tj. ≤ 4,4° za snímek; průniky 0; zápěstí max 35° |
| `rapid` (regrese P1) | 0 skoků těla, kravata 0 mm, 236,6 fps |
| `cues` (11 vět) | 11/11 správně |
| `gestures` | 46 kontaktních listů, každé gesto ve 3 situacích |
| `validate_catalog.py --self-test` | 26 položek, 0 problémů, self-test ok |
| kontrola videa | video 124,5 s, zvuk 124,4 s, řeč 35 s |

Prsty se počítají zvlášť (`fingerSnap`). Klipy Mixamo (Thankful, Sit To Stand, Thinking) je ve zdroji ohýbají rychlostí 900–1300 °/s a nejde o skok při prolínání.

## Chyby nalezené a opravené během P2

1. **Aditivní gesta paží šla do strany.** Odchylka násobená zprava je rotace kolem vlastní osy kosti, takže švih paže se změnil v kroucení. Teď se odchylky násobí zleva, v osách rodiče.
2. **Rychlé gesto vytrhlo velké.** Kývnutí s náběhem 0,15 s ukončilo otočení dlaně o 75° za 0,15 s, zápěstí se otočilo rychlostí ~1100 °/s. Přerušené gesto teď doznívá svým `fadeOut` (≥ 0,3 s). Skoky těla v kroku přerušování klesly z 21 na 0–3 hraniční snímky.
3. **Mixamo „Waving“ mává oběma rukama nad hlavou.** Na pozdrav je to moc, takže mávnutí je pravá paže ze „Standing Greeting“ s maskou. Díky tomu funguje i vsedě.
4. **„Original_Greeting“ není pozdrav.** Je to jen přechod do pózy s rukou v bok, proto je vyřazený.
5. **Pocket TTS ukončil delší vstup po prvním „?“ nebo „!“.** Demo věty se syntetizují po větách.
6. **Nahrávání.**
   - Bez zvukových vzorků mezi větami muxer stlačil 128 s na 84 s; teď je ve stopě trvalé ticho.
   - Průhledné plátno WebGL zanechávalo stopy; teď se pod každý snímek kreslí pozadí.
7. **Testovací prostředí.** Na portu 5173 odpovídala stará instance `serve.py` (Windows povolí sdílení portu). Byla zastavena.

## Známá omezení (rozhodnutí na později)

- Časování gest k řeči je odhadnuté podle podílu znaků v textu. Přesný čas věty dodá streamovaná TTS v P5/E5.
- Gesta aditivní vrstvy jsou ručně psané klíče, jejich vzhled je „dobrý prototyp“. Pro bohatší gesta je připravená složka VRMA (např. vlastní nahrávky nebo VRoid motion).
- Ruce sepnuté vpředu se mohou lehce dotýkat; vizuálně v pořádku.
- Kritérium skoku (900 °/s) je při 240 fps přísné. Zbylé hraniční snímky jsou rychlé části gest, ne skoky; potvrzeno deterministickým přehráním po 1/60 s (max ~800 °/s).
- Ze zbytků P1 zůstává: sukně při sedu (12 mm), překřížené nohy (`thighsOverlap` je při sedu záměrný).

## Jak to spustit

```bash
D:\AI\voice-envs\xtts\Scripts\python.exe D:\AI\AIRA-Next\prototypes\p1-vrm\serve.py 5173
```

V prohlížeči `http://127.0.0.1:5173/`: panel Gesta obsahuje všechny tagy z katalogu, panel Řeč i nové věty `p2-*`.
Nahrávka znovu:

```bash
powershell -ExecutionPolicy Bypass -File D:\AI\AIRA-Next\prototypes\p1-vrm\tools\run_live_test.ps1 -Query "mute=1&test=demo" -TimeoutSec 360
```

Další testy: `test=gestures[&only=id,id&in=idle,sitting,thinking]`, `test=interrupt`, `test=cues`.

**Do P3 se nepokračuje bez schválení nahrávky.**
