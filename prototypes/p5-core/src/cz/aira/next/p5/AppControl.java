package cz.aira.next.p5;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.agent.api.Tool;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Work inside apps that are already open; tools/apps.ps1 does it through Windows itself (UI Automation, media keys).
 * Music and looking are LOW risk. A click or a text in any app can send, buy or delete something, so those are MEDIUM:
 * the user sees the real name of the control and confirms it in AIRA's window.
 */
final class AppControl {
    private static final ObjectMapper JSON = new ObjectMapper();
    static final List<String> MEDIA = List.of("play", "pause", "next", "previous", "now", "volume_up", "volume_down", "mute");

    private AppControl() { }

    static List<Tool> tools(Path script) {
        return List.of(
                new Action(script, "spotify_play", "Pustí ve Spotify konkrétní skladbu, interpreta, album nebo playlist. Bez query pokračuje v tom, co tam bylo.",
                        Tool.RiskTier.LOW, Map.of("query", "Skladba a interpret, nebo název playlistu, jen slova k hledání.")) {
                    @Override ObjectNode request(JsonNode a) { return ask("spotify").put("query", a.path("query").asText("")); }
                },
                new Action(script, "media_control", "Ovládá, co v počítači hraje (Spotify, prohlížeč), a hlasitost počítače. now = co právě hraje.",
                        Tool.RiskTier.LOW, Map.of("action", "Jedna z hodnot: " + String.join(", ", MEDIA)), "action") {
                    @Override ObjectNode request(JsonNode a) throws ToolException {
                        String action = a.path("action").asText();
                        if (!MEDIA.contains(action)) throw new ToolException("Neznámá akce, možné jsou: " + String.join(", ", MEDIA) + ".");
                        return ask("media").put("action", action);
                    }
                },
                new Action(script, "app_look", "Vypíše, na co se dá v okně otevřené aplikace kliknout a kam psát.",
                        Tool.RiskTier.LOW, Map.of("app", "Název otevřené aplikace."), "app") {
                    @Override ObjectNode request(JsonNode a) { return ask("look").put("app", a.path("app").asText()); }
                },
                new Confirmed(script, "app_click", "Klikne v okně otevřené aplikace na tlačítko nebo položku podle názvu. Uživatel to potvrdí v okně.",
                        Map.of("app", "Název otevřené aplikace.", "control", "Název tlačítka nebo položky, jak je v okně."), "app", "control"),
                new Confirmed(script, "app_type", "Napíše text do pole v okně otevřené aplikace, neodešle ho. Uživatel to potvrdí v okně.",
                        Map.of("app", "Název otevřené aplikace.", "text", "Text k napsání.", "control", "Název pole, když jich je víc."), "app", "text"),
                new Confirmed(script, "app_close", "Zavře okno otevřené aplikace. Uživatel to potvrdí v okně. Ne pro text nebo seznam, který jsi sama otevřela.",
                        Map.of("app", "Název otevřené aplikace, např. Steam."), "app"));
    }

    private static ObjectNode ask(String what) { return JSON.createObjectNode().put("do", what); }

    static Tool.ToolResult run(Path script, ObjectNode request, CancellationToken token) throws IOException {
        Process p = new ProcessBuilder("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script.toString())
                .redirectError(ProcessBuilder.Redirect.DISCARD).start();
        if (token != null) token.onCancel(p::destroyForcibly);
        try (var in = p.getOutputStream()) { in.write(JSON.writeValueAsBytes(request)); }
        JsonNode answer = JSON.readTree(p.getInputStream().readAllBytes());
        if (answer == null || !answer.has("ok")) throw new IOException("ovládání aplikací neodpovědělo");
        return new Tool.ToolResult(answer.path("ok").asBoolean(), answer.path("text").asText());
    }

    private abstract static class Action implements Tool {
        final Path script;
        private final String name;
        private final String description;
        private final RiskTier risk;
        private final List<String> required;
        private final ObjectNode schema = JSON.createObjectNode().put("type", "object");

        Action(Path script, String name, String description, RiskTier risk, Map<String, String> fields, String... required) {
            this.script = script;
            this.name = name;
            this.description = description;
            this.risk = risk;
            this.required = List.of(required);
            ObjectNode properties = schema.putObject("properties");
            fields.forEach((k, v) -> properties.putObject(k).put("type", "string").put("description", v));
            if (name.equals("media_control")) MEDIA.forEach(((ObjectNode) properties.get("action")).putArray("enum")::add);
            this.required.forEach(schema.putArray("required")::add);
        }

        abstract ObjectNode request(JsonNode a) throws ToolException, IOException;

        final JsonNode checked(JsonNode a) throws ToolException {
            JsonNode args = a == null ? JSON.createObjectNode() : a;
            for (String f : required) if (args.path(f).asText("").isBlank()) throw new ToolException("Chybí argument „" + f + "“.");
            return args;
        }

        @Override public String name() { return name; }
        @Override public String description() { return description; }
        @Override public JsonNode parametersSchema() { return schema; }
        @Override public RiskTier riskTier() { return risk; }
        @Override public String describeAction(JsonNode a) throws ToolException { return name + " " + checked(a); }
        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            return run(script, request(checked(a)), token);
        }
    }

    /** Finds the control before the user is asked, and then uses exactly the one that was shown. */
    private static final class Confirmed extends Action {
        private final Map<JsonNode, String> shown = new ConcurrentHashMap<>();

        Confirmed(Path script, String name, String description, Map<String, String> fields, String... required) {
            super(script, name, description, RiskTier.MEDIUM, fields, required);
        }

        @Override ObjectNode request(JsonNode a) {
            ObjectNode r = ask(name().substring("app_".length())).put("app", a.path("app").asText()).put("control", a.path("control").asText(""));
            return name().equals("app_type") ? r.put("text", a.path("text").asText()) : r;
        }

        @Override public String describeAction(JsonNode a) throws ToolException {
            JsonNode args = checked(a);
            ToolResult found;
            try {
                found = run(script, request(args).put("close", name().equals("app_close")).put("do", "find"), null);
            } catch (IOException e) {
                throw new ToolException("Okno se nepodařilo přečíst.");
            }
            if (!found.success()) throw new ToolException(found.content());
            shown.put(args, found.content());
            if (name().equals("app_close")) return "Zavřít okno „" + found.content() + "“";
            String app = " (" + args.path("app").asText() + ")";
            return name().equals("app_type") ? "Napsat do pole „" + found.content() + "“" + app + ": " + args.path("text").asText()
                    : "Kliknout na „" + found.content() + "“" + app;
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String control = shown.remove(a);
            if (control == null) throw new ToolException("Akce nebyla potvrzená.");
            return run(script, request(a).put("control", control), token);
        }
    }
}
