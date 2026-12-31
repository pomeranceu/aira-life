package cz.aira.next.p5;

import java.io.IOException;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.agent.api.Tool;
import cz.aira.agent.api.Tool.ToolException;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Music AIRA can really play. No account or key is needed:
 * <ul>
 *   <li>{@code music_play}: finds internet radio stations for a style or mood through the public Radio Browser
 *       API (radio-browser.info, open data, no key) and has the character window play one. The window answers
 *       only after the audio element reports "playing" (or tries the next station); the result says which
 *       station plays, or that none could be started.</li>
 *   <li>{@code music_stop}: stops it, confirmed by the window.</li>
 *   <li>{@code youtube_open}: opens a YouTube search in the default browser (youtube.com only). Playing one
 *       particular YouTube video from AIRA would need a YouTube Data API key; without it this is the honest
 *       option.</li>
 * </ul>
 */
public final class MusicTools {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String AGENT = "AIRA-Next/0.1 (local desktop assistant)";
    private static final List<String> SERVERS = List.of("de1.api.radio-browser.info", "de2.api.radio-browser.info", "fi1.api.radio-browser.info",
            "all.api.radio-browser.info"); // at1/nl1 no longer resolve (2026-12-10)
    // Last good lookup per style: a short outage of the directory must not stop the music (live 2026-12-10).
    private static final Map<String, List<Map<String, Object>>> LAST_GOOD = new java.util.concurrent.ConcurrentHashMap<>();
    private static final HttpClient HTTP = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).followRedirects(HttpClient.Redirect.NORMAL).build();

    private final Consumer<Map<String, Object>> window;
    private final Map<Long, CompletableFuture<JsonNode>> pending = new ConcurrentHashMap<>();
    private final AtomicLong ids = new AtomicLong();
    private volatile boolean windowOpen;

    public MusicTools(Consumer<Map<String, Object>> window) { this.window = window; }

    public void windowOpen(boolean open) {
        windowOpen = open;
        if (!open) pending.values().forEach(f -> f.complete(null));
    }

    /** {@code music.state} from the window: {id, playing, name, error}. */
    public void state(JsonNode m) {
        CompletableFuture<JsonNode> f = pending.remove(m.path("id").asLong());
        if (f != null) f.complete(m);
    }

    private JsonNode ask(Map<String, Object> message, long timeoutMs) {
        long id = ids.incrementAndGet();
        CompletableFuture<JsonNode> answer = new CompletableFuture<>();
        pending.put(id, answer);
        Map<String, Object> m = new LinkedHashMap<>(message);
        m.put("id", id);
        window.accept(m);
        try {
            return answer.get(timeoutMs, TimeUnit.MILLISECONDS);
        } catch (Exception e) {
            return null;
        } finally {
            pending.remove(id);
        }
    }

    /** Stations for a style or mood, most voted first, working and reachable over https. */
    static List<Map<String, Object>> stations(String query) throws IOException, InterruptedException {
        String q = query.toLowerCase(Locale.ROOT).trim();
        IOException last = null;
        for (String server : SERVERS) {
            try {
                List<Map<String, Object>> out = new ArrayList<>();
                for (String field : List.of("tag", "name")) {
                    if (!out.isEmpty()) break;
                    URI uri = URI.create("https://" + server + "/json/stations/search?" + field + "=" + URLEncoder.encode(q, StandardCharsets.UTF_8)
                            + "&hidebroken=true&order=votes&reverse=true&limit=25");
                    HttpResponse<String> res = HTTP.send(HttpRequest.newBuilder(uri).timeout(Duration.ofSeconds(6)).header("User-Agent", AGENT).build(),
                            HttpResponse.BodyHandlers.ofString(StandardCharsets.UTF_8));
                    if (res.statusCode() != 200) throw new IOException("HTTP " + res.statusCode());
                    for (JsonNode s : JSON.readTree(res.body())) {
                        String url = s.path("url_resolved").asText(s.path("url").asText(""));
                        if (!url.startsWith("https://") || s.path("lastcheckok").asInt(1) != 1) continue;
                        String codec = s.path("codec").asText("").toUpperCase(Locale.ROOT);
                        if (!codec.isEmpty() && !codec.matches("MP3|AAC|AAC\\+|OGG|OPUS")) continue;
                        Map<String, Object> st = new LinkedHashMap<>();
                        st.put("name", s.path("name").asText().strip());
                        st.put("url", url);
                        st.put("tags", s.path("tags").asText(""));
                        st.put("country", s.path("country").asText(""));
                        out.add(st);
                        if (out.size() >= 6) break;
                    }
                }
                if (!out.isEmpty()) LAST_GOOD.put(q, out);
                return out;
            } catch (IOException e) {
                last = e;
            }
        }
        List<Map<String, Object>> cached = LAST_GOOD.get(q);
        if (cached != null) return cached;
        throw last != null ? last : new IOException("Radio Browser nedostupný");
    }

    public final class Play implements Tool {
        @Override public String name() { return "music_play"; }
        @Override public String description() {
            return "Pustí hudbu: najde internetové rádio podle stylu nebo nálady a přehraje ho. Vrátí, která stanice opravdu hraje. "
                    + "Styl vyber sama, když ho uživatel neřekl (např. chillout, lofi, jazz, classical, ambient, pop, rock).";
        }
        @Override public JsonNode parametersSchema() {
            ObjectNode s = JSON.createObjectNode();
            s.put("type", "object");
            ObjectNode p = s.putObject("properties").putObject("style");
            p.put("type", "string");
            p.put("description", "Styl nebo nálada anglicky jedním dvěma slovy, např. chillout, lofi, jazz, classical, ambient, rock.");
            s.putArray("required").add("style");
            return s;
        }
        @Override public RiskTier riskTier() { return RiskTier.LOW; }
        @Override public String describeAction(JsonNode a) throws ToolException { return "Pustit hudbu: " + style(a); }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            if (!windowOpen) return ToolResult.failed("Okno s mým tělem není otevřené, hudbu teď nemám kde pustit.");
            String style = style(a);
            List<Map<String, Object>> found;
            try {
                found = stations(style);
                // "Ariel princess gentle": no station has all the words, one of them may do.
                if (found.isEmpty() && style.contains(" ")) for (String word : style.split("\\s+")) if (word.length() > 3 && (found = stations(word)).isEmpty() == false) break;
                if (found.isEmpty()) found = stations("chillout");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return ToolResult.failed("Hledání hudby bylo přerušeno.");
            }
            if (found.isEmpty()) return ToolResult.failed("Pro styl „" + style + "“ jsem nenašla žádnou funkční stanici.");
            JsonNode r = ask(Map.of("type", "music.play", "stations", found), 17_000); // the window tries 3 stations x 5 s; within the broker's 20 s limit
            if (r == null) return ToolResult.failed("Okno nepotvrdilo přehrávání, hudba asi nehraje. V této odpovědi to znovu nezkoušej.");
            if (!r.path("playing").asBoolean(false)) {
                return ToolResult.failed("Žádnou z " + found.size() + " stanic se nepodařilo spustit (" + r.path("error").asText("neznámá chyba") + "). Můžeš jednou zkusit jiný styl, pak to vzdej.");
            }
            return ToolResult.ok("Hraje (potvrzeno přehrávačem): stanice „" + r.path("name").asText() + "“, styl " + style
                    + ". Řekni krátce, co hraje; adresu nečti.");
        }
    }

    public final class Stop implements Tool {
        @Override public String name() { return "music_stop"; }
        @Override public String description() { return "Zastaví hudbu, která hraje."; }
        @Override public JsonNode parametersSchema() {
            ObjectNode s = JSON.createObjectNode();
            s.put("type", "object");
            s.putObject("properties");
            return s;
        }
        @Override public RiskTier riskTier() { return RiskTier.LOW; }
        @Override public String describeAction(JsonNode a) { return "Zastavit hudbu"; }
        @Override public ToolResult execute(JsonNode a, CancellationToken token) {
            if (!windowOpen) return ToolResult.failed("Okno není otevřené.");
            JsonNode r = ask(Map.of("type", "music.stop"), 3000);
            if (r == null) return ToolResult.failed("Okno nepotvrdilo zastavení.");
            return ToolResult.ok(r.path("wasPlaying").asBoolean(false) ? "Hudba je zastavená." : "Žádná hudba nehrála.");
        }
    }

    /** Opens a YouTube search in the default browser; only youtube.com, so it needs no approval. */
    public static final class YouTubeOpen implements Tool {
        @Override public String name() { return "youtube_open"; }
        @Override public String description() {
            return "Otevře v prohlížeči uživatele vyhledávání na YouTube (konkrétní skladba, interpret, video). Výběr a přehrání "
                    + "proběhne v prohlížeči; samo o sobě nic nespustí.";
        }
        @Override public JsonNode parametersSchema() {
            ObjectNode s = JSON.createObjectNode();
            s.put("type", "object");
            ObjectNode p = s.putObject("properties").putObject("query");
            p.put("type", "string");
            p.put("description", "Co hledat, např. název skladby a interpreta.");
            s.putArray("required").add("query");
            return s;
        }
        @Override public RiskTier riskTier() { return RiskTier.LOW; }
        @Override public String describeAction(JsonNode a) throws ToolException { return "Otevřít YouTube: " + text(a, "query"); }
        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String q = text(a, "query");
            URI uri = URI.create("https://www.youtube.com/results?search_query=" + URLEncoder.encode(q, StandardCharsets.UTF_8));
            new ProcessBuilder("rundll32", "url.dll,FileProtocolHandler", uri.toString()).start();
            return ToolResult.ok("V prohlížeči se otevřelo vyhledávání na YouTube pro „" + q + "“. Konkrétní video se tím nespustilo.");
        }
    }

    private static String style(JsonNode a) throws ToolException { return text(a, "style"); }

    private static String text(JsonNode a, String field) throws ToolException {
        String v = a == null ? "" : a.path(field).asText("").trim();
        if (v.isEmpty()) throw new ToolException("Chybí argument „" + field + "“.");
        if (v.length() > 80) v = v.substring(0, 80);
        return v;
    }
}
