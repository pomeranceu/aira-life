# AIRA Next – úkoly

Stav: [x] hotovo, [ ] zbývá, [?] čeká na uživatele.

Platforma: výhradně Windows 10 x64 (rozhodnutí 2026-11-18, architektura kap. 11.6); Windows 11 se netestuje.

## E0 Základ
- [x] Repozitář `D:\AI\AIRA-Next`, `.gitignore` pro modely a vendor knihovny
- [x] `docs/INVENTORY.md` – povely, nástroje, prompty, konfigurace, DB, události, služby
- [x] `LICENSE` (All rights reserved), `docs/THIRD_PARTY_NOTICES.md`
- [x] Rozhodnutí uživatele zapsána v architektuře (kap. 11), cesta k modelu z VRoid Studia (kap. 6.6)
- [ ] Zamčené verze npm (`package-lock.json`) – až s Electron/Vite projektem (P4/E3); P1 má pevné verze ve `fetch_vendor.ps1`

## E1 Prototypy
- [x] P1 VRM postava – technicky hotovo (`docs/P1_REPORT.md`)
- [x] P1 doladění animací, mimiky, mluvení a fyziky kravaty, živé testy (`docs/P1_ANIMATION_REPORT.md`)
- [?] P1 vizuální schválení plynulosti naživo (uživatel)
- [x] P2 Vrstvy animace: gesta přes libovolný základ (maska/aditivní), katalog JSON + validátor, složka VRMA,
  varianty klidu, gesta z textu a typu věty (`docs/P2_REPORT.md`)
- [x] P2 schválení dvouminutové nahrávky uživatelem (2026-11-17): `AIRA-Next-data/p2/p2-demo-2min.webm`
- [x] P3 Lip-sync wLipSync s českým profilem z hlasu AIRY, kompenzace zpoždění, srovnání s RMS (`docs/P3_REPORT.md`)
- [x] P3 schváleno uživatelem (2026-11-18)
- [x] P4 Overlay okno (Electron 45): průhlednost, klikání skrz po pixelech, tažení, Ctrl+kolečko, 2 monitory, 201 MB VRAM, 60/30 fps (`docs/P4_REPORT.md`)
- [ ] P4 skutečné rozdílné škálování monitorů (vyžaduje nastavení Windows) neověřeno
- [x] P4 schváleno uživatelem (2026-11-18)
- [x] P5 Jádro bez okna (jádro AIRY beze změny) + WebSocket, streamovaná řeč, gesta/emoce podle slyšené věty, Stop, barge-in (`docs/P5_REPORT.md`)
- [x] P5 oprava po živém testu: postava a jádro nezávislé na odemčení zvuku, fronta PCM, stav spojení, průběh a limity načítání (2026-11-18)
- [?] P5 posouzení uživatelem; živý test se skutečným mikrofonem a reproduktory (`prototypes/p5-core/p5_live.ps1`)

## Hlas (požadavek 2026-11-18)
- [x] Architektura: modulární TTS, profil lip-sync na engine + jazyk (kap. 6.4a, 11.5)
- [x] Prototyp: profily `src/lipsync/<engine>-<jazyk>.json`, chybějící profil → RMS
- [ ] V1 Hodnocení kvality hlasů a porovnání lokálních českých neuronových TTS (termín určí uživatel)

## Další etapy
E2 jádro, E3 aplikace, E4 postava, E5 hlas (globální PTT F2), E6 chování, E7 výkon, E8 stabilizace, E9 instalátor.
