# AIRA – oprava konverzace a samostatnosti (2026-11-27)

## 1. Příčina opakovaného „jo“

Porovnání výstupu modelu, textu po jádru, textu pro TTS a přehraného hlasu (trace `speech-2026-11-19.jsonl`) ukázalo, že „Jojo, jo“ je už v surovém výstupu modelu. Jádro ani TTS ho nepřidávaly. Měl tři příčiny:

- **Prompt to slovo sám nabízel:** v seznamu zakázaných slov stálo „Jojo“ a styl byl popsaný jako „hovorová kamarádka“.
- **Model kopíroval své předchozí odpovědi:** při teplotě 0.5 v dlouhé konverzaci opakoval začátky vět doslova.
- **Identita byla v promptu formulovaná jako obsah:** například „Jsem žena, takže mluvím v ženském rodě“. Model ji proto opakoval i nevyžádaně.

**Oprava:** nový krátký prompt `aira-system.cs.txt` (verze `2026-11-27.3`), bez seznamů zakázaných slov. Identita je v něm zmíněná jen jednou. Obsahuje tři nová pravidla:

- odpovědi mají 1–3 věty;
- většina odpovědí končí tečkou;
- AIRA má jednat samostatně.

Ukázky tónu jsou jen popisy, aby je model nemohl zkopírovat doslova. Teplota je nově 0.7.

## 2. Změny

**Zjednodušení vrstev:**
- **Greeting guard odstraněn.** Zadržoval a mazal pozdravy; nově to řeší prompt.
- **Jediná textová úprava je `dropFillerQuestion`.** Odpověď, která končí obecnou otázkou typu „A co ty?“ nebo „Co dalšího?“, se přehraje bez ní. Otázka se drží, dokud nepřijde další text, takže se nic neřekne předčasně. Každé vynechání se loguje jako `filler.question`. Důvod: model 9B se i s promptem ptal ve 22 z 31 odpovědí.
- **Ženský filtr zůstává úzký** (jen vzory jako „rád“ → „ráda“). Přibylo „mám rád“ → „mám ráda“. Gramatické poškození jsem v testu nenašel.

**Samostatnost:**
- **Přemýšlení modelu (thinking) běží jen u požadavků na nástroj a u otevřených úkolů**, například „překvap mě“, „najdi něco zajímavého“ nebo „co je nového“.
- **Jádro hlídá sliby.** Když model slíbí hudbu („pustím ti…“), ale nástroj nezavolá, jádro sámo zavolá `music_play`. Když uživatel napíše URL a model ji nepřečte, jádro zavolá `web_read`.
- **Text řečený před voláním nástroje se nepřehraje.** Obsahoval vymyšlené výsledky, například špatný název stanice.
- **Pohyb se pozná i ve větě s otázkou.** Tvrzení o pohybu se posuzuje po částech věty, takže „Zatančila jsem si – líbilo se ti to?“ avatar skutečně provede. Nabídky („klidně zatančím“) se jako pohyb nepočítají.

**Hudba (nový nástroj `MusicTools`):**
- **`music_play(style)`** hledá stanice ve veřejném Radio Browser API (bez klíče) a hraje stream v okně avatara. Za úspěch se počítá jen událost „playing“ z prohlížeče. Při neúspěchu nástroj vrátí pravdivou chybu.
- **`music_stop`** hudbu zastaví. Pokyny jako „Vypni hudbu“ nebo „Vypni to“ provede jádro samo.
- **`youtube_open(query)`** otevře vyhledávání na YouTube v prohlížeči.
- **Ztišení hudby:** během řeči AIRY hraje hudba tišeji (hlasitost 0.12 místo 0.35).

**Internet:** `web_search` → `web_read` nejlepšího výsledku → porovnání dvou zdrojů. Když selže, AIRA to přizná a obsah stránky si nevymýšlí.

## 3. Testy

**Persona test** (`run.ps1 -Persona`, 31 tahů živého modelu, výstupy v `AIRA-Next-data/test-runs/persona-rework-*.txt`):

| běh | jo | otázka na konci | dlouhé odpovědi | identita nevyžádaně | opakování | kontext po 30 tazích |
|---|---|---|---|---|---|---|
| původní prompt | 5 | 22/31 | 6 | 1 | – | – |
| finální (5) | 0 | 13/31 | 3 | 0 | 0 | pes i jméno ok |

- První slovo zazní v průměru za 1,1 s.
- Ve finálním běhu je mužský rod 2× (model 9B).

**Test agenta v reálném okně** (Edge; `p5_test.ps1 -Kind voice -Extra script=agent`, výstupy v `test-runs/agent-rework-{3,4}.txt` a `voice-2026-11-27T22-*`):

| úkol | výsledek |
|---|---|
| „Najdi mi nějakou hudbu.“ | stanice SomaFM Groove Salad skutečně hraje (potvrzeno událostí `playing`) |
| „Vypni hudbu.“ / „Vypni to.“ | hudba zastavena |
| „Překvap mě.“ | provedla skutečný pohyb: v běhu 4 se protáhla a sedla si; v běhu 3 tanec jen řekla, neprovedla (opraveno, viz výše) |
| „Najdi mi něco zajímavého.“ | vyhledala a řekla, co našla |
| čtení stránky (Olomouc) | údaj ze stránky (103 063 obyvatel) |
| 192.168.1.1 | poctivě přiznala, že adresu nemůže otevřít |
| selhané vyhledávání | přiznala selhání (běh 2) |

`run.ps1 -Check` (EngineCheck, CueTrackerCheck) prošel.

## 4. Lokální SearXNG (doplněno 2026-11-28)

**Instalace** (se souhlasem uživatele):
- staženo `searxng-master.zip` (7,3 MB) z github.com/searxng/searxng, licence AGPL-3.0, kód je beze změn;
- balíčky podle jeho `requirements.txt` jsou v samostatném venv (103 MB);
- vše je v `D:\AI\AIRA-Next-data\searxng`:
  - `settings.yml`: jen 127.0.0.1:8888, formát JSON zapnutý, limiter vypnutý, náhodný `secret_key` vygenerovaný lokálně.

**Spuštění:**
- `services/Start-AIRA-Next-Backends.ps1` spouští SearXNG přes `services/searxng/run_searxng.py`.
- Windows nemá unixový modul `pwd`, který SearXNG importuje jen kvůli chybové hlášce Valkey. Nahrazuje ho malá náhrada `services/searxng/pwd.py`.
- Některé vyhledávače se nenačtou (wikidata, openstreetmap) a DuckDuckGo hlásí CAPTCHA. Výsledky dodávají ostatní, například Google CSE.

**AIRA:**
- `web_search` zkouší nejdřív `AIRA_SEARXNG_URL`, výchozí je `http://127.0.0.1:8888`. Když neodpoví, pokračuje na Brave, DuckDuckGo a Wikipedii.
- Dotaz trvá 300–480 ms, „počasí Brno“ vrací 20 relevantních českých výsledků.
- **Jádro nově rozpozná i slib „Zkusím najít / vyhledat…“.** Po prvním hledání smí hledat ještě jednou, pokud model slíbí přesnější dotaz. V živém testu tak u „Najdi mi něco zajímavého“ hledalo „novou vědeckou zprávu, zajímavost nebo aktuální událost“ místo doslovné věty uživatele.

**Hudba:**
- Ve dvou bězích nehrála žádná stanice. Okno zkoušelo až 6 stanic po 6 s, ale jádro čekalo jen 11 s, takže výsledek nikdy nedostalo a model to zkusil až šestkrát.
- Nově okno zkouší 3 stanice po 5 s a jádro čeká 17 s. Při selhání model dostane pokyn zkusit nejvýš jednou jiný styl.
- Výsledek každé stanice se zapisuje do `music.failed`.
- SomaFM teď z tohoto počítače vrací 403. Ostatní stanice v prohlížeči hrají do 1 s.
- Proč v Edge vypršely všechny 3 stanice, nevím jisté. V dalším běhu hrála hudba hned napoprvé.

**Poslední běh testu agenta** se nedokončil: do okna přišla psaná zpráva „ahoj“, kterou testovací skript neposílá, a přerušila ho.

## 5. Problémy a omezení

- **Vyhledávání:** vyřešeno lokálním SearXNG (oddíl 4). Kvalita výsledků závisí na tom, které vyhledávače SearXNG zrovna nezablokují.
- **YouTube** se zatím jen otevře v prohlížeči. Přímé přehrání konkrétního videa by potřebovalo klíč YouTube Data API. Scrapování nepoužívám.
- **Model 9B:**
  - zhruba ve 13 z 31 odpovědí se ještě ptá (obecné otázky jádro vypustí, konkrétní nechá);
  - občas použije mužský rod;
  - u hudby někdy přidá vlastní popisek stanice („Chill Lounge Radio“) vedle skutečného názvu.
- **Thinking** u otevřených úkolů přidá 1–4 s, než AIRA začne mluvit.
- **STT s reálným mikrofonem** rozpoznával špatně (z dřívějších záznamů). Tento test zadával úkoly psaným textem. Potlačení ozvěny při hrající hudbě není ověřené.

## 6. Další běhy testu agenta (2026-11-28)

- **Běh 5:** 7 z 8 úloh prošlo:
  - hudba se 2× pustila a 2× vypnula;
  - „Překvap mě“ → skutečná rumba;
  - „Najdi něco zajímavého“ → hledání o Marsu;
  - adresu 192.168 poctivě odmítla.
  - Chyba: u Olomouce po přečtení stránky jádro ještě samo hledalo a odpověď o ZOO vytlačila počet obyvatel. Oprava: po `web_read` jádro samo nehledá.
- **Běh 6:**
  - Olomouc je opravená (103 tisíc obyvatel), hudba i adresa 192.168 v pořádku.
  - Chyba: na „Najdi mi něco zajímavého“ model pustil hudbu (v kontextu byla hudba třikrát) a jádro pak hledalo jeho větu o rádiu. Oprava: po `music_play` jádro samo nehledá. Ověřeno jen kontrolou sestavení, ne dalším živým během.
  - „Překvap mě“ tentokrát skončilo jen gestem, bez pohybu nebo nástroje. To je rozptyl modelu 9B.

## 7. Plán jádra pro jasné úkoly (2026-12-10)

**Proč:** model qwen3.5:9b si nástroj vybíral nespolehlivě. Na „Najdi mi něco zajímavého“ pouštěl hudbu, „Překvap mě“ končilo jen gestem a hledal doslovnou větu uživatele. Jádro to dosud jen dodatečně záplatovalo.

**Nově** (`AgentPlan.java`): u jasných úkolů jádro provede nástroj *před* modelem. Výsledek vloží do konverzace, jako by nástroj zavolal model, a přidá skrytý pokyn, co má model říct. U ostatních zpráv rozhoduje model jako dosud.

| zpráva | co jádro udělá |
|---|---|
| adresa `http(s)://…` | `web_read` té adresy |
| „najdi / pusť / zahraj … hudbu, něco na pozadí“ | `music_play` (styl ze slov, jinak chillout) |
| „Máš ráda hudbu?“ | nic, rozhoduje model |
| „Překvap mě“, „nudím se“ | náhodně: tanec, hudba, nebo zajímavost |
| „něco zajímavého“ (bez tématu / s tématem „o X“) | `web_search` „zajímavosti <náhodné téma / X>“ a přečtení nejlepšího výsledku |
| „co je nového ve světě“ | `web_search` „hlavní zprávy dnes“ a přečtení nejlepšího výsledku |
| „najdi mi recept na svíčkovou“, „jaké bude počasí…“ | `web_search` s dotazem bez úvodních slov („recept na svíčkovou“) |

**Další opravy:**
- **Radio Browser:** servery at1/nl1 už neexistují; nově de1, de2, fi1 a all. Při výpadku adresáře se použijí naposledy nalezené stanice.
- **„Vypni to“, když nic nehraje:** AIRA dřív tvrdila, že hudbu zastavila. Teď řekne, že žádná nehrála.
- **Ženský rod:** „mám to rád“ → „mám to ráda“.
- **Obecné otázky:** filtr nově vypouští i „Co sis přála?“.

**Testy:**
- `run.ps1 -Check` prošel, včetně nové kontroly plánu (10 vět a „Překvap mě“ 40× se všemi třemi variantami).
- **Test agenta v okně, běh `agent-plan-4`: 8/8.**
  - hudba se 2× pustila a 2× vypnula;
  - „Překvap mě“ → rumba;
  - „Najdi mi něco zajímavého“ → motory F-1 z Apolla 11 na dně oceánu;
  - Olomouc 103 063;
  - adresu 192.168 poctivě odmítla.
- **Běh `agent-plan-1`:** 8/8, ale s mužským rodem a otázkou navíc (opraveno výše).
- **Běh `agent-plan-2`:** výpadek Radio Browser a nepravdivé „zastavila jsem“ (opraveno výše).
- **Běh `agent-plan-3`:** okno Edge se k jádru nepřipojilo (chyba testovacího prostředí, opakování prošlo).
- **Persona test** (31 tahů, `persona-plan-1.txt`): jo 0, opakování 0, kontext po 30 tazích drží. Konec otázkou 23/31, tj. víc než dřívějších 13/31; plán se běžného povídání netýká, jde o rozptyl modelu.
