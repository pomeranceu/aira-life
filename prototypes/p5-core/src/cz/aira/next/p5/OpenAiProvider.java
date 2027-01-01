package cz.aira.next.p5;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Consumer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.ai.api.AiProviderException;
import cz.aira.ai.api.AiProviderException.Kind;
import cz.aira.ai.api.AiTypes.ChatDelta;
import cz.aira.ai.api.AiTypes.ChatMessage;
import cz.aira.ai.api.AiTypes.ChatRequest;
import cz.aira.ai.api.AiTypes.ChatResult;
import cz.aira.ai.api.AiTypes.ModelInfo;
import cz.aira.ai.api.AiTypes.ProviderHealth;
import cz.aira.ai.api.AiTypes.Role;
import cz.aira.ai.api.AiTypes.ToolCallRequest;
import cz.aira.ai.api.AiTypes.ToolSpec;
import cz.aira.ai.api.StreamingChatProvider;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Chat over the OpenAI-style streaming API: Google for models named gemini-*, NVIDIA for the others. The key stays in
 * memory and goes only to the service of the chosen model.
 * The model name {@link #LOCAL} means the model installed in Ollama on this computer: no key, no limit.
 */
final class OpenAiProvider implements StreamingChatProvider {
    static final String LOCAL = "local";
    private static final java.util.logging.Logger LOG = java.util.logging.Logger.getLogger(OpenAiProvider.class.getName());
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final long PICK_MILLIS = 2500; // live 2026-12-26: a model that needed 5 s here took 5-8 s for every step; the local one takes 1-2 s
    private static final long STALL_SECONDS = 12; // measured 2026-12-25: an overloaded model said nothing for over 20 s

    private final HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(8)).build();
    private final ScheduledExecutorService watchdog = Executors.newSingleThreadScheduledExecutor(r -> {
        Thread t = new Thread(r, "aira-openai-watchdog");
        t.setDaemon(true);
        return t;
    });
    private final String nvidiaUrl;
    private final String geminiUrl;
    /** Gemini signs its tool calls and wants the signature back with them; AIRA's call record has no place for it. */
    private final Map<ToolCallRequest, JsonNode> signatures = java.util.Collections.synchronizedMap(new java.util.LinkedHashMap<>() {
        @Override protected boolean removeEldestEntry(Map.Entry<ToolCallRequest, JsonNode> e) { return size() > 100; }
    });
    private final StreamingChatProvider ollama;
    private volatile String key = "";

    OpenAiProvider(String nvidiaUrl, String geminiUrl, StreamingChatProvider ollama) {
        this.nvidiaUrl = nvidiaUrl;
        this.geminiUrl = geminiUrl;
        this.ollama = ollama;
    }

    private static boolean gemini(String model) { return model.startsWith("gemini-"); }

    private static String service(String model) { return gemini(model) ? "Gemini" : "NVIDIA"; }

    private URI address(String model) { return URI.create((gemini(model) ? geminiUrl : nvidiaUrl) + "/chat/completions"); }

    /** Google answers a bad key with 400, not 401. */
    private static boolean badKey(int status, String body) {
        return status == 401 || status == 403 || status == 400 && body.contains("valid API key");
    }

    void setKey(String key) { this.key = key == null ? "" : key.trim(); }

    /**
     * The first of the models that answers a short request; {@code model} is null when none did, {@code refused} = bad key,
     * {@code answers} = HTTP status by model (0 = no answer in time).
     */
    record Pick(String model, long millis, boolean refused, Map<String, Integer> answers) { }

    Pick pick(List<String> models, List<ToolSpec> tools) {
        if (key.isEmpty() || key.chars().anyMatch(c -> c <= ' ' || c > '~')) return new Pick(null, 0, true, Map.of());
        long t0 = System.nanoTime();
        Map<String, Integer> answers = new java.util.concurrent.ConcurrentHashMap<>();
        var first = new java.util.concurrent.CompletableFuture<Pick>();
        var all = models.stream().map(model -> {
            ObjectNode body = body(new ChatRequest(model, List.of(ChatMessage.user("Ahoj")), tools, 0, 0, false)).put("stream", false).put("max_tokens", 1);
            return client.sendAsync(HttpRequest.newBuilder(address(model)).timeout(Duration.ofMillis(PICK_MILLIS))
                    .header("Content-Type", "application/json").header("Authorization", "Bearer " + key)
                    .POST(HttpRequest.BodyPublishers.ofString(body.toString(), StandardCharsets.UTF_8)).build(), HttpResponse.BodyHandlers.ofString())
                    .handle((r, e) -> {
                        int status = r == null ? 0 : r.statusCode();
                        answers.put(model, status);
                        if (status == 200) first.complete(new Pick(model, millis(t0), false, answers));
                        if (r != null && status != 200) LOG.warning(service(model) + " " + status + ": " + shortened(r.body()));
                        if (r != null && badKey(status, r.body())) first.complete(new Pick(null, millis(t0), true, answers));
                        return null;
                    });
        }).toArray(java.util.concurrent.CompletableFuture[]::new);
        java.util.concurrent.CompletableFuture.allOf(all).thenRun(() -> first.complete(new Pick(null, millis(t0), false, answers)));
        return first.join();
    }

    private String installed() throws AiProviderException {
        return ollama.listModels().stream().map(ModelInfo::name).filter(ollama::supportsTools).findFirst()
                .orElseThrow(() -> failed("V Ollamě není žádný model, který umí používat nástroje."));
    }

    /** The model behind {@link #LOCAL}; "" when there is none. */
    String localModel() {
        try { return installed(); } catch (AiProviderException e) { return ""; }
    }

    @Override public String id() { return "openai"; }
    @Override public ProviderHealth health() { return new ProviderHealth(true, "", "", 0); }
    @Override public List<ModelInfo> listModels() { return List.of(); }
    @Override public boolean supportsTools(String model) { return true; }

    @Override public ChatResult streamChat(ChatRequest request, Consumer<ChatDelta> onDelta, CancellationToken token)
            throws AiProviderException {
        return streamChat(request, 700, onDelta, token);
    }

    /** {@code most} = the longest answer of an online model, in tokens. */
    ChatResult streamChat(ChatRequest request, int most, Consumer<ChatDelta> onDelta, CancellationToken token) throws AiProviderException {
        if (request.model().equals(LOCAL)) {
            return ollama.streamChat(new ChatRequest(installed(), request.messages(), request.tools(), request.temperature(),
                    request.numCtx(), false), onDelta, token);
        }
        if (key.isEmpty() || key.chars().anyMatch(c -> c <= ' ' || c > '~')) throw failed("Chybí platný klíč " + service(request.model()) + ".");
        long t0 = System.nanoTime();
        HttpRequest http = HttpRequest.newBuilder(address(request.model())).timeout(Duration.ofSeconds(STALL_SECONDS))
                .header("Content-Type", "application/json").header("Accept", "text/event-stream").header("Authorization", "Bearer " + key)
                .POST(HttpRequest.BodyPublishers.ofString(body(request).put("max_tokens", most).toString(), StandardCharsets.UTF_8)).build();

        var pending = client.sendAsync(http, HttpResponse.BodyHandlers.ofInputStream());
        token.onCancel(() -> pending.cancel(true));
        HttpResponse<InputStream> response;
        try {
            response = pending.get();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            pending.cancel(true);
            return new ChatResult("", List.of(), true, -1, millis(t0), 0);
        } catch (java.util.concurrent.CancellationException | java.util.concurrent.ExecutionException e) {
            if (token.isCancelled()) return new ChatResult("", List.of(), true, -1, millis(t0), 0);
            throw failed(service(request.model()) + " teď neodpovídá. Zavěs a zavolej znovu, najdu jiný model.");
        }
        InputStream in = response.body();
        Runnable close = () -> { try { in.close(); } catch (IOException ignored) { /* already closed */ } };
        if (response.statusCode() != 200) {
            String why = "";
            try { why = new String(in.readNBytes(2000), StandardCharsets.UTF_8); } catch (IOException ignored) { /* the status is enough */ }
            close.run();
            String service = service(request.model());
            LOG.warning(service + " " + response.statusCode() + ": " + shortened(why));
            if (badKey(response.statusCode(), why)) throw failed("Služba " + service + " nepřijala klíč.");
            throw failed(switch (response.statusCode()) {
                case 404, 410 -> "Model " + request.model() + " už není v nabídce, vyber jiný.";
                case 429 -> "Služba " + service + " hlásí moc požadavků, zkus to za minutu nebo přepni na místní model.";
                default -> "Server odpověděl chybou " + response.statusCode() + ".";
            });
        }
        token.onCancel(close);
        AtomicLong last = new AtomicLong(System.nanoTime());
        var stall = watchdog.scheduleWithFixedDelay(() -> {
            if (System.nanoTime() - last.get() > TimeUnit.SECONDS.toNanos(STALL_SECONDS)) close.run();
        }, 1, 1, TimeUnit.SECONDS);

        StringBuilder text = new StringBuilder();
        Map<Integer, String> names = new TreeMap<>();
        Map<Integer, StringBuilder> arguments = new TreeMap<>();
        Map<Integer, JsonNode> extras = new TreeMap<>();
        Map<Integer, String> ids = new TreeMap<>();
        long first = -1;
        boolean done = false;
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            for (String line; !done && (line = reader.readLine()) != null; ) {
                last.set(System.nanoTime());
                if (!line.startsWith("data:")) continue;
                String data = line.substring(5).trim();
                if (data.equals("[DONE]")) {
                    done = true;
                    break;
                }
                JsonNode event = JSON.readTree(data);
                if (event.hasNonNull("error")) throw failed("Server přerušil odpověď chybou.");
                JsonNode choice = event.path("choices").path(0);
                String content = choice.path("delta").path("content").asText("");
                if (!content.isEmpty()) {
                    if (first < 0) first = millis(t0);
                    text.append(content);
                    onDelta.accept(ChatDelta.text(content));
                }
                for (JsonNode call : choice.path("delta").path("tool_calls")) {
                    int index = call.path("index").asInt(names.size());
                    String id = call.path("id").asText("");
                    // Gemini may number every parallel call 0: a new id under a used number is another call.
                    if (!id.isEmpty() && !id.equals(ids.getOrDefault(index, id))) index = names.size();
                    if (!id.isEmpty()) ids.put(index, id);
                    if (call.hasNonNull("extra_content")) extras.put(index, call.get("extra_content"));
                    String name = call.path("function").path("name").asText("");
                    if (!name.isEmpty()) names.put(index, name);
                    arguments.computeIfAbsent(index, i -> new StringBuilder()).append(call.path("function").path("arguments").asText(""));
                }
                if (choice.hasNonNull("finish_reason")) done = true;
            }
        } catch (IOException e) {
            if (!token.isCancelled()) throw failed("Spojení s modelem se během odpovědi přerušilo.");
        } finally {
            stall.cancel(false);
        }
        if (!done && !token.isCancelled()) throw failed("Odpověď modelu skončila předčasně.");
        List<ToolCallRequest> calls = new ArrayList<>();
        if (!token.isCancelled()) names.forEach((i, name) -> {
            ToolCallRequest call = new ToolCallRequest(name, object(arguments.get(i).toString()));
            if (extras.containsKey(i)) signatures.put(call, extras.get(i));
            calls.add(call);
        });
        return new ChatResult(text.toString(), calls, token.isCancelled(), first, millis(t0), 0);
    }

    /** Broken arguments become an empty object: the tool then answers that an argument is missing. */
    private static JsonNode object(String json) {
        try {
            JsonNode n = JSON.readTree(json);
            if (n != null && n.isObject()) return n;
        } catch (IOException ignored) { /* below */ }
        return JSON.createObjectNode();
    }

    private static String shortened(String s) {
        String line = s.replaceAll("\\s+", " ");
        return line.substring(0, Math.min(300, line.length()));
    }

    private ObjectNode body(ChatRequest request) {
        ObjectNode root = JSON.createObjectNode();
        root.put("model", request.model());
        root.put("stream", true).put("temperature", request.temperature());
        // Spoken replies must start at once: no hidden reasoning.
        boolean gemini = gemini(request.model());
        if (gemini) root.put("reasoning_effort", "minimal");
        else root.putObject("chat_template_kwargs").put("enable_thinking", false);
        ArrayNode messages = root.putArray("messages");
        Deque<String> ids = new ArrayDeque<>(); // AIRA's messages have no call ids: results follow in call order
        int n = 0;
        for (ChatMessage m : request.messages()) {
            ObjectNode node = messages.addObject().put("role", m.role().name().toLowerCase(Locale.ROOT)).put("content", m.content());
            if (m.role() == Role.TOOL && !ids.isEmpty()) node.put("tool_call_id", ids.poll());
            if (m.toolCalls().isEmpty()) continue;
            ids.clear();
            ArrayNode calls = node.putArray("tool_calls");
            for (ToolCallRequest call : m.toolCalls()) {
                String id = "call_" + n++;
                ids.add(id);
                ObjectNode c = calls.addObject().put("id", id).put("type", "function");
                c.putObject("function").put("name", call.name()).put("arguments", String.valueOf(call.arguments()));
                if (!gemini) continue;
                JsonNode signed = signatures.get(call);
                if (signed != null) c.set("extra_content", signed);
                // A call made by the core or another model has no signature; Google documents this stand-in for it.
                else if (calls.size() == 1) c.putObject("extra_content").putObject("google").put("thought_signature", "skip_thought_signature_validator");
            }
        }
        if (!request.tools().isEmpty()) {
            ArrayNode tools = root.putArray("tools");
            for (ToolSpec t : request.tools()) {
                ObjectNode f = tools.addObject().put("type", "function").putObject("function");
                f.put("name", t.name()).put("description", t.description());
                f.set("parameters", t.parametersSchema());
            }
        }
        return root;
    }

    private static AiProviderException failed(String message) { return new AiProviderException(Kind.PROVIDER_ERROR, message); }

    private static long millis(long t0) { return (System.nanoTime() - t0) / 1_000_000; }
}
