package cz.aira.next.p5;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Normalizer;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.agent.api.Tool;
import cz.aira.agent.tools.BuiltInTools;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Control of the user's computer by voice. All tools are LOW risk (no click needed, still audited): they only
 * open things or add to AIRA's own files. Nothing here closes, deletes, sends or passes arguments to a program.
 */
final class DesktopTools {
    private static final ObjectMapper JSON = new ObjectMapper();

    private DesktopTools() { }

    /** Opens what is in the Start menu (programs, Store apps, Steam games). */
    static final class OpenApp extends Simple {
        private Map<String, String> apps; // name -> AppID

        OpenApp() {
            super("open_application", "Otevře aplikaci nebo hru nainstalovanou v počítači uživatele. Když název nesedí přesně, "
                    + "vrátí podobné názvy; pak zavolej znovu s přesným názvem.", "name", "Název aplikace nebo hry, např. Discord.");
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            Map<String, String> all = apps();
            List<String> found = match(all.keySet(), text(a, "name"));
            if (found.isEmpty()) return new ToolResult(false, "Taková aplikace v nabídce Start není.");
            if (found.size() > 1) {
                return new ToolResult(false, "Nic se neotevřelo, odpovídá víc aplikací: " + String.join(", ", found.subList(0, Math.min(8, found.size()))));
            }
            String id = all.get(found.get(0));
            if (id.startsWith("steam://")) openUri(URI.create(id));
            else new ProcessBuilder("explorer.exe", "shell:AppsFolder\\" + id).start();
            return ToolResult.ok("Spouští se: " + found.get(0));
        }

        private synchronized Map<String, String> apps() throws IOException {
            if (apps != null) return apps;
            Process p = new ProcessBuilder("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-StartApps)").start();
            p.getOutputStream().close();
            Map<String, String> out = new LinkedHashMap<>();
            for (JsonNode n : JSON.readTree(new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8))) {
                String name = n.path("Name").asText();
                String id = n.path("AppID").asText();
                String both = (name + " " + id).toLowerCase(Locale.ROOT);
                if (both.contains("unins") || both.contains("odinst") || id.startsWith("http")) continue;
                out.putIfAbsent(name, id);
            }
            if (out.isEmpty()) throw new IOException("seznam aplikací se nenačetl");
            return apps = out;
        }
    }

    /** Exact name, otherwise every name that has a word starting with each word of the query. */
    static List<String> match(Iterable<String> names, String query) {
        List<String> wanted = words(query);
        List<String> found = new ArrayList<>();
        for (String name : names) {
            List<String> have = words(name);
            if (have.equals(wanted)) return List.of(name);
            if (!wanted.isEmpty() && wanted.stream().allMatch(w -> have.stream().anyMatch(h -> h.startsWith(w)))) found.add(name);
        }
        return found;
    }

    private static List<String> words(String s) {
        String plain = Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT);
        return Arrays.stream(plain.split("[^\\p{L}\\p{N}]+")).filter(w -> !w.isEmpty()).toList();
    }

    /** AIRA's own open_url (same address checks), without the click: opening a page by voice is the point here. */
    static Tool openUrl() {
        Tool inner = new BuiltInTools.OpenUrl(DesktopTools::openUri);
        return new Tool() {
            @Override public String name() { return inner.name(); }
            @Override public String description() { return "Otevře webovou stránku v prohlížeči uživatele."; }
            @Override public JsonNode parametersSchema() { return inner.parametersSchema(); }
            @Override public RiskTier riskTier() { return RiskTier.LOW; }
            @Override public String describeAction(JsonNode a) throws ToolException { return inner.describeAction(a); }
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws ToolException, IOException { return inner.execute(a, t); }
        };
    }

    /** Puts a text (e-mail, message) on the screen in Notepad. It never sends anything. */
    static final class ShowDraft extends Simple {
        private final Path folder;

        ShowDraft(Path folder) {
            super("show_draft", "Napíše text (návrh e-mailu, zprávy, poznámku) a ukáže ho uživateli v Poznámkovém bloku. Nic neodesílá. "
                    + "Při úpravě pošli znovu celý text.", "text", "Celý text návrhu.");
            this.folder = folder;
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            Path file = folder.resolve("koncept-" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd-HHmmss-SSS")) + ".txt");
            Files.writeString(file, text(a, "text"), StandardCharsets.UTF_8);
            new ProcessBuilder("notepad.exe", file.toString()).start();
            return ToolResult.ok("Návrh je na obrazovce, nic se neodeslalo.");
        }
    }

    /** One item per line in a text file the user can read and edit. */
    static final class Lines {
        private final Path file;

        Lines(Path file) { this.file = file; }

        synchronized List<String> all() throws IOException {
            return Files.exists(file) ? Files.readAllLines(file, StandardCharsets.UTF_8).stream().filter(s -> !s.isBlank()).toList() : List.of();
        }

        synchronized void add(String item) throws IOException {
            List<String> items = new ArrayList<>(all());
            items.add(item.replaceAll("\\s+", " "));
            Files.write(file, items, StandardCharsets.UTF_8);
        }

        /** Removes the single item matching {@code query}; otherwise nothing changes. Returns the matches. */
        synchronized List<String> remove(String query) throws IOException {
            List<String> found = match(all(), query);
            if (found.size() == 1) {
                List<String> items = new ArrayList<>(all());
                items.remove(found.get(0));
                Files.write(file, items, StandardCharsets.UTF_8);
            }
            return found;
        }
    }

    static List<Tool> tasks(Lines tasks) {
        return List.of(new Simple("task_add", "Přidá úkol do seznamu úkolů uživatele.", "text", "Úkol, případně s termínem.") {
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws ToolException, IOException {
                tasks.add(text(a, "text"));
                return ToolResult.ok("Úkol je zapsaný.");
            }
        }, new Simple("task_list", "Vypíše úkoly uživatele.", null, null) {
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws IOException {
                return ToolResult.ok(tasks.all().isEmpty() ? "Žádné úkoly." : String.join("\n", tasks.all()));
            }
        }, new Simple("task_done", "Odškrtne hotový úkol ze seznamu.", "text", "Slova z úkolu, podle kterých se pozná.") {
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws ToolException, IOException {
                List<String> found = tasks.remove(text(a, "text"));
                if (found.size() == 1) return ToolResult.ok("Hotovo: " + found.get(0));
                return new ToolResult(false, found.isEmpty() ? "Takový úkol v seznamu není." : "Odpovídá víc úkolů: " + String.join("; ", found));
            }
        });
    }

    static Tool remember(Lines memory) {
        return new Simple("remember", "Trvale si zapamatuje jednu věc o uživateli, když o to požádá nebo řekne něco důležitého o sobě. "
                + "Nikdy hesla ani klíče.", "fact", "Jedna krátká věta.") {
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws ToolException, IOException {
                memory.add(text(a, "fact"));
                return ToolResult.ok("Zapamatováno.");
            }
        };
    }

    /**
     * Switches the scene in OBS over its built-in WebSocket server (protocol v5). Address and password come from
     * OBS's own config on this computer; the server is off by default and only the user turns it on.
     */
    static final class ObsScene extends Simple {
        private final Path config;

        ObsScene(Path config) {
            super("obs_scene", "Přepne scénu v OBS Studiu. Když název nesedí, vrátí seznam scén.", "scene", "Název scény.");
            this.config = config;
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String wanted = text(a, "scene");
            JsonNode settings = Files.exists(config) ? JSON.readTree(Files.readString(config)) : JSON.createObjectNode();
            if (!settings.path("server_enabled").asBoolean()) {
                throw new ToolException("OBS nedovoluje ovládání. Uživatel ho musí jednou zapnout v OBS: nabídka Nástroje, nastavení WebSocket serveru.");
            }
            var messages = new java.util.concurrent.LinkedBlockingQueue<String>();
            var listener = new java.net.http.WebSocket.Listener() {
                private final StringBuilder part = new StringBuilder();
                @Override public java.util.concurrent.CompletionStage<?> onText(java.net.http.WebSocket ws, CharSequence data, boolean last) {
                    part.append(data);
                    if (last) {
                        messages.add(part.toString());
                        part.setLength(0);
                    }
                    ws.request(1);
                    return null;
                }
            };
            java.net.http.WebSocket ws;
            try {
                ws = java.net.http.HttpClient.newHttpClient().newWebSocketBuilder().connectTimeout(java.time.Duration.ofSeconds(3))
                        .buildAsync(URI.create("ws://127.0.0.1:" + settings.path("server_port").asInt(4455)), listener).join();
            } catch (java.util.concurrent.CompletionException e) {
                throw new ToolException("OBS neběží nebo neodpovídá.");
            }
            try {
                JsonNode challenge = receive(messages, 0).path("authentication");
                ObjectNode identify = JSON.createObjectNode().put("rpcVersion", 1).put("eventSubscriptions", 0);
                if (!challenge.isMissingNode()) {
                    identify.put("authentication", sha256(sha256(settings.path("server_password").asText() + challenge.path("salt").asText())
                            + challenge.path("challenge").asText()));
                }
                send(ws, 1, identify);
                receive(messages, 2);
                List<String> scenes = new ArrayList<>();
                request(ws, messages, "GetSceneList", JSON.createObjectNode()).path("scenes").forEach(s -> scenes.add(s.path("sceneName").asText()));
                List<String> found = match(scenes, wanted);
                if (found.size() != 1) return new ToolResult(false, "Nic se nepřepnulo. Scény v OBS: " + String.join(", ", scenes));
                request(ws, messages, "SetCurrentProgramScene", JSON.createObjectNode().put("sceneName", found.get(0)));
                return ToolResult.ok("V OBS je scéna: " + found.get(0));
            } finally {
                ws.abort();
            }
        }

        private static JsonNode request(java.net.http.WebSocket ws, java.util.concurrent.BlockingQueue<String> messages, String type,
                ObjectNode data) throws ToolException, IOException {
            ObjectNode d = JSON.createObjectNode().put("requestType", type).put("requestId", type);
            d.set("requestData", data);
            send(ws, 6, d);
            JsonNode response = receive(messages, 7);
            if (!response.path("requestStatus").path("result").asBoolean()) throw new ToolException("OBS požadavek odmítlo.");
            return response.path("responseData");
        }

        private static void send(java.net.http.WebSocket ws, int op, ObjectNode data) {
            ObjectNode m = JSON.createObjectNode().put("op", op);
            m.set("d", data);
            ws.sendText(m.toString(), true).join();
        }

        /** The next message; OBS closes the connection without one when the password is wrong. */
        private static JsonNode receive(java.util.concurrent.BlockingQueue<String> messages, int op) throws ToolException, IOException {
            String text;
            try {
                text = messages.poll(3, java.util.concurrent.TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new ToolException("Přerušeno.");
            }
            JsonNode m = text == null ? null : JSON.readTree(text);
            if (m == null || m.path("op").asInt(-1) != op) throw new ToolException("OBS neodpovědělo, jak má (zkontroluj heslo WebSocket serveru).");
            return m.path("d");
        }

        private static String sha256(String s) {
            try {
                return java.util.Base64.getEncoder().encodeToString(java.security.MessageDigest.getInstance("SHA-256")
                        .digest(s.getBytes(StandardCharsets.UTF_8)));
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new IllegalStateException(e);
            }
        }
    }

    static void openUri(URI uri) throws IOException {
        new ProcessBuilder("rundll32", "url.dll,FileProtocolHandler", uri.toString()).start();
    }

    /** A LOW-risk tool with at most one required text argument. */
    private abstract static class Simple implements Tool {
        private final String name;
        private final String description;
        private final String field;
        private final ObjectNode schema = JSON.createObjectNode();

        Simple(String name, String description, String field, String fieldDescription) {
            this.name = name;
            this.description = description;
            this.field = field;
            schema.put("type", "object");
            ObjectNode properties = schema.putObject("properties");
            if (field != null) {
                properties.putObject(field).put("type", "string").put("description", fieldDescription);
                schema.putArray("required").add(field);
            }
        }

        @Override public String name() { return name; }
        @Override public String description() { return description; }
        @Override public JsonNode parametersSchema() { return schema; }
        @Override public RiskTier riskTier() { return RiskTier.LOW; }
        @Override public String describeAction(JsonNode a) throws ToolException { return field == null ? name : name + ": " + text(a, field); }

        static String text(JsonNode a, String field) throws ToolException {
            String v = a == null ? "" : a.path(field).asText("").trim();
            if (v.isEmpty()) throw new ToolException("Chybí argument „" + field + "“.");
            return v;
        }
    }
}
