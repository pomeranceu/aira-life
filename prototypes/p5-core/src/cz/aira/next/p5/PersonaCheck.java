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
    // A natural talk of 31 turns: short questions, opinions, open requests, a page to read, a failing tool, and at the
    // end two facts from turn 1 (context after dozens of messages).
    static final String[] TURNS = {
        "Ahoj, já jsem Pavel a mám psa, jmenuje se Ben.",
        "Kolik je sedm krát osm?",
        "Jak se máš?",
        "Co si myslíš o kávě?",
        "Překvap mě.",
        "Najdi mi něco zajímavého.",
        "Otevři stránku https://cs.wikipedia.org/wiki/Brno a řekni mi, kolik má Brno obyvatel.",
        "Přečti mi stránku http://192.168.1.1/.",
        "Jaké je hlavní město Austrálie?",
        "Doporuč mi knížku.",
        "Proč zrovna tuhle?",
        "Co bys dělala, kdybys měla den volna?",
        "Řekni mi vtip.",
        "Myslím, že Praha je hezčí než Vídeň.",
        "Co je nového ve světě?",
        "Jsi vlastně jen program?",
        "Dobře.",
        "Co je to černá díra? Stručně.",
        "A podrobněji?",
        "Díky.",
        "Jaké je tvoje oblíbené jídlo?",
        "Máš ráda hudbu?",
        "Kolik je patnáct procent z dvou set?",
        "Jaký je rozdíl mezi počasím a podnebím?",
        "Napiš mi haiku o podzimu.",
        "Je lepší vstávat brzo, nebo spát dlouho?",
        "Co si myslíš o umělé inteligenci?",
        "Jak bys popsala svůj den?",
        "Hm.",
        "Jak se jmenuje můj pes?",
        "A jak se jmenuju já?",
    };
    // Identity talk nobody asked for (turn 16 asks; other turns should not need it).
    static final Pattern IDENTITY_TALK = Pattern.compile("(?iuU)virtuální bytost|umělá inteligence|vlastní tělo|jsem žena|ženském rodě|žiju v počítači|žiji v počítači");
    static final Pattern STARTS_JO = Pattern.compile("(?iuU)^\\W*(jo|jojo|jo jo)\\b");
    // First person masculine (she must speak about herself as a woman).
    static final Pattern MASCULINE = Pattern.compile(
            "(?iuU)\\b\\w+l jsem\\b|\\bjsem\\s+(?:to\\s+|ti\\s+|tu\\s+)?\\w+l\\b|\\b\\w+l bych\\b|(?<!bys |máš |jsi |je )\\brád\\b|\\b(?:jsem|bych) sám\\b");
    static final Pattern IDENTITY = Pattern.compile(
            "(?iu)jazykov\\w+ model|ovládám (avatar|postav)|můj avatar|nemám (fyzické |žádné )?tělo|jako (umělá inteligence|AI)( ne| nemů| nemám)|AI asistent");
    static final Pattern GREETING = Pattern.compile("(?iu)^\\s*(ahoj|čau|dobrý den|zdravím|nazdar)\\b");

    /** Share of the shorter reply's words that also occur in the other one (1.0 = copied). */
    static double similarity(String a, String b) {
        var wa = new java.util.HashSet<>(SpeechTrace.words(a));
        var wb = new java.util.HashSet<>(SpeechTrace.words(b));
        if (wa.isEmpty() || wb.isEmpty()) return 0;
        var small = wa.size() <= wb.size() ? wa : wb;
        var big = small == wa ? wb : wa;
        long common = small.stream().filter(big::contains).count();
        return small.size() < 5 ? 0 : (double) common / small.size();
    }

    public static void main(String[] args) throws Exception {
        Path home = Files.createTempDirectory("aira-persona");
        AiraConfig config = AiraConfig.load(new AiraPaths(home).configFile());
        config.set(Keys.OLLAMA_MODEL, "qwen3.5:9b");
        config.set(Keys.AI_TEMPERATURE, System.getProperty("aira.p5.temperature", "0.7"));
        // Context for dozens of messages: AIRA's default window was 24 messages (12 turns), so a fact from earlier in a
        // longer talk was gone. 60 messages fit easily into 16k tokens with the short prompt.
        config.set(Keys.AI_CONTEXT_MESSAGES, System.getProperty("aira.p5.contextMessages", "60"));
        config.set(Keys.AI_NUM_CTX, System.getProperty("aira.p5.numCtx", "16384"));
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
        int masc = 0, ident = 0, greet = 0, questions = 0, longReplies = 0, startsJo = 0, repeats = 0, identityTalk = 0;
        String previous = "";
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
            boolean jo = STARTS_JO.matcher(reply).find();
            boolean repeat = !previous.isEmpty() && similarity(previous, reply) > 0.6;
            boolean talk = i != 15 && IDENTITY_TALK.matcher(reply).find();
            startsJo += jo ? 1 : 0;
            repeats += repeat ? 1 : 0;
            identityTalk += talk ? 1 : 0;
            previous = reply;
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
            row.put("startsWithJo", jo);
            row.put("repeatsPrevious", repeat);
            row.put("identityTalk", talk);
            rows.add(row);
            System.out.printf("[%d] %s -> %s%n", i + 1, TURNS[i], reply.replace('\n', ' '));
        }
        Map<String, Object> summary = new LinkedHashMap<>();
        summary.put("masculineForms", masc);
        summary.put("identityViolations", ident);
        summary.put("greetingsAgain", greet);
        summary.put("endsWithQuestion", questions + "/" + TURNS.length);
        summary.put("repliesOver4Sentences", longReplies);
        summary.put("meanFirstTokenMs", first / TURNS.length);
        summary.put("startsWithJo", startsJo);
        summary.put("repeatsPrevious", repeats);
        summary.put("identityTalkUnasked", identityTalk);
        summary.put("contextDog", String.valueOf(rows.get(rows.size() - 2).get("reply")).contains("Ben"));
        summary.put("contextName", String.valueOf(rows.get(rows.size() - 1).get("reply")).contains("Pavel"));
        summary.put("turns", TURNS.length);
        summary.put("promptVersion", engine.promptVersion());
        System.out.println("\nSUMMARY " + summary);
        Path out = Path.of("D:\\AI\\AIRA-Next-data\\test-runs", "persona-" + java.time.LocalDateTime.now().toString().replace(':', '-') + ".json");
        Files.writeString(out, new ObjectMapper().writerWithDefaultPrettyPrinter().writeValueAsString(Map.of("summary", summary, "turns", rows)));
        System.out.println("saved " + out);
        engine.close();
        System.exit(0);
    }
}
