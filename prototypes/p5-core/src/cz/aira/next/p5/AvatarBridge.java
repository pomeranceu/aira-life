package cz.aira.next.p5;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.ai.api.AiTypes.ToolSpec;

/**
 * AIRA's virtual body as seen by the model. The character window tells the core what the body can really do
 * ({@code avatar.capabilities}: longer actions, co-speech gestures, emotions); from that this class builds
 * <ul>
 *   <li>the {@code avatar_action} tool for longer actions (dance, sit down, stand up, stretch, …): the window
 *       executes it, synchronised with the next sentence that is heard, and answers {@code avatar.result}
 *       (started or why not, duration), which goes back to the model as the tool result;</li>
 *   <li>the whitelists of inline gestures/emotions ({@code [[action:x]]} inside a sentence) that the cue
 *       tracker accepts, so a gesture is played exactly with its sentence;</li>
 *   <li>the capability text in the system prompt.</li>
 * </ul>
 */
public final class AvatarBridge {
    public static final String TOOL = "avatar_action";
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final long RESULT_TIMEOUT_MS = 2500;

    /** One longer action: id for the model, Czech description. */
    public record Action(String id, String description) { }

    private volatile List<Action> actions = List.of();
    private volatile Set<String> gestures = Set.of();
    private volatile Set<String> emotions = Set.of("neutral", "happy", "sad", "confused", "surprised");
    private volatile boolean connected;
    private final Map<Long, CompletableFuture<JsonNode>> pending = new ConcurrentHashMap<>();
    private final AtomicLong ids = new AtomicLong();
    private final Consumer<Map<String, Object>> send;

    public AvatarBridge(Consumer<Map<String, Object>> send) { this.send = send; }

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
        pending.values().forEach(f -> f.complete(null));
        pending.clear();
    }

    public boolean available() { return connected && !actions.isEmpty(); }

    public Set<String> gestures() { return gestures; }

    /** A longer action the body has now (not a co-speech gesture). */
    public boolean hasAction(String id) { return connected && actions.stream().anyMatch(a -> a.id().equals(id)); }

    public Set<String> emotions() { return emotions; }

    /** The tool offered to the model (enum = what the body can really do now). */
    public ToolSpec toolSpec() {
        ObjectNode schema = JSON.createObjectNode();
        schema.put("type", "object");
        ObjectNode props = schema.putObject("properties");
        ObjectNode action = props.putObject("action");
        action.put("type", "string");
        ArrayNode values = action.putArray("enum");
        StringBuilder desc = new StringBuilder("Akce těla: ");
        for (Action a : actions) {
            values.add(a.id());
            desc.append(a.id()).append(" = ").append(a.description()).append("; ");
        }
        action.put("description", desc.toString());
        schema.putArray("required").add("action");
        return new ToolSpec(TOOL, "Spustí delší akci tvého virtuálního těla (postavy na obrazovce), například tanec, "
                + "sednout si, vstát nebo protáhnout se. Akce začne s tvou příští větou. Vrátí, zda běží a jak dlouho trvá.", schema);
    }

    /** Capability block for the system prompt. */
    public String promptText() {
        if (!connected) {
            return "- Postava teď není připojená (okno postavy neběží), takže pohyby a gesta se právě neprovedou. Když o ně uživatel"
                    + " požádá, řekni, že tvoje postava teď není na obrazovce.";
        }
        StringBuilder out = new StringBuilder("- Delší akce (nástroj avatar_action): ");
        for (Action a : actions) out.append(a.id()).append(" (").append(a.description()).append("), ");
        out.setLength(out.length() - 2);
        out.append(".\n- Gesta do věty: ");
        for (String g : gestures) out.append("[[action:").append(g).append("]] ");
        out.append("\n- Emoce: ");
        for (String e : emotions) out.append("[[emotion:").append(e).append("]] ");
        return out.toString().trim();
    }

    /**
     * Runs a longer action in the window and waits for its answer (max 2.5 s). The window starts it with the
     * next sentence that is heard (or at once when nothing follows). Returns the text for the model.
     */
    public Result execute(JsonNode arguments) {
        String action = arguments == null ? "" : arguments.path("action").asText("");
        if (!connected) return new Result(false, action, "Postava teď není připojená, akce se neprovedla.", 0);
        if (actions.stream().noneMatch(a -> a.id().equals(action))) {
            return new Result(false, action, "Akci „" + action + "“ tvoje tělo neumí. Umíš: "
                    + String.join(", ", actions.stream().map(Action::id).toList()) + ".", 0);
        }
        long id = ids.incrementAndGet();
        CompletableFuture<JsonNode> answer = new CompletableFuture<>();
        pending.put(id, answer);
        Map<String, Object> cmd = new LinkedHashMap<>();
        cmd.put("type", "avatar.command");
        cmd.put("id", id);
        cmd.put("action", action);
        send.accept(cmd);
        try {
            JsonNode r = answer.get(RESULT_TIMEOUT_MS, TimeUnit.MILLISECONDS);
            if (r == null) return new Result(false, action, "Postava se odpojila, akce se neprovedla.", 0);
            boolean ok = r.path("ok").asBoolean(false);
            double seconds = r.path("durationS").asDouble(0);
            String msg = ok ? "Akce „" + action + "“ běží" + (seconds > 0 ? String.format(" (asi %.0f s)", seconds) : "")
                    + ". Krátce ji okomentuj, nepopisuj ji zdlouhavě."
                    : "Akce „" + action + "“ se neprovedla: " + r.path("message").asText("neznámý důvod") + ".";
            return new Result(ok, action, msg, seconds);
        } catch (Exception e) {
            return new Result(false, action, "Postava neodpověděla včas, akce se možná neprovedla.", 0);
        } finally {
            pending.remove(id);
        }
    }

    /** {@code avatar.result} from the window. */
    public void result(JsonNode m) {
        CompletableFuture<JsonNode> f = pending.get(m.path("id").asLong());
        if (f != null) f.complete(m);
    }

    public record Result(boolean ok, String action, String message, double seconds) { }
}
