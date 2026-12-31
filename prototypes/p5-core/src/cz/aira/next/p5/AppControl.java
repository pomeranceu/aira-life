package cz.aira.next.p5;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.Predicate;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.agent.api.Tool;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Work inside apps that are already open; tools/apps.ps1 does it through Windows itself (UI Automation, media keys).
 * Music, looking and ordinary buttons are LOW risk (the user's decision, 2026-12-28). A button that can send, buy, delete, install,
 * close or confirm something, and any text, is used only after the user sees its real name and confirms it in AIRA's window.
 */
final class AppControl {
    private static final ObjectMapper JSON = new ObjectMapper();
    static final List<String> MEDIA = List.of("play", "pause", "next", "previous", "now", "volume_up", "volume_down", "mute");

    private AppControl() { }

    static List<Tool> tools(Path script, Hand hand, Predicate<String> ask) {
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
                    @Override ObjectNode request(JsonNode a) { return ask("look").put("app", a.path("app").asText()).put("words", a.has("front")).put("front", a.path("front").asBoolean()).put("before", a.path("before").asText()); } // front, words: only from the core (ConversationEngine)
                },
                new Click(script, hand, ask),
                new Confirmed(script, hand, "app_type", "Napíše text do pole v okně otevřené aplikace, neodešle ho. Uživatel to potvrdí v okně.",
                        Map.of("app", "Název otevřené aplikace.", "text", "Text k napsání.", "control", "Název pole, když jich je víc."), "app", "text"),
                new Confirmed(script, hand, "app_close", "Zavře okno otevřené aplikace. Uživatel to potvrdí v okně. Ne pro text nebo seznam, který jsi sama otevřela.",
                        Map.of("app", "Název otevřené aplikace, např. Steam."), "app"));
    }

    private static ObjectNode ask(String what) { return JSON.createObjectNode().put("do", what); }

    static Tool.ToolResult run(Path script, ObjectNode request, CancellationToken token) throws IOException {
        JsonNode answer = answer(script, request, token);
        return new Tool.ToolResult(answer.path("ok").asBoolean(), answer.path("text").asText());
    }

    /** {ok, text} and for a control that was found also {at: {x, y, w, h}}. */
    static JsonNode answer(Path script, ObjectNode request, CancellationToken token) throws IOException {
        Process p = start(script, token);
        try (var in = p.getOutputStream()) { in.write(JSON.writeValueAsBytes(request)); }
        JsonNode answer = JSON.readTree(p.getInputStream().readAllBytes());
        if (answer == null || !answer.has("ok")) throw new IOException("ovládání aplikací neodpovědělo");
        return answer;
    }

    private static Process start(Path script, CancellationToken token) throws IOException {
        Process p = new ProcessBuilder("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script.toString())
                .redirectError(ProcessBuilder.Redirect.DISCARD).start();
        if (token != null) token.onCancel(p::destroyForcibly);
        return p;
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

    private static final java.util.regex.Pattern SERIOUS = java.util.regex.Pattern.compile("\\b(ok|ano|yes|post|pay|buy|sell|send|submit|order|checkout|share|sign|log ?out|format|erase|call"
            + "|(odesl|posl|poslat|odeslat|koup|nakup|prodat|objedn|plat|zapl|pokladn|predplat|subscrib|purchas|smaz|vymaz|odstran|vyprazdn|delet|remov|install|instal|uninst|odinst|publi|zverej|sdil|prispev"
            + "|confirm|potvrd|souhlas|agree|accept|prijm|allow|povol|contin|pokrac|transfer|prevest|prevod|podeps|odhlas|prihlas|shut|restart|vypn|obnov|reset|replac|nahrad|prepsat|clos|zavr|ukonc|zavol|block|blokov|nahlas|report)\\w*)\\b");

    /** Can this button do something the user could not take back? Its name decides; clearing a calculator is harmless. */
    static boolean serious(String app, String control) {
        if (plain(app).matches(".*\\b(kalkulack|calculator).*") && plain(control).matches("(vymazat|clear|delete)( .*)?")) return false;
        String name = plain(control);
        return name.isEmpty() || SERIOUS.matcher(name).find();
    }

    private static String plain(String s) {
        return java.text.Normalizer.normalize(s, java.text.Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(java.util.Locale.ROOT).replaceAll("[^\\p{L}\\p{N}]+", " ").trim();
    }

    /** One or more controls of an app in turn: she goes to each, touches it, and Windows presses it at that moment. */
    private static final class Click extends Action {
        private static final int MOST = 30;
        private final Hand hand;
        private final Predicate<String> ask;

        Click(Path script, Hand hand, Predicate<String> ask) {
            super(script, "app_click", "Zmáčkne v okně otevřené aplikace tlačítka nebo položky podle názvu, klidně víc za sebou v daném pořadí. Celý příklad v Kalkulačce pošli najednou po znacích, "
                    + "např. [\"1\",\"2\",\"+\",\"3\",\"=\"]. U tlačítka, které něco odešle, koupí, smaže nebo potvrdí, se uživatele zeptá okno.",
                    RiskTier.LOW, Map.of("app", "Název otevřené aplikace.", "controls", "Názvy tlačítek nebo položek, jak jsou v okně; obrázek nebo video na stránce číslem, např. #2."));
            this.hand = hand;
            this.ask = ask;
            ObjectNode controls = (ObjectNode) parametersSchema().path("properties").path("controls");
            controls.put("type", "array").putObject("items").put("type", "string");
            ((ObjectNode) parametersSchema()).putArray("required").add("app").add("controls");
        }

        @Override ObjectNode request(JsonNode a) { return ask("press").put("app", a.path("app").asText()); }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String app = a.path("app").asText("").trim();
            List<String> controls = new java.util.ArrayList<>();
            if (a.path("controls").isArray()) a.path("controls").forEach(c -> controls.add(c.asText("").trim()));
            else controls.add(a.path("controls").asText(a.path("control").asText("")).trim());
            controls.removeIf(String::isEmpty);
            if (app.isEmpty() || controls.isEmpty()) throw new ToolException("Chybí aplikace nebo název tlačítka.");
            if (controls.size() > MOST) throw new ToolException("Najednou jde zmáčknout nejvýš " + MOST + " tlačítek.");
            Process p = start(script, token);
            List<String> pressed = new java.util.ArrayList<>();
            try (var out = p.outputWriter(StandardCharsets.UTF_8); var in = p.inputReader(StandardCharsets.UTF_8)) {
                JsonNode window = say(out, in, request(a));
                if (!window.path("ok").asBoolean()) return new ToolResult(false, window.path("text").asText());
                for (int i = 0; i < controls.size(); i++) {
                    JsonNode found = say(out, in, JSON.createObjectNode().put("find", controls.get(i)));
                    String name = found.path("text").asText();
                    if (!found.path("ok").asBoolean()) return stopped(pressed, name);
                    // A picture on a page only leads somewhere; its name is a whole caption, where "order" or "share" means nothing.
                    if (!found.path("tile").asBoolean() && serious(window.path("text").asText(), name) && !ask.test("Kliknout na „" + name + "“ (" + window.path("text").asText() + ")"))
                        return stopped(pressed, "Uživatel tlačítko „" + name + "“ nepotvrdil.");
                    hand.to(found.path("at"), true, i + 1 < controls.size(), token);
                    if (token != null && token.isCancelled()) return stopped(pressed, "Přerušeno.");
                    JsonNode done = say(out, in, JSON.createObjectNode().put("press", name));
                    if (!done.path("ok").asBoolean()) return stopped(pressed, done.path("text").asText());
                    pressed.add(name);
                }
                JsonNode shown = say(out, in, JSON.createObjectNode().put("end", true));
                return ToolResult.ok("Zmáčknuto: " + String.join(", ", pressed) + "." + (shown.path("text").asText().isEmpty() ? "" : " Na displeji: " + shown.path("text").asText()));
            } finally {
                p.destroy();
            }
        }

        private static ToolResult stopped(List<String> pressed, String why) {
            return new ToolResult(false, (pressed.isEmpty() ? "Nic se nezmáčklo. " : "Zmáčknuto jen: " + String.join(", ", pressed) + ". ") + why);
        }

        private static JsonNode say(java.io.Writer out, java.io.BufferedReader in, ObjectNode line) throws IOException {
            out.write(JSON.writeValueAsString(line) + "\n");
            out.flush();
            String answer = in.readLine();
            if (answer == null) throw new IOException("ovládání aplikací neodpovědělo");
            return JSON.readTree(answer);
        }
    }

    /** Finds the control before the user is asked, and then uses exactly the one that was shown. */
    private static final class Confirmed extends Action {
        private final Map<JsonNode, JsonNode> shown = new ConcurrentHashMap<>();
        private final Hand hand;

        Confirmed(Path script, Hand hand, String name, String description, Map<String, String> fields, String... required) {
            super(script, name, description, RiskTier.MEDIUM, fields, required);
            this.hand = hand;
        }

        @Override ObjectNode request(JsonNode a) {
            ObjectNode r = ask(name().substring("app_".length())).put("app", a.path("app").asText()).put("control", a.path("control").asText(""));
            return name().equals("app_type") ? r.put("text", a.path("text").asText()) : r;
        }

        @Override public String describeAction(JsonNode a) throws ToolException {
            JsonNode args = checked(a);
            JsonNode answer;
            try {
                answer = answer(script, request(args).put("close", name().equals("app_close")).put("do", "find"), null);
            } catch (IOException e) {
                throw new ToolException("Okno se nepodařilo přečíst.");
            }
            String found = answer.path("text").asText();
            if (!answer.path("ok").asBoolean()) throw new ToolException(found);
            shown.put(args, answer);
            if (name().equals("app_close")) return "Zavřít okno „" + found + "“";
            String app = " (" + args.path("app").asText() + ")";
            return "Napsat do pole „" + found + "“" + app + ": " + args.path("text").asText();
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            JsonNode control = shown.remove(a);
            if (control == null) throw new ToolException("Akce nebyla potvrzená.");
            hand.to(control.path("at"), true, token);
            if (token != null && token.isCancelled()) throw new ToolException("Přerušeno, nic se neudělalo.");
            return run(script, request(a).put("control", control.path("text").asText()), token);
        }
    }
}
