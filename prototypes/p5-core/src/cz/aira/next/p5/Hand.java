package cz.aira.next.p5;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Predicate;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import cz.aira.agent.api.Tool.ToolException;
import cz.aira.agent.api.Tool.ToolResult;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Her hand on the screen: she goes to an icon or a button and touches it (walk.js), and only then the tool does its work.
 * The hand itself never clicks anything; a place she cannot reach or a page that does not answer never stops the tool.
 */
class Hand {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final int REACH_S = 16;
    private final Path icons;
    private final Predicate<Map<String, Object>> page;
    private final Map<String, CompletableFuture<Boolean>> going = new ConcurrentHashMap<>();
    private final AtomicLong ids = new AtomicLong();
    private volatile boolean on;

    Hand(Path icons, Predicate<Map<String, Object>> page) {
        this.icons = icons;
        this.page = page;
    }

    /** The user's switch, and whether there is a body that can go anywhere. */
    void use(boolean on) { this.on = on; }

    void arrived(String id, boolean ok) {
        CompletableFuture<Boolean> f = going.remove(id);
        if (f != null) f.complete(ok);
    }

    /** Goes to the desktop icon of that name; one to click that is missing or covered by a window she pulls out as a card beside her. */
    boolean toIcon(String name, boolean click, CancellationToken token) {
        if (!on) return false;
        try {
            JsonNode icon = find(read(), name);
            if (icon != null) return to(icon, click, token);
        } catch (IOException e) {
            // the card needs no icon
        }
        return click && go(Map.of("card", name), token);
    }

    /** Goes to a place {x, y, w, h} in screen pixels; returns when she touches it. */
    boolean to(JsonNode place, boolean click, CancellationToken token) { return to(place, click, false, token); }

    /** {@code more} = she stays in the air, the next place comes right away. */
    boolean to(JsonNode place, boolean click, boolean more, CancellationToken token) {
        if (!on || !place.hasNonNull("x") || place.path("w").asInt() <= 0) return false;
        return go(Map.of("x", place.path("x").asInt() + place.path("w").asInt() / 2,
                "y", place.path("y").asInt() + place.path("h").asInt() / 2, "click", click, "more", more), token);
    }

    private boolean go(Map<String, Object> where, CancellationToken token) {
        String id = "h" + ids.incrementAndGet();
        CompletableFuture<Boolean> f = new CompletableFuture<>();
        going.put(id, f);
        if (token != null) token.onCancel(() -> arrived(id, false));
        try {
            Map<String, Object> m = new java.util.HashMap<>(where);
            m.put("type", "point");
            m.put("id", id);
            return page.test(m) && f.get(REACH_S, TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (java.util.concurrent.ExecutionException | TimeoutException e) {
            return false;
        } finally {
            going.remove(id);
        }
    }

    static JsonNode find(JsonNode icons, String name) {
        List<String> names = new ArrayList<>();
        for (JsonNode i : icons) if (i.path("seen").asBoolean()) names.add(i.path("name").asText());
        List<String> found = DesktopTools.match(names, name);
        if (found.size() != 1) return null;
        for (JsonNode i : icons) if (i.path("seen").asBoolean() && i.path("name").asText().equals(found.get(0))) return i;
        return null;
    }

    private JsonNode read() throws IOException {
        Process p = new ProcessBuilder("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", icons.toString())
                .redirectError(ProcessBuilder.Redirect.DISCARD).start();
        p.getOutputStream().close();
        p.onExit().orTimeout(4, TimeUnit.SECONDS).exceptionally(e -> { p.destroyForcibly(); return p; });
        JsonNode all = JSON.readTree(new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8));
        if (all == null || !all.isArray()) throw new IOException("ikony se nenačetly");
        return all;
    }

    /** Shows the user where something is. Never clicks. */
    final class Show extends DesktopTools.Simple {
        private final Path apps;

        Show(Path apps) {
            super("show_where", "Dojde k věci na obrazovce a ukáže na ni rukou: na ikonu na ploše, nebo na tlačítko v okně otevřené aplikace. Na nic neklikne.",
                    "what", "Název ikony na ploše, nebo tlačítka či položky v okně.");
            property("app", "string", "Název otevřené aplikace, když je ta věc v jejím okně. Pro ikonu na ploše vynech.");
            this.apps = apps;
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String what = text(a, "what");
            if (!on) return new ToolResult(false, "Chození po obrazovce je vypnuté v nastavení.");
            String app = a.path("app").asText("").trim();
            boolean there;
            if (app.isEmpty()) there = toIcon(what, false, token);
            else {
                JsonNode found = AppControl.answer(apps, JSON.createObjectNode().put("do", "find").put("app", app).put("control", what), token);
                if (!found.path("ok").asBoolean()) return new ToolResult(false, found.path("text").asText());
                there = to(found.path("at"), false, token);
            }
            return there ? ToolResult.ok("Stojíš u toho a ukazuješ na to.")
                    : new ToolResult(false, "Nedošla jsi tam: není to vidět (zakrývá to okno), nebo se teď nemůžeš hýbat.");
        }
    }
}
