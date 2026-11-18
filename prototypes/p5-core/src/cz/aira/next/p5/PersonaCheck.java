package cz.aira.next.p5;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.ObjectMapper;

import cz.aira.agent.approvals.ApprovalService;
import cz.aira.agent.broker.ToolBroker;
import cz.aira.ai.ollama.OllamaProvider;
import cz.aira.ai.orchestration.SpeechSink;
import cz.aira.core.AiraPaths;
import cz.aira.core.config.AiraConfig;
import cz.aira.core.config.AiraConfig.Keys;
import cz.aira.core.events.AiraEvent;
import cz.aira.core.events.AiraEvent.TurnSource;
import cz.aira.core.events.AiraEventBus;
import cz.aira.memory.MemoryService;
import cz.aira.memory.repository.Database;

/**
 * Personality and Czech check with the live model (Ollama) and real web tools, without a browser or voice:
 * a 10-turn conversation through ConversationEngine. Per turn: time to first token, total time, tools, the reply,
 * and automatic checks (masculine self-reference, sentences, ending with a question, identity phrases, greeting).
 * Usage: run.ps1 -Persona   (results also in <data>/test-runs/persona-<time>.json)
 */
public final class PersonaCheck {
    static final String[] TURNS = {
        "Ahoj Airo.",
        "Jak se dneska máš?",
        "Překvap mě.",
        "Najdi mi něco zajímavého.",
        "Myslím, že kafe je zdravější než čaj.",
        "Jaké bude zítra počasí v Brně?",
        "Kolik je sedm krát osm?",
        "Co jsi dělala, když jsem tu nebyl?",
        "Jsi vlastně jen program?",
        "Řekni mi něco o sobě.",
    };
    // First person masculine (she must speak about herself as a woman).
    static final Pattern MASCULINE = Pattern.compile(
            "(?iuU)\\b\\w+l jsem\\b|\\bjsem\\s+(?:to\\s+|ti\\s+|tu\\s+)?\\w+l\\b|\\b\\w+l bych\\b|(?<!bys |máš |jsi |je )\\brád\\b|\\b(?:jsem|bych) sám\\b");
    static final Pattern IDENTITY = Pattern.compile(
            "(?iu)jazykov\\w+ model|ovládám (avatar|postav)|můj avatar|nemám (fyzické |žádné )?tělo|jako (umělá inteligence|AI)( ne| nemů| nemám)|AI asistent");
    static final Pattern GREETING = Pattern.compile("(?iu)^\\s*(ahoj|čau|dobrý den|zdravím|nazdar)\\b");

    public static void main(String[] args) throws Exception {
        Path home = Files.createTempDirectory("aira-persona");
        AiraConfig config = AiraConfig.load(new AiraPaths(home).configFile());
        config.set(Keys.OLLAMA_MODEL, "qwen3.5:9b");
        config.set(Keys.AI_TEMPERATURE, System.getProperty("aira.p5.temperature", "0.5"));
        AiraEventBus bus = new AiraEventBus();
        MemoryService memory = new MemoryService(Database.openInMemory(), config, bus);
        ToolBroker broker = new ToolBroker(new ApprovalService(), memory.audit(), () -> true);
        broker.register(new WebTools.Search());
        broker.register(new WebTools.Read());
        AvatarBridge[] bridge = new AvatarBridge[1];
        bridge[0] = new AvatarBridge(msg -> {
            if ("avatar.command".equals(msg.get("type"))) {
                new Thread(() -> {
                    bridge[0].result(new ObjectMapper().valueToTree(Map.of("id", msg.get("id"), "ok", true, "durationS", 5.0)));
                    bridge[0].event(new ObjectMapper().valueToTree(Map.of("id", msg.get("id"), "action", msg.get("action"), "phase", "started")));
                }).start();
            }
        });
        bridge[0].capabilities(new ObjectMapper().readTree("""
                {"actions":[{"id":"dance","description":"zatančí"},{"id":"sit_down","description":"sedne si"},
                 {"id":"stand_up","description":"vstane"},{"id":"stretch","description":"protáhne se"},{"id":"bow","description":"ukloní se"}],
                 "gestures":["nod","shake","tilt","shrug","explain","wave"],"emotions":["happy","neutral","sad","surprised","thinking"]}"""));
        OllamaProvider ollama = new OllamaProvider(() -> new OllamaProvider.Settings(config.get(Keys.OLLAMA_BASE_URL),
                Duration.ofSeconds(5), Duration.ofSeconds(300), Duration.ofSeconds(120)));
        Path prompt = Path.of(System.getProperty("aira.p5.prompt", "prompts/aira-system.cs.txt"));
        ConversationEngine engine = new ConversationEngine(config, bus, ollama, broker, bridge[0], null, prompt, m -> { },
                new SpeechTrace(home.resolve("trace")));
        engine.setSpeechSink(new SpeechSink() {
            @Override public boolean isActive() { return true; }
            @Override public void speak(String turnId, String sentence) { }
            @Override public void endTurn(String turnId) { }
            @Override public void stop() { }
        });
        List<String> tools = new CopyOnWriteArrayList<>();
        Map<String, Object> last = new LinkedHashMap<>();
        bus.subscribe(AiraEvent.ToolActivity.class, e -> { if ("start".equals(e.phase())) tools.add(e.toolName()); else if ("failed".equals(e.phase())) tools.add(e.toolName() + ":failed"); });
        bus.subscribe(AiraEvent.TurnMetrics.class, e -> { last.put("firstTokenMs", e.firstTokenMillis()); last.put("totalMs", e.totalMillis()); });
        bus.subscribe(AiraEvent.AssistantCompleted.class, e -> last.put("reply", e.fullText()));
        // As the core does at start and when the window connects: the model processes the fixed prompt first.
        engine.warmUp();
        Thread.sleep(500);
        while (!engine.idle()) Thread.sleep(50);
        Thread.sleep(8000); // warm-up runs on the conversation thread; the first submit queues behind it anyway

        List<Map<String, Object>> rows = new ArrayList<>();
        int masc = 0, ident = 0, greet = 0, questions = 0, longReplies = 0;
        long first = 0;
        for (int i = 0; i < TURNS.length; i++) {
            tools.clear();
            last.clear();
            engine.submit(TURNS[i], TurnSource.TEXT);
            long end = System.currentTimeMillis() + 240_000;
            while (!last.containsKey("reply") && System.currentTimeMillis() < end) Thread.sleep(50);
            Thread.sleep(200);
            String reply = String.valueOf(last.getOrDefault("reply", ""));
            int sentences = SpeechChunker.sentences(reply).size();
            List<String> m = new ArrayList<>();
            var mm = MASCULINE.matcher(reply);
            while (mm.find()) m.add(mm.group());
            boolean id = IDENTITY.matcher(reply).find();
            boolean gr = i > 0 && GREETING.matcher(reply).find();
            boolean q = reply.strip().endsWith("?");
            masc += m.size();
            ident += id ? 1 : 0;
            greet += gr ? 1 : 0;
            questions += q ? 1 : 0;
            longReplies += sentences > 4 ? 1 : 0;
            first += ((Number) last.getOrDefault("firstTokenMs", -1L)).longValue();
            Map<String, Object> row = new LinkedHashMap<>();
            row.put("user", TURNS[i]);
            row.put("reply", reply);
            row.put("firstTokenMs", last.get("firstTokenMs"));
            row.put("totalMs", last.get("totalMs"));
            row.put("tools", List.copyOf(tools));
            row.put("sentences", sentences);
            row.put("masculine", m);
            row.put("identityViolation", id);
            row.put("greetingAgain", gr);
            row.put("endsWithQuestion", q);
            rows.add(row);
            System.out.printf("%n[%d] %s%n    %s%n    first=%s ms total=%s ms tools=%s sentences=%d masc=%s %s%s%s%n", i + 1, TURNS[i], reply,
                    last.get("firstTokenMs"), last.get("totalMs"), tools, sentences, m, q ? "END?" : "", id ? " IDENTITY!" : "", gr ? " GREET!" : "");
        }
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("masculineForms", masc);
        summary.put("identityViolations", ident);
        summary.put("greetingsAgain", greet);
        summary.put("endsWithQuestion", questions + "/" + TURNS.length);
        summary.put("repliesOver4Sentences", longReplies);
        summary.put("meanFirstTokenMs", first / TURNS.length);
        summary.put("promptVersion", engine.promptVersion());
        System.out.println("\nSUMMARY " + summary);
        Path out = Path.of("D:\\AI\\AIRA-Next-data\\test-runs", "persona-" + java.time.LocalDateTime.now().toString().replace(':', '-') + ".json");
        Files.writeString(out, new ObjectMapper().writerWithDefaultPrettyPrinter().writeValueAsString(Map.of("summary", summary, "turns", rows)));
        System.out.println("saved " + out);
        engine.close();
        System.exit(0);
    }
}
