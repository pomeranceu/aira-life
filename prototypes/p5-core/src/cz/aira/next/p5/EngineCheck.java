package cz.aira.next.p5;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;

import com.fasterxml.jackson.databind.ObjectMapper;

import cz.aira.agent.approvals.ApprovalService;
import cz.aira.agent.broker.ToolBroker;
import cz.aira.ai.api.AiTypes.ChatDelta;
import cz.aira.ai.api.AiTypes.ChatMessage;
import cz.aira.ai.api.AiTypes.ChatRequest;
import cz.aira.ai.api.AiTypes.ChatResult;
import cz.aira.ai.api.AiTypes.ModelInfo;
import cz.aira.ai.api.AiTypes.ProviderHealth;
import cz.aira.ai.api.AiTypes.ToolCallRequest;
import cz.aira.ai.api.StreamingChatProvider;
import cz.aira.ai.orchestration.SpeechSink;
import cz.aira.core.AiraPaths;
import cz.aira.core.cancellation.CancellationToken;
import cz.aira.core.config.AiraConfig;
import cz.aira.core.config.AiraConfig.Keys;
import cz.aira.core.events.AiraEvent;
import cz.aira.core.events.AiraEvent.TurnSource;
import cz.aira.core.events.AiraEventBus;
import cz.aira.memory.MemoryService;
import cz.aira.memory.repository.Database;

/**
 * Self-check of the conversation logic without any service (run.ps1 -Check): stop commands, unfinished
 * utterances, sentence chunking, interruption -> history/notes, avatar tool round trip, store + export,
 * web guard and HTML text. A scripted model stands in for Ollama.
 */
public final class EngineCheck {
    private static int failures;

    private static void check(boolean ok, String what) {
        System.out.println((ok ? "ok   " : "FAIL ") + what);
        if (!ok) failures++;
    }

    /** Model stub: answers with the next scripted reply, streaming a few characters every 10 ms. */
    static final class Script implements StreamingChatProvider {
        final List<Object> replies = new CopyOnWriteArrayList<>(); // String or ToolCallRequest
        final List<ChatRequest> requests = new CopyOnWriteArrayList<>();
        @Override public String id() { return "script"; }
        @Override public ProviderHealth health() { return new ProviderHealth(true, "", "", 0); }
        @Override public List<ModelInfo> listModels() { return List.of(); }
        @Override public boolean supportsTools(String model) { return true; }
        @Override public ChatResult streamChat(ChatRequest request, Consumer<ChatDelta> onDelta, CancellationToken token) {
            requests.add(request);
            Object next = replies.isEmpty() ? "Hotovo." : replies.remove(0);
            if (next instanceof ToolCallRequest call) return new ChatResult("", List.of(call), false, 5, 5, 1);
            String text = (String) next;
            for (int i = 0; i < text.length(); i += 4) {
                if (token.isCancelled()) return new ChatResult("", List.of(), true, 5, 5, 1);
                onDelta.accept(ChatDelta.text(text.substring(i, Math.min(text.length(), i + 4))));
                try { Thread.sleep(10); } catch (InterruptedException e) { return new ChatResult("", List.of(), true, 5, 5, 1); }
            }
            return new ChatResult(text, List.of(), false, 5, 5, 1);
        }
    }

    public static void main(String[] args) throws Exception {
        // ---- utterances
        for (String s : List.of("Přestaň mluvit.", "Ticho!", "stop", "AIRO, buď zticha prosím", "Už dost.", "Počkej.")) {
            check(Utterances.isStopCommand(s), "povel k zastavení: " + s);
        }
        for (String s : List.of("Stop, co je to za píseň?", "Přestaň mluvit o počasí a řekni mi vtip.", "Ticho před bouří je jaké?")) {
            check(!Utterances.isStopCommand(s), "není povel: " + s);
        }
        for (String s : List.of("Chtěl bych vědět, jestli", "Řekni mi něco o", "Zajímalo by mě,", "A taky...", "Pověz mi, a")) {
            check(Utterances.looksUnfinished(s), "nedokončené: " + s);
        }
        for (String s : List.of("Jak se máš?", "Zatanči mi.", "Udělej to.", "Řekni mi vtip")) {
            check(!Utterances.looksUnfinished(s), "dokončené: " + s);
        }

        check(Utterances.needsTools("Zatanči mi.") && Utterances.needsTools("Jaké je dnes počasí v Brně?")
                && Utterances.needsTools("Vytvoř mi soubor nakup.txt") && !Utterances.needsTools("Jak se dneska máš?")
                && !Utterances.needsTools("Kolik je dvakrát sedm?"), "rozpoznání žádosti o nástroj/akci");
        check(Utterances.needsTools("Chtěla bych vědět, jestli zítra v Praze bude pršet."), "dotaz na počasí bez slova počasí");
        check(Utterances.asksForAction("Zatanči mi.", "dance") && Utterances.asksForAction("Sedni si.", "sit_down")
                && !Utterances.asksForAction("Udělej salto dozadu.", "stretch"), "akce ze značky jen na žádost uživatele");
        check(ConversationEngine.dropGreeting("Ahoj! Historie Prahy je dlouhá.").equals("Historie Prahy je dlouhá.")
                && ConversationEngine.dropGreeting("Ahoj znovu, tak co dál?").equals("Tak co dál?")
                && ConversationEngine.dropGreeting("Ahojky jsou fajn.").equals("Ahojky jsou fajn."), "opakovaný pozdrav se vynechá");

        // ---- chunker
        String longSentence = "Dnes ráno bylo v Praze zataženo a mlhavo, odpoledne se ale vyjasnilo, teploty vystoupaly až na "
                + "osmnáct stupňů a večer se očekává slabý vítr ze severozápadu, který přinese ochlazení.";
        List<String> parts = SpeechChunker.split(longSentence);
        check(parts.stream().allMatch(p -> p.length() <= SpeechChunker.MAX_CHARS) && parts.size() >= 2,
                "dlouhá věta rozdělena: " + parts.size() + " části, max " + parts.stream().mapToInt(String::length).max().orElse(0));
        check(String.join(" ", parts).equals(longSentence), "dělení nic neztratí");
        check(SpeechChunker.split("Krátká věta.").size() == 1, "krátká věta zůstane celá");
        List<String> dash = SpeechChunker.split("Začínáme tím, že si nejdřív v klidu připravíme kvásek z mouky a vody – obvykle smícháme "
                + "polovinu včerejšího těsta s novou moukou.");
        check(dash.stream().noneMatch(p -> p.startsWith("–")), "část nezačíná pomlčkou: " + dash);

        // ---- engine with a scripted model
        Path home = Files.createTempDirectory("aira-check");
        AiraConfig config = AiraConfig.load(new AiraPaths(home).configFile());
        config.set(Keys.OLLAMA_MODEL, "script");
        AiraEventBus bus = new AiraEventBus();
        MemoryService memory = new MemoryService(Database.openInMemory(), config, bus);
        ToolBroker broker = new ToolBroker(new ApprovalService(), memory.audit(), () -> true);
        List<Map<String, Object>> sent = new CopyOnWriteArrayList<>();
        AvatarBridge[] bridge = new AvatarBridge[1];
        bridge[0] = new AvatarBridge(msg -> {
            sent.add(msg);
            if ("avatar.command".equals(msg.get("type"))) {
                // The window answers at once: the action is scheduled with the next heard sentence.
                new Thread(() -> bridge[0].result(new ObjectMapper().valueToTree(Map.of("id", msg.get("id"), "ok", true, "durationS", 8.5)))).start();
            }
        });
        bridge[0].capabilities(new ObjectMapper().readTree("""
                {"actions":[{"id":"dance","description":"zatančí"},{"id":"sit_down","description":"sedne si"}],
                 "gestures":["nod","wave","point"],"emotions":["happy","neutral"]}"""));
        Script model = new Script();
        ConversationStore store = new ConversationStore(home.resolve("c.db"));
        Path prompt = Path.of("prompts/aira-system.cs.txt");
        ConversationEngine engine = new ConversationEngine(config, bus, model, broker, bridge[0], store, prompt, sent::add);
        List<String> spoken = new CopyOnWriteArrayList<>();
        long[] seq = {0};
        String[] currentTurn = {""};

        engine.setSpeechSink(new SpeechSink() {
            @Override public boolean isActive() { return true; }
            @Override public void speak(String turnId, String sentence) {
                currentTurn[0] = turnId;
                spoken.add(sentence);
                engine.onAnnounced(++seq[0], sentence, "pocket");
            }
            @Override public void endTurn(String turnId) { }
            @Override public void stop() {
                // Like SpeechOutputController: "interrupted" only for a turn whose speech is still playing.
                String playing = currentTurn[0];
                currentTurn[0] = "";
                if (!playing.isEmpty()) bus.publish(new AiraEvent.SpeechFinished(playing, true));
            }
        });

        // 1) normal turn
        model.replies.add("[[emotion:happy]] Ahoj, ráda tě slyším. [[action:nod]] Co dnes potřebuješ?");
        engine.submit("Ahoj AIRO", TurnSource.TEXT);
        waitIdle(engine, 3000);
        check(engine.historySnapshot().size() == 2 && engine.historySnapshot().get(1).contains("Co dnes potřebuješ"), "běžný tah v historii");
        check(model.requests.get(0).messages().get(0).content().contains("Rozhovor právě začíná"), "první tah: začátek rozhovoru");
        check(model.requests.get(0).messages().get(0).content().contains("[[action:point]]"), "prompt zná gesta těla");
        check(model.requests.get(0).tools().stream().anyMatch(t -> t.name().equals("avatar_action")), "nástroj avatar_action nabídnut");

        currentTurn[0] = ""; // its speech ended normally
        // 2) interrupted while speaking: only the first sentence was heard
        long firstSeq = seq[0] + 1;
        model.replies.add("Fotosyntéza je proces, kterým rostliny vyrábějí cukr. Probíhá v chloroplastech. Potřebuje světlo a vodu.");
        engine.submit("Co je fotosyntéza?", TurnSource.VOICE);
        waitFor(() -> seq[0] >= firstSeq, 3000);
        engine.onHeard(firstSeq); // first sentence of this turn started playing
        Thread.sleep(50);
        engine.interrupt();
        waitIdle(engine, 3000);
        List<String> h = engine.historySnapshot();
        check(h.stream().anyMatch(x -> x.equals("USER: Co je fotosyntéza?")), "uživatelova zpráva zůstala po přerušení");
        check(h.stream().anyMatch(x -> x.startsWith("ASSISTANT: Fotosyntéza je proces") && x.endsWith("…")
                && !x.contains("chloroplastech")), "v historii jen to, co zaznělo");
        check(h.stream().anyMatch(x -> x.startsWith("NOTE: Uživatel tě přerušil")), "poznámka o přerušení pro další tah");

        // 3) the next turn carries the note and says "greeted already"
        model.replies.add("Jasně, tak jinak.");
        engine.submit("A proč je zelená?", TurnSource.VOICE);
        waitIdle(engine, 3000);
        String sys = model.requests.get(model.requests.size() - 1).messages().get(0).content();
        check(sys.contains("Uživatel tě přerušil") && sys.contains("Nezdrav znovu"), "další tah ví o přerušení a nezdraví");
        check(engine.historySnapshot().stream().noneMatch(x -> x.startsWith("NOTE:")), "poznámka použita jen jednou");

        currentTurn[0] = "";
        // 4) stop command: no model call
        int before = model.requests.size();
        engine.submit("Přestaň mluvit!", TurnSource.VOICE);
        Thread.sleep(100);
        check(model.requests.size() == before, "povel k zastavení nevolá model");
        check(sent.stream().anyMatch(m -> Boolean.TRUE.equals(m.get("stopped"))), "okno dostalo stav zastaveno");

        // 5) dance: avatar tool round trip, result goes back to the model
        model.replies.add(new ToolCallRequest("avatar_action", new ObjectMapper().readTree("{\"action\":\"dance\"}")));
        model.replies.add("[[emotion:happy]] Tak se dívej!");
        engine.submit("Zatanči mi", TurnSource.TEXT);
        waitIdle(engine, 4000);
        ChatRequest second = model.requests.get(model.requests.size() - 1);
        ChatMessage toolMsg = second.messages().get(second.messages().size() - 1);
        check(sent.stream().anyMatch(m -> "avatar.command".equals(m.get("type")) && "dance".equals(m.get("action"))), "okno dostalo avatar.command dance");
        check(toolMsg.content().contains("úspěch") && toolMsg.content().contains("9 s"), "výsledek akce vrácen modelu: " + toolMsg.content());
        model.replies.add(new ToolCallRequest("avatar_action", new ObjectMapper().readTree("{\"action\":\"backflip\"}")));
        model.replies.add("Salto zatím neumím, ale můžu zatančit.");
        engine.submit("Udělej salto", TurnSource.TEXT);
        waitIdle(engine, 4000);
        ChatRequest r2 = model.requests.get(model.requests.size() - 1);
        check(r2.messages().get(r2.messages().size() - 1).content().contains("neumí"), "neznámý pohyb: model dostane, co tělo umí");

        // 6) store
        long conv = store.conversations(5).get(0).get("id") instanceof Long l ? l : -1;
        String md = store.export(conv, "md");
        check(md.contains("Co je fotosyntéza?") && md.contains("interrupted"), "export MD obsahuje přerušený tah");
        check(store.export(conv, "json").contains("\"avatar_action\""), "export JSON obsahuje akci těla");
        check(!store.search("fotosynteza", 5).isEmpty(), "hledání bez diakritiky");
        store.insert(conv, null, "user", "text", "moje heslo je password=tajne123 a token sk-abcdefghijklmnopqrstuvwxyz123456", null, "x");
        check(!store.export(conv, "txt").contains("tajne123"), "hesla a klíče se do historie nezapíšou");

        // ---- web guard and text
        for (String bad : List.of("http://127.0.0.1:5280/", "http://localhost/", "http://192.168.1.1/", "http://10.0.0.5/",
                "http://[::1]/", "file:///C:/Windows/win.ini", "http://169.254.169.254/latest/")) {
            boolean refused;
            try {
                WebTools.checkPublic(WebTools.publicUri(bad).getHost());
                refused = false;
            } catch (Exception e) {
                refused = true;
            }
            check(refused, "web_read odmítne " + bad);
        }
        String html = "<html><head><title>T &amp; X</title><script>alert(1)</script><style>p{}</style></head>"
                + "<body><nav>menu</nav><p>Ahoj&nbsp;světe</p><p>Druhý &#x161;</p></body></html>";
        String text = WebTools.pageText(html);
        check(text.equals("T & X\nAhoj světe\nDruhý š"), "HTML na text: [" + text.replace("\n", "|") + "]");

        engine.close();
        store.close();
        System.out.println(failures == 0 ? "EngineCheck: vše v pořádku" : "EngineCheck: " + failures + " chyb");
        System.exit(failures == 0 ? 0 : 1);
    }

    private static void waitIdle(ConversationEngine engine, long ms) throws InterruptedException {
        Thread.sleep(150);
        waitFor(() -> engine.idle(), ms);
    }

    private static void waitFor(java.util.function.BooleanSupplier cond, long ms) throws InterruptedException {
        long end = System.currentTimeMillis() + ms;
        while (!cond.getAsBoolean() && System.currentTimeMillis() < end) Thread.sleep(10);
    }

}
