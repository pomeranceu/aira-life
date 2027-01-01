package cz.aira.next.p5;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.ai.api.AiTypes.ToolSpec;

/**
 * AIRA's body as the core knows it. The character window reports what the body can do
 * ({@code avatar.capabilities}), what it is doing and in which position it is ({@code avatar.state}), and
 * for every command whether the animation really started and finished ({@code avatar.event}).
 * <ul>
 *   <li>{@code avatar_action} tool: a structured command ({@code avatar.command {id, action}}); the window checks
 *       it can do it now and answers at once ({@code avatar.result}: will start with the next sentence, duration,
 *       or why not), then reports {@code started} (the animation system is playing it) and {@code finished}.</li>
 *   <li>The body state goes into every prompt ("you are sitting", "you are dancing").</li>
 *   <li>A command that was accepted but never started within a few seconds is recorded and told to the model in
 *       the next turn, so it cannot keep claiming it happened.</li>
 * </ul>
 */
public final class AvatarBridge {
    public static final String TOOL = "avatar_action";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final long RESULT_TIMEOUT_MS = 2500;
    private static final long START_TIMEOUT_MS = 6000;

    /** One longer action: id for the model, Czech description. */
    public record Action(String id, String description) { }

    /** Something the body really did (or failed to do), for the log and the store. */
    public interface Events { void event(Map<String, Object> event); }

    private volatile List<Action> actions = List.of();
    private volatile Set<String> gestures = Set.of();
    private volatile Set<String> emotions = Set.of("neutral", "happy", "sad", "confused", "surprised");
    private volatile boolean connected;
    private volatile String posture = "standing"; // standing | sitting | relaxed
    private volatile String running = "";        // action being played now
    private volatile String situation = "";
    private volatile String around = ""; // what the user does with her figure: her settings are open, a new character
    private volatile String look = "";
    private volatile java.awt.Point spot; // the middle of her figure on the desktop, null = not known
    private final Map<Long, CompletableFuture<JsonNode>> pending = new ConcurrentHashMap<>();
    private final Map<Long, String> awaitingStart = new ConcurrentHashMap<>();
    private final Map<Long, CompletableFuture<JsonNode>> startedFutures = new ConcurrentHashMap<>();
    private static final long START_WAIT_MS = 6000;
    private final List<String> notes = new ArrayList<>();
    private final AtomicLong ids = new AtomicLong();
    private final Consumer<Map<String, Object>> send;
    private volatile Events events = e -> { };
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "aira-avatar");
        t.setDaemon(true);
        return t;
    });

    public AvatarBridge(Consumer<Map<String, Object>> send) { this.send = send; }

    public void setEvents(Events events) { this.events = events; }

    /** {@code avatar.capabilities} from the window: {actions:[{id,description}], gestures:[..], emotions:[..]}. */
    public void capabilities(JsonNode m) {
        List<Action> list = new ArrayList<>();
        for (JsonNode a : m.path("actions")) list.add(new Action(a.path("id").asText(), a.path("description").asText()));
        Set<String> g = new LinkedHashSet<>();
        for (JsonNode x : m.path("gestures")) g.add(x.asText());
        Set<String> e = new LinkedHashSet<>();
        for (JsonNode x : m.path("emotions")) e.add(x.asText());
        actions = List.copyOf(list);
        gestures = Set.copyOf(g);
        if (!e.isEmpty()) emotions = Set.copyOf(e);
        connected = true;
    }

    public void disconnected() {
        connected = false;
        situation = "";
        around = "";
        spot = null;
        pending.values().forEach(f -> f.complete(null));
        pending.clear();
    }

    public boolean available() { return connected && !actions.isEmpty(); }

    public List<String> actionIds() { return connected ? actions.stream().map(Action::id).toList() : List.of(); }

    public Set<String> gestures() { return gestures; }

    public Set<String> emotions() { return emotions; }

    /** A longer action the body has now (not a co-speech gesture). */
    public boolean hasAction(String id) { return connected && actions.stream().anyMatch(a -> a.id().equals(id)); }

    public String posture() { return posture; }

    /** For the end of the prompt, in the language she speaks; "" = nothing special. */
    public String situation() { return around.isEmpty() || situation.isEmpty() ? situation + around : situation + " " + around; }

    /** How her figure looks, in English; "" = not known. */
    String look() { return look; }

    java.awt.Point spot() { return spot; }

    /** {@code avatar.state} from the window: {posture, action} or {situation} = what the user is doing to her, "" = nothing, or {look, around, x, y}. */
    public void state(JsonNode m) {
        posture = m.path("posture").asText(posture);
        running = m.path("action").asText(running);
        situation = m.path("situation").asText(situation);
        around = m.path("around").asText(around);
        look = m.path("look").asText(look);
        if (m.has("x")) spot = new java.awt.Point(m.path("x").asInt(), m.path("y").asInt());
    }

    /** {@code avatar.event} from the window: {id, action, phase: started | finished | failed, detail}. */
    public void event(JsonNode m) {
        long id = m.path("id").asLong();
        String phase = m.path("phase").asText();
        if (!phase.equals("finished")) awaitingStart.remove(id);
        CompletableFuture<JsonNode> waiting = startedFutures.get(id);
        if (waiting != null && !phase.equals("finished")) waiting.complete(m);
        if (phase.equals("failed")) {
            synchronized (notes) {
                notes.add("Akce „" + m.path("action").asText() + "“ se nakonec neprovedla (" + m.path("detail").asText("neznámý důvod")
                        + "). Netvrď, že jsi ji udělala.");
            }
        }
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("kind", "avatar." + phase);
        e.put("id", id);
        e.put("action", m.path("action").asText());
        e.put("clip", m.path("clip").asText(""));
        e.put("detail", m.path("detail").asText(""));
        events.event(e);
    }

    /** Notes for the next prompt (actions that did not happen); each is told once. */
    public List<String> takeNotes() {
        synchronized (notes) {
            List<String> out = List.copyOf(notes);
            notes.clear();
            return out;
        }
    }

    /** The tool offered to the model (enum = what the body can really do now). */
    public ToolSpec toolSpec() { return toolSpec(false); }

    /** {@code brief} = only the names, which are plain English: the small model reads the long list again with every message. */
    ToolSpec toolSpec(boolean brief) {
        ObjectNode schema = JSON.createObjectNode();
        schema.put("type", "object");
        ObjectNode props = schema.putObject("properties");
        ObjectNode action = props.putObject("action");
        action.put("type", "string");
        ArrayNode values = action.putArray("enum");
        StringBuilder desc = new StringBuilder("Pohyb: ");
        for (Action a : actions) {
            values.add(a.id());
            if (!brief) desc.append(a.id()).append(" = ").append(a.description()).append("; ");
        }
        action.put("description", desc.toString());
        schema.putArray("required").add("action");
        return new ToolSpec(TOOL, "Pohneš svým tělem: provedeš delší pohyb, například tanec, sednout si, vstát nebo se protáhnout. "
                + "Pohyb začne s tvou příští větou. Vrátí, zda opravdu proběhne a jak dlouho trvá.", schema);
    }

    /** Body block for the system prompt: what it can do and what it is doing now. */
    public String promptText(boolean english) {
        if (!english) return promptText();
        if (!connected) return "- Your body is not on the screen now, so you cannot move.";
        return "- Movements you can do (tool avatar_action): " + String.join(", ", actions.stream().map(Action::id).toList())
                + ".\n- Gestures inside a sentence: [[action:" + String.join("]] [[action:", gestures) + "]]\n- Expressions: [[emotion:"
                + String.join("]] [[emotion:", emotions) + "]]";
    }

    public String promptText() {
        if (!connected) {
            return "- Tvoje tělo teď není na obrazovce (okno je zavřené), takže se teď hýbat nemůžeš. Když tě o pohyb někdo požádá, "
                    + "řekni to.";
        }
        // Only what does not change from turn to turn: the model server keeps the processed prompt prefix, so a
        // changing line here (the posture) made it reprocess everything after it. The state is in stateText().
        StringBuilder out = new StringBuilder("- Pohyby, které umíš (nástroj avatar_action): ");
        for (Action a : actions) out.append(a.id()).append(" (").append(a.description()).append("), ");
        out.setLength(out.length() - 2);
        out.append(".\n- Když sedíš a máš tančit, nejdřív se sama postavíš; nic dalšího k tomu nepotřebuješ.");
        out.append("\n- Gesta do věty: ");
        for (String g : gestures) out.append("[[action:").append(g).append("]] ");
        out.append("\n- Výrazy: ");
        for (String e : emotions) out.append("[[emotion:").append(e).append("]] ");
        return out.toString().trim();
    }

    /** Where the body is and what it does now, for the end of the prompt ("" when the window is closed). */
    public String stateText(boolean english) {
        if (!connected) return "";
        if (english) return "Your body is now " + switch (posture) {
            case "sitting" -> "sitting";
            case "lying" -> "lying curled up on its side";
            case "tummy" -> "lying on its tummy";
            case "hugging" -> "sitting on the floor, hugging its knees";
            case "kneeling" -> "kneeling";
            case "crossed" -> "sitting cross-legged on the floor";
            case "oneknee" -> "sitting on the floor, hugging one knee";
            case "elbows" -> "sitting on the floor with its elbows on its knees and its face in its hands";
            case "leanback" -> "sitting on the floor, leaning back on its hands";
            case "wall" -> "leaning with its back against a wall, arms folded";
            default -> "standing";
        } + (running.isEmpty() ? "." : " and doing: " + running + ".");
        String where = switch (posture) {
            case "sitting" -> "sedíš";
            case "lying" -> "ležíš schoulená na boku";
            case "tummy" -> "ležíš na bříšku";
            case "hugging" -> "sedíš na zemi a objímáš si kolena";
            case "kneeling" -> "klečíš";
            case "crossed" -> "sedíš na zemi v tureckém sedu";
            case "oneknee" -> "sedíš na zemi a objímáš si jedno koleno";
            case "elbows" -> "sedíš na zemi s lokty na kolenou a hlavou v dlaních";
            case "leanback" -> "sedíš na zemi opřená dozadu o ruce";
            case "wall" -> "opíráš se zády o zeď se založenýma rukama";
            case "relaxed" -> "stojíš uvolněně s rukou v bok";
            default -> "stojíš";
        };
        return "Teď " + where + (running.isEmpty() ? "." : " a právě děláš: " + running + ".");
    }

    /**
     * Sends a structured command to the window and waits for its answer (max 2.5 s). The window starts it with
     * the next sentence that is heard (or at once when nothing follows) and reports when it really started.
     */
    public Result execute(JsonNode arguments) { return execute(arguments, false); }

    /**
     * {@code now}: the window starts the movement at once (standing up first when she sits) and this waits until
     * the animation system confirms it is playing; only then is the model told she is doing it. Used for a
     * movement the user commanded, before the model answers. Otherwise it starts with her next sentence.
     */
    public Result execute(JsonNode arguments, boolean now) { return execute(arguments, now, null, 0, 0); }

    /** {@code with}: the sentence she says it in (null = her next one) and {@code at} = where in it (0..1); without that sentence it starts after {@code waitMs}. */
    public Result execute(JsonNode arguments, boolean now, String with, double at, long waitMs) {
        String action = arguments == null ? "" : arguments.path("action").asText("");
        if (!connected) return new Result(false, action, "Tvoje tělo teď není na obrazovce, pohyb se neprovedl.", 0);
        if (actions.stream().noneMatch(a -> a.id().equals(action))) {
            return new Result(false, action, "Pohyb „" + action + "“ neumíš. Umíš: "
                    + String.join(", ", actions.stream().map(Action::id).toList()) + ".", 0);
        }
        long id = ids.incrementAndGet();
        CompletableFuture<JsonNode> answer = new CompletableFuture<>();
        pending.put(id, answer);
        Map<String, Object> cmd = new LinkedHashMap<>();
        cmd.put("type", "avatar.command");
        cmd.put("id", id);
        cmd.put("action", action);
        cmd.put("now", now);
        if (with != null) {
            cmd.put("with", with);
            cmd.put("at", at);
        }
        if (waitMs > 0) cmd.put("wait", waitMs);
        CompletableFuture<JsonNode> started = new CompletableFuture<>();
        if (now) startedFutures.put(id, started);
        send.accept(cmd);
        try {
            JsonNode r = answer.get(RESULT_TIMEOUT_MS, TimeUnit.MILLISECONDS);
            if (r == null) return new Result(false, action, "Okno s tvým tělem se zavřelo, pohyb se neprovedl.", 0);
            boolean ok = r.path("ok").asBoolean(false);
            double seconds = r.path("durationS").asDouble(0);
            if (ok && seconds > 0 && now) {
                // Standing up first can take ~3 s; the dance itself starts two frames after it is asked to.
                JsonNode s = started.completeOnTimeout(null, START_WAIT_MS, TimeUnit.MILLISECONDS).get();
                if (s == null || !"started".equals(s.path("phase").asText())) {
                    String why = s == null ? "tělo nepotvrdilo začátek do " + START_WAIT_MS / 1000 + " s" : s.path("detail").asText("nespustil se");
                    return new Result(false, action, "Pohyb „" + action + "“ se nespustil (" + why + ").", 0);
                }
                return new Result(true, action, "Pohyb „" + action + "“ právě běží, tělo potvrdilo začátek (asi "
                        + Math.round(seconds) + " s).", seconds);
            }
            if (ok && seconds > 0) watchStart(id, action, seconds, waitMs); // 0 s = nothing to do ("already sitting")
            String msg = ok ? (r.path("message").asText("").isEmpty()
                    ? "Pohyb „" + action + "“ začíná s tvou příští větou" + (seconds > 0 ? String.format(" a trvá asi %.0f s", seconds) : "")
                            + ". Krátce a přirozeně ho okomentuj."
                    : "Pohyb „" + action + "“: " + r.path("message").asText() + ".")
                    : "Pohyb „" + action + "“ se neprovedl: " + r.path("message").asText("neznámý důvod") + ".";
            return new Result(ok, action, msg, seconds);
        } catch (Exception e) {
            return new Result(false, action, "Tělo neodpovědělo včas, pohyb se neprovedl.", 0);
        } finally {
            pending.remove(id);
            startedFutures.remove(id);
        }
    }

    /**
     * No "started" from the window within a few seconds = it did not happen; recorded and told next turn. A movement
     * waits in the window's queue behind earlier ones (relax after a 10 s sit-down), so their time counts too.
     */
    private void watchStart(long id, String action, double seconds, long waitMs) {
        long queuedMs = awaitingStart.size() > 0 ? Math.round(queuedSeconds * 1000) : 0;
        queuedSeconds = (awaitingStart.isEmpty() ? 0 : queuedSeconds) + seconds;
        awaitingStart.put(id, action);
        timer.schedule(() -> {
            if (awaitingStart.remove(id) == null) return;
            synchronized (notes) { notes.add("Pohyb „" + action + "“ se nakonec nespustil. Netvrď, že jsi ho udělala."); }
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("kind", "avatar.not_started");
            e.put("id", id);
            e.put("action", action);
            events.event(e);
        }, START_TIMEOUT_MS + queuedMs + waitMs, TimeUnit.MILLISECONDS);
    }

    private volatile double queuedSeconds;

    /** {@code avatar.result} from the window. */
    public void result(JsonNode m) {
        CompletableFuture<JsonNode> f = pending.get(m.path("id").asLong());
        if (f != null) f.complete(m);
    }

    // ---- what the reply says she does --------------------------------------------------------------------

    // First-person statements of doing a movement right now ("sednu si", "tak jsem si sedla", "zatančím"). The
    // plain present ("sedím", "tančím") also describes what she can do in general ("…tančím, sedím si, bavím se
    // s tebou" when asked what she is) and counts only when the user asked for that movement (presentAsked).
    private static final Map<String, Pattern> CLAIMS = Map.of(
            "sit_down", Pattern.compile("\\b(sednu si(?! (?:na zem )?(?:do tureck|po tureck))|sedám si|sedla jsem si|posadím se|posadila jsem se|jsem si sedla)\\b"),
            "stand_up", Pattern.compile("\\b(vstanu|vstávám|vstala jsem|postavím se|stoupnu si)\\b"),
            "dance", Pattern.compile("\\b(zatančím|zatancuju|zatančila jsem|tak tančím|začnu tančit|začínám tančit|už tančím|teď tančím"
                    + "|teď už tančím|pustím se do tance|(?:tančím|tancuju|tancuji) (?:ti|pro tebe)|ukážu(?: ti)?(?: [\\p{L}]+){0,2} tan|předvedu(?: ti)?(?: [\\p{L}]+){0,2} tan)"
                    + "|\\b(?:i[’']ll|i will|let me|i[’']m (?:currently |now )?(?:going to|gonna|about to|doing|starting)|i am (?:currently |now )?(?:going to|about to|doing|starting))(?: [\\p{L}’'-]+){0,5} (?:dance|dancing|rumba|samba|uprock)\\b"
                    + "|\\b(?:i[’']m|i am) (?:currently |now |already )?dancing\\b|\\bwatch me dance\\b"),
            "stretch", Pattern.compile("\\b(protáhnu se|protáhla jsem se)\\b"),
            "bow", Pattern.compile("\\b(ukloním se|uklonila jsem se)\\b"),
            "celebrate", Pattern.compile("\\b(zajásám|zajásala jsem)\\b"),
            "lie_down", Pattern.compile("\\b(lehnu si|lehla jsem si|jsem si lehla|(?:i[’']ll|i will|let me|i[’']m (?:just |now )?(?:going to|gonna)) (?:just |now )?(?:lie|lay) down)\\b(?!.*(bříš|tummy|stomach|belly))"),
            "lie_on_tummy", Pattern.compile("\\b(lehnu si na bříš\\p{L}*|(?:i[’']ll|i will|let me|i[’']m (?:just |now )?(?:going to|gonna)) (?:just |now )?(?:lie|lay) (?:down )?on my (?:tummy|stomach|belly))\\b"),
            "hug_knees", Pattern.compile("\\b(obejmu si kolena|(?:i[’']ll|i will|let me|i[’']m (?:just |now )?(?:going to|gonna)) (?:just |now )?hug my knees)\\b"),
            "kneel", Pattern.compile("\\b(kleknu si|klekla jsem si|(?:i[’']ll|i will|let me|i[’']m (?:just |now )?(?:going to|gonna)) (?:just |now )?kneel)\\b"));
    // The same for the short ones: "I'll just give you my best little hop", "watch me spin", "skočím ti". Without "you" and "your" as
    // the one who moves, and only right after the verb: "I'll just have to hope you don't miss a step" moves nobody.
    private static final String NOW_I = "\\b(?:i[’']ll|i will|let me|watch me|here i|i[’']m (?:just |now |already )*(?:going to|gonna|about to)?|i am (?:just |now |already )*(?:going to|about to)?) ?(?:just |now |quickly |gladly |gracefully |even )*"
            + "(?:(?:give|giving|show|showing|do|doing|take|taking|make|making|try|perform)(?: you)?(?: (?!you\\b|for\\b)[\\p{L}’'-]+){0,4} )?";
    private static final Map<String, Pattern> SHORT_CLAIMS = Map.ofEntries(
            claim("hop", "(?:hop|hopping|jump|jumping|leap)\\b(?! (?:to (?!the (?:right|left|side)\\b)|into |in |on |at ))", "(?:skočím|poskočím|vyskočím|skáču|už skáču)(?: si| ti)?"),
            claim("twirl", "(?:spin|spinning|twirl|twirling|pirouette)\\b", "(?:zatočím se|udělám (?:ti )?(?:otočku|piruetu))"),
            claim("curtsy", "curtsy\\b", "(?:udělám|vyseknu) (?:ti )?pukrle"),
            claim("stretch", "(?:stretch|stretching)\\b(?! the)", "protahuju se"),
            claim("bow", "(?:bow|bowing)\\b", "klaním se"),
            claim("yawn", "(?:yawn|yawning)\\b", "zívnu si"),
            claim("lean_in", "(?:lean|leaning) (?:in|closer)\\b", "nakloním se(?: k tobě)?"),
            claim("fix_hair", "fix(?:ing)? my hair\\b", "upravím si vlasy"),
            claim("turn_around", "turn(?:ing)? around\\b", "otočím se"),
            claim("tiptoe", "(?:stand|rise|get|standing) (?:up )?on (?:my )?(?:tiptoes?|toes)\\b", "stoupnu si na špičky"),
            claim("sit_crossed", "(?:sit|sitting) (?:down )?cross[- ]?legged\\b", "sednu si do tureckého sedu"),
            claim("lean_wall", "(?:lean|leaning) (?:back )?(?:on|against) (?:the|a|this) wall\\b", "opřu se o zeď"),
            claim("stomp", "stomp(?:ing)?(?: my (?:foot|feet))?\\b", "(?:dupnu si|dupu(?: si)? nohou)"),
            claim("beckon", "beckon(?:ing)?\\b", "kývnu na tebe prstem"),
            claim("write_notes", "(?:write|writing|jot|jotting) (?:it|that|this) down\\b", "(?:napíšu|zapíšu) si to(?: do bločku)?"),
            claim("read_book", "read(?:ing)? (?:a|my) book\\b", "(?:přečtu si|čtu si) knížku"),
            claim("sit_down", "(?:sit|sitting) down\\b(?! cross)", "sednu si(?! do tureck)"),
            claim("stand_up", "(?:stand|standing|get|getting) up\\b", "vstanu"),
            claim("walk_right", "(?:walk|walking|go|going|move|moving)(?: over| across| all the way)* to the right\\b", "(?:jdu|přejdu|půjdu) doprava"),
            claim("walk_left", "(?:walk|walking|go|going|move|moving)(?: over| across| all the way)* to the left\\b", "(?:jdu|přejdu|půjdu) doleva"),
            claim("walk_across", "(?:walk|walking|stroll|strolling) (?:across|around|over)\\b", "projdu se"));

    private static Map.Entry<String, Pattern> claim(String id, String english, String czech) {
        return Map.entry(id, Pattern.compile("(?U)" + NOW_I + english + "|\\b" + czech + "\\b"));
    }

    /** Where in a sentence (0..1) she names what she does: the body moves at that word. */
    public static double claimAt(String text) {
        String s = text.toLowerCase(java.util.Locale.ROOT);
        for (Map<String, Pattern> some : List.of(CLAIMS, SHORT_CLAIMS)) for (Pattern p : some.values()) {
            java.util.regex.Matcher m = p.matcher(s);
            if (m.find()) return Math.max(m.start(), s.lastIndexOf(' ', m.end() - 1)) / (double) Math.max(1, s.length());
        }
        return 0;
    }

    private static final Map<String, Pattern> PRESENT = Map.of(
            "hop", Pattern.compile("\\b(hop|hop hop|jump)\\b\\s*!"),
            "sit_down", Pattern.compile("\\b(sedím|už sedím)\\b"),
            "stand_up", Pattern.compile("\\b(stojím|už stojím)\\b"),
            "dance", Pattern.compile("\\b(tančím|tancuju|tancuji)\\b"),
            "stretch", Pattern.compile("\\b(protahuju se|protahuji se)\\b"),
            "bow", Pattern.compile("\\b(ukláním se)\\b"),
            "celebrate", Pattern.compile("\\b(jásám)\\b"));

    /** Like {@link #claimedAction(String)}, plus present-tense statements of a movement the user asked for. */
    public static String claimedAction(String sentence, java.util.function.Predicate<String> userAskedFor) {
        String claimed = claimedAction(sentence);
        if (claimed != null) return claimed;
        String s = sentence.toLowerCase(java.util.Locale.ROOT);
        if (isOffer(s)) return null;
        for (Map.Entry<String, Pattern> e : PRESENT.entrySet()) {
            if (userAskedFor.test(e.getKey()) && e.getValue().matcher(s).find()) return e.getKey();
        }
        return null;
    }
    private static final Pattern NOT_A_CLAIM = Pattern.compile(
            "(?U)\\?|\\b(můžu|mohu|můžeme|mohla bych|chceš|chtěl|chtěla|kdyby|kdybys|neumím|nebudu|nechci|nemůžu|nemohu|zkusím|klidně|jestli"
                    + "|stop|skip|quit|can|could|would|might|if|want|maybe|sometimes|someday|love to|like to|practi[cs]\\p{L}*"
                    + "|občas|někdy|umím|dokážu|ráda si|rád si)\\b");

    /**
     * The movement a sentence says she is doing ("Tak jsem si sedla.", "Tančím!"), or null. Offers and
     * questions ("Můžu si sednout?", "Klidně zatančím, chceš?") are not claims.
     */
    public static String claimedAction(String sentence) {
        // Judged per clause: "Zatančila jsem si hadí tanec – líbilo se ti to?" is a claim followed by a question
        // (live test 2026-11-27: the trailing "?" hid the claim and she did not dance).
        for (String clause : sentence.toLowerCase(java.util.Locale.ROOT).split("\\s[–—-]\\s|[,;:]")) {
            if (isOffer(clause)) continue;
            for (Map.Entry<String, Pattern> e : CLAIMS.entrySet()) if (e.getValue().matcher(clause).find()) return e.getKey();
            for (Map.Entry<String, Pattern> e : SHORT_CLAIMS.entrySet()) if (e.getValue().matcher(clause).find()) return e.getKey();
        }
        return null;
    }

    /** A question or an offer ("Můžu si sednout?", "klidně zatančím, chceš?"), not something she does. */
    public static boolean isOffer(String sentence) {
        return NOT_A_CLAIM.matcher(sentence.toLowerCase(java.util.Locale.ROOT)).find();
    }

    public record Result(boolean ok, String action, String message, double seconds) { }
}
