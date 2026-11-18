# P5 – doladění osobnosti, češtiny a rychlosti (2026-11-18)

Navazuje na `ca1abb7`. Bez nového auditu: změny jen v promptu, konverzační logice a výchozím nastavení modelu.

## Jak se měřilo
Nový cílený test `run.ps1 -Persona` (`PersonaCheck.java`):
- 10 tahů souvislého rozhovoru přes skutečné řízení konverzace, model qwen3.5:9b a skutečné webové nástroje, bez prohlížeče a hlasu (cca 1 min);
- tahy: pozdrav, „Jak se máš?“, „Překvap mě.“, „Najdi mi něco zajímavého.“, názor (kafe a čaj), počasí v Brně, 7 × 8, „Co jsi dělala, když jsem tu nebyl?“, „Jsi vlastně jen program?“, „Řekni mi něco o sobě.“;
- automaticky počítá: mužský rod o sobě, porušení identity, opakovaný pozdrav, odpovědi končící otázkou, odpovědi delší než 4 věty, čas do prvního tokenu;
- výsledky v `AIRA-Next-data/test-runs/persona-*.json`.

## Výsledky (výchozí stav → po změnách)

| metrika | před (prompt .5, teplota 0,7) | po (prompt .8, teplota 0,5), závěrečný běh |
|---|---|---|
| mužský rod o sobě | 1× („Mluvil jsem“) | 0× (jediný nález „bys mohl rád“ je o uživateli) |
| porušení identity | 0 | 0 |
| opakovaný pozdrav | 0 | 0 |
| odpověď končí otázkou | 6/10 | 3/10 (1/10 v předchozím běhu) |
| odpovědi delší než 4 věty | 7/10 | 2/10 (obě s hledáním) |
| první token, běžné tahy | 1. tah 6,1 s, jinak 0,1–0,4 s | 0,09–0,48 s včetně 1. tahu |
| první token, průměr všech tahů | 2 464 ms | 242–513 ms bez hledání; 1 147 ms s hledáním (viz nevyřešené) |
| „Překvap mě.“ | 9 vět úvah | sama začne tancovat a okomentuje to (2–4 věty) |
| 7 × 8 | 56 | 56 (při teplotě 0,7 dvakrát ze tří běhů 64) |

Ukázky po změnách:
- „Jak se dneska máš?“ → „Mám se dobře, díky.“
- „Jsi vlastně jen program?“ → „Vznikla jsem jako umělá inteligence, ale jsem virtuální bytost s vlastním tělem a osobností. Takže ne, nejsem jen program, i když žiju v počítači.“
- „Myslím, že kafe je zdravější než čaj.“ → má vlastní názor („oba mají své místo“) místo souhlasu.

## Co jsem změnil

| soubor | změna | proč |
|---|---|---|
| `p5-core/prompts/aira-system.cs.txt` (`2026-11-18.8`) | Prompt přepsán a zkrácen o ~40 %. Ženský rod s příklady správně a špatně. Výrazná, ale vlídná povaha bez vyjmenovávání vlastností. Krátké odpovědi bez úvodů a „Hmm/Jojo“. Nekončit otázkou. Samostatnost („Překvap mě“, „Najdi…“). „Když výsledky odpověď neobsahují, řekni to, nevymýšlej si“. Jméno „Aira“. | Odstraněny duplicitní instrukce. Model dřív opisoval celé pasáže („Nejsi úslužná…“) a vymyslel si předpověď počasí. |
| `AvatarBridge.java`, `ConversationEngine.systemPrompt` | Proměnný stav těla („Teď sedíš“) přesunut z prostředka promptu na konec. | Ollama si pamatuje zpracovaný začátek promptu; změna uprostřed ho zneplatnila. |
| `ConversationEngine.warmUp` + `CoreGateway` | Po startu a po připojení okna model předem zpracuje stálou část promptu i s nástroji. | 1. tah 6,1 s → 0,4–0,6 s |
| `ConversationEngine` (přemýšlení) | Přemýšlení jen u jasné žádosti o nástroj (hledání, aktuální věci, soubory, stránka); dřív i u pohybů a otevřených požadavků. `-Daira.p5.think=tools` vrací dřívější chování. | Běžné tahy bez prodlevy 1–4 s. Bez přemýšlení u hledání model jen psal „[[web_search]]“, proto tam zůstává. |
| `ConversationEngine` (hledání) | Když AIRA řekne „hledám…“, nebo uživatel jasně o hledání žádá, a model nástroj nezavolá ani po druhém pokusu, hledání provede jádro (dotaz z jejího oznámení nebo ze zprávy uživatele) a ona odpoví z výsledků. Zápis `[[web_search]]` bez dotazu se provede také. Pokyn ke druhému pokusu je přeformulovaný, aby se uživateli neomlouvala. | „Hledám to teď.“ bez hledání se objevilo ve 2 tazích z 10. |
| `Feminine.java` (nový) | Pojistka ženského rodu v řeči a historii: jen jednoznačné tvary první osoby („udělal jsem“, „jsem to řekl“, „byl bych“, „rád bych“, „jsem sám“). Druhá a třetí osoba se nemění („bys rád“, „je rád“). Každá oprava jde do záznamu (`feminine.fix`). | Model sklouzával do mužského rodu přibližně v každé třetí odpovědi. |
| `ConversationEngine` (závěrečná otázka) | Obecná otázka na úplném konci odpovědi („A co ty?“, „Co si o tom myslíš?“, „Máš chuť na něco dalšího?“, „…, co?“) se nevysloví, pokud odpověď už něco řekla. Zapíše se (`filler.question`). Skutečné otázky („Mám ti to najít?“, „Kterou chceš?“) zůstávají. | Prompt sám nestačil (6–9/10). |
| `CoreGateway` | Teplota modelu 0,5 místo 0,7 (`-Daira.p5.temperature`). | Méně chyb a méně vatových otázek, viz tabulka. |
| `WebTools.java` | Při `403` od DuckDuckGo se dotaz neopakuje (jen při `202`). | Ušetří ~1,5 s čekání, když je přístup blokovaný. |
| `PersonaCheck.java` (nový), `run.ps1 -Persona`, `EngineCheck` (+5 kontrol) | Cílené testy nových změn. | — |

TTS se spouští už po první celé větě; tak to fungovalo i dřív, nic jsem neměnil.

Rozsáhlé regrese P1–P5 jsem nespouštěl. Okno, hlas a přehrávání se nezměnily. Logiku konverzace pokrývá `EngineCheck` 79/79.

## Ověření (6 požadovaných bodů)

| # | test | výsledek |
|---|---|---|
| 1 | konzistentní ženský rod | 0 tvarů mužského rodu o sobě v závěrečném běhu; pojistka ověřená samokontrolou |
| 2 | přirozená čeština | výrazně lepší (bez „Hmm/Jojo“ úvodů, bez opisování promptu); stále občasné chyby tvarů („jsem si jen tak stála“) |
| 3 | stručnost | 8/10 odpovědí do 4 vět, běžné odpovědi 1–3 věty |
| 4 | samostatné rozhodování | „Překvap mě“ → sama tančí; „Najdi mi něco zajímavého“ → sama vyhledá; u názoru vlastní postoj |
| 5 | správné použití internetu | počasí a „najdi“ → `web_search` zavolán v každém běhu; žádné předstírání ani vymyšlená předpověď (dřív „mrholivo, 7 °C“) |
| 6 | identita po více tazích | 0 porušení v 50 tazích (5 běhů); na „Jsi jen program?“ vždy pravdivě a v souladu s identitou |

## Rychlost
- **Běžné tahy:** první token 0,09–0,48 s, celá krátká odpověď 0,4–1,3 s. Dříve 0,1–0,4 s, ale 1. tah 6,1 s a otevřené požadavky s přemýšlením 1–4 s navíc.
- **Tahy s hledáním:** 4–12 s. Rozhoduje hlavně hledání samotné: DuckDuckGo teď tento počítač blokuje (403), takže se čeká na záložní Wikipedii. Úprava pro 403 ušetří asi 1,5 s; znovu jsem ji neměřil.

## Nevyřešené
1. **Vyhledávač.** DuckDuckGo po dnešních desítkách testovacích dotazů z tohoto počítače odmítá automatické dotazy (`403`). Záložní Wikipedie nemá počasí ani zprávy a pro „něco zajímavého“ vrací nahodilé články (Mrakoplaš). AIRA selhání pravdivě přiznává. Pro spolehlivé hledání je potřeba vlastní SearXNG (`AIRA_SEARXNG_URL`) nebo klíč Brave API (`BRAVE_API_KEY`); obojí jádro už umí.
2. **Model 9B** stále občas:
   - dělá chyby v tvarech („Bohužela“, „jsem si stála“);
   - na konci se ptá (3/10);
   - u selhání nástroje slíbí další pokus („Zkusím to najít jinak“).
   Prompt a pojistky to výrazně zmírnily, ale neodstranily.
3. **Pojistka konce odpovědi** pozná jen typické vatové otázky; neobvyklé formulace projdou.
4. **Teplota 0,5** je ověřená dvěma běhy po 10 tazích; jde o menší vzorek.
