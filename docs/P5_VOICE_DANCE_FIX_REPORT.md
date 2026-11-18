# P5 – oprava českého hlasu a tance (2026-11-19)

Výchozí bod `717c35d`. Cílené změny bez auditu a bez regresí P1–P5 (okno postavy se změnilo jen ve spouštění příkazů a hlášení chyb).

## 1. AIRA mluvila hlasem Windows (Jakub)

### Příčina
- **Pocket TTS neběžel.** Proces mostu skončil 18. 11. ve 23:00:26. V jeho logu ani v systémovém logu Windows není chyba ani zásah, takže proč skončil, z logů nezjistím. Port 8766 pak nikdo neobsluhoval.
- **Tichý záložní hlas.** Směrovač hlasu z AIRY 0.8.3 (`RoutingTtsProvider`, režim „auto“) při nedostupném českém hlasu tiše přepne na hlas Windows. Uživatel neviděl žádnou chybu, jen slyšel Jakuba.
- **`p5_live.ps1` služby nekontroloval.** Jen předpokládal, že běží.
- Žádná konfigurace engine nepřepisovala; Pocket je v jádře výchozí pro češtinu, Qwen pro angličtinu.

### Oprava
- **`CoreGateway.java`:**
  - na místo hlasu Windows je dosazen „vypnutý hlas“, takže automatický přechod na Jakuba neexistuje (`-Daira.p5.windowsVoice=true` ho vrátí);
  - po startu jádro zapíše do logu, zda český hlas běží („Český hlas: pocket …“ nebo chyba s návodem).
- **`AnnouncingTts.java`:**
  - log zapisuje **skutečně použitý** hlas („Mluví hlas: pocket“) při každé změně; každá věta je navíc v záznamu `tts.out`;
  - při selhání hlasu jasná chyba v logu (`SEVERE`) s adresou Pocketu a návodem.
- **`corelink.js`:** chyba hlasu se ukáže ve stavovém řádku okna (dřív se jen zapsala).
- **`p5_live.ps1`:** před startem ověří Ollamu, STT a Pocket; chybějící spustí skriptem `services/Start-AIRA-Next-Backends.ps1`; když Pocket neběží ani potom, vypíše červenou chybu.

### Ověření
- `p5_live.ps1` při vypnutém Pocketu → sám ho spustil (port 8766 poslouchá), pak jádro a okno.
- Hlasový test (6 tahů): v logu jádra „Český hlas: pocket (Neuronový hlas server je připraven.)“ a „Mluví hlas: pocket“. Všech 12 vět má v záznamu `engine=pocket`, žádná `sapi`. Kontrola zvuku (přepis Whisperem) nenašla výpadek.
- Samokontrola (simulovaný nedostupný Pocket): hlas Windows se nepoužije a chyba je Pocketu („Pocket TTS neodpovídá…“).

## 2. Tanec se neprováděl

### Příčina (z vašeho živého rozhovoru, záznam `p5-home/trace/speech-2026-11-19.jsonl`)
Animace i spojení do okna fungovaly. Na začátku rozhovoru tělo opravdu tančilo (`dance-rumba`, potvrzeno oknem). Selhávalo rozpoznání a pojistky:

| věta (přepis) | co se stalo |
|---|---|
| „Ahoj, a můžeš mi se tancovat?“ | Jádro nepoznalo pokyn, model nástroj nezavolal, jen vstala a ptala se, jaký tanec. |
| „Abych tam zkusil toho haďáka.“ | Model řekl „teď začnu tančit“; pojistka tvar „začnu tančit“ neznala. |
| „Tak to udělej.“ | Model napsal `[[action:dance_snake]]` + „Takže teď už tančím!“. Značku zablokoval limit vlastních pohybů (20 s) a „tančím“ se jako oznámení počítalo jen se slovem „tanec“ ve zprávě. Tvrdila, že tančí, a stála. |

Při testu se ukázaly ještě dvě věci:
- model píše pohyb jako text `[[avatar_action(dance)]]`, což jádro neprovádělo;
- na „Sedni si“ model přidal vlastní `[[action:stand_up]]`, takže si sedla a hned vstala.

### Oprava
- **`Utterances.java`:** přirozené pokyny k tanci („zatanči“, „začni tančit“, „pojď si zatancovat“, „zatancuj mi“, „rozjeď / rozjet nějaký tanec“, „můžeš mi zatancovat?“, „zkus toho haďáka“) a výběr tance (hadí → `dance_snake`, rumba, uprock; jinak vybere tělo).
- **`AvatarBridge.java`:**
  - přikázaný pohyb se pošle s `now` a jádro **čeká na potvrzení okna, že animace začala** (nejvýš 6 s, vsedě včetně vstání); teprve pak se model dozví, že tančí;
  - nespustí-li se pohyb, model dostane „nespustil se“;
  - pojistka oznámení zná i „začnu tančit“, „teď už tančím“, „ukážu ti hadí tanec“;
  - zvyk („občas si zatančím“) není oznámení.
- **`ConversationEngine.java`:**
  - taneční značky nepodléhají limitu vlastních pohybů;
  - zápis `[[avatar_action(x)]]` se provede jako pohyb;
  - v tahu s pokynem uživatele se vlastní kolidující pohyby modelu ignorují a zapíšou (`avatar.ignored`);
  - jeden tanec na odpověď.
- **`corelink.js`:** pohyb s `now` okno spustí hned (vsedě nejdřív vstane) a potvrdí `started` z animačního systému.

### Ověření (hlasový test přes testovací mikrofon, běžný Edge, `p5_test.ps1 -Kind voice -Extra script=moves`)

| pokyn (přepis Whisperu) | poloha před | výsledek |
|---|---|---|
| „Zataňči.“ | stojí | tanec `dance-rumba` přehrán; potvrzen před odpovědí („Zatančím si pro tebe…“) |
| „Sedni se.“ | stojí | sedí a zůstane sedět (dřív hned vstala) |
| „Pojď si zatancovat.“ | **sedí** | postaví se, `dance-snake` přehrán, potvrzen |
| „Rozjet nějaký tanec.“ | stojí | `dance-uprock` (v 1. běhu nepoznáno, opraveno) |
| „Zatancujme.“ | stojí | `dance-rumba` |
| „Začni tančit.“ | stojí | `dance-snake` |

- Ve všech šesti případech potvrzuje přehrání tanečního klipu log animačního systému (`director.run`), ne jen hlášení.
- Kolidující vlastní „vstání“ modelu se v tazích s pokynem ignorovalo (4×).

Samokontroly `EngineCheck` 82/82 (nové: pokyny k tanci, oznámení tance, výpadek Pocketu).

Test 1 (`p5_live.ps1`): služby spuštěny a okno otevřeno. Živý rozhovor v této relaci jsem nevedl; hlas a tanec jsem ověřil stejným kódem v testu výše.

## Zbývá
- **Proč proces Pocket TTS skončil**, z logů zjistit nejde. Nově se to ale projeví jasnou chybou a `p5_live.ps1` ho při příštím spuštění znovu spustí. Pokud spadne během relace, je potřeba ho spustit ručně (`services/Start-AIRA-Next-Backends.ps1`).
- **Odpovědi modelu** po tanci občas končí otázkou („Jak se ti to líbí?“), které pojistka nepoznala, nebo zní neobratně („Tvořím nějaký svižný pohyb“).
- **Nepřímé formulace** („Tak to udělej.“ po nabídce tance) jádro samo nepozná. Spoléhá se na model a pojistku oznámení, která teď tanec provede, když AIRA řekne, že tančí.
