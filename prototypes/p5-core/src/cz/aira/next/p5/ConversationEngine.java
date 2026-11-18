package cz.aira.next.p5;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.ScheduledFuture;
import java.util.concurrent.TimeUnit;
import java.util.function.Consumer;
import java.util.logging.Level;
import java.util.logging.Logger;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import cz.aira.agent.broker.ToolBroker;
import cz.aira.ai.api.AiProviderException;
import cz.aira.ai.api.AiProviderException.Kind;
import cz.aira.ai.api.AiTypes.ChatMessage;
import cz.aira.ai.api.AiTypes.ChatRequest;
import cz.aira.ai.api.AiTypes.ChatResult;
import cz.aira.ai.api.AiTypes.ToolCallRequest;
import cz.aira.ai.api.AiTypes.ToolCallResult;
import cz.aira.ai.api.AiTypes.ToolSpec;
import cz.aira.ai.api.StreamingChatProvider;
import cz.aira.ai.orchestration.ReplyStreamParser;
import cz.aira.ai.orchestration.SentenceSegmenter;
import cz.aira.ai.orchestration.SpeechSink;
import cz.aira.core.cancellation.CancellationToken;
import cz.aira.core.config.AiraConfig;
import cz.aira.core.config.AiraConfig.Keys;
import cz.aira.core.events.AiraEvent;
import cz.aira.core.events.AiraEvent.TurnSource;
import cz.aira.core.events.AiraEventBus;
import cz.aira.core.logging.Redactor;

/**
 * AIRA Next's conversation control (replaces AiraOrchestrator in the P5 core; AIRA's provider, reply parser,
 * sentence segmenter, tool broker and speech queue are reused unchanged). What it adds:
 * <ul>
 *   <li><b>Stop commands</b> ("přestaň mluvit", "ticho", "stop" …) silence AIRA at once and start no reply.</li>
 *   <li><b>Interruption</b>: generation and queued speech are cancelled; history keeps the user's message and
 *       only what was really HEARD of the reply (the window reports each sentence it starts playing), and the
 *       next turn is told it was interrupted, so the model continues instead of starting over ("Ahoj").</li>
 *   <li><b>Body</b>: the model gets the body's real capabilities and the {@code avatar_action} tool
 *       ({@link AvatarBridge}); inline gestures stay with their sentence (CueTracker).</li>
 *   <li><b>Prompt</b> from a versioned file plus the current situation (date, greeted already, notes).</li>
 *   <li><b>Persistence</b> of every turn ({@link ConversationStore}).</li>
 *   <li><b>Voice fragments</b>: a transcript that ends unfinished (comma, conjunction) waits briefly for the
 *       rest instead of being answered on its own.</li>
 * </ul>
 */
public final class ConversationEngine implements AutoCloseable {
    private static final Logger LOG = Logger.getLogger("aira.next.conversation");
    private static final int MAX_TOOL_ROUNDS = 4;
    private static final int MAX_USER_CHARS = 8000;
    static final long FRAGMENT_WAIT_MS = Long.getLong("aira.p5.fragmentWaitMs", 1500);
    private static final long FRAGMENT_LISTENING_WAIT_MS = 8000;
    private static final com.fasterxml.jackson.databind.ObjectMapper JSON = new com.fasterxml.jackson.databind.ObjectMapper();
    private static final Pattern DIRECTIVE = Pattern.compile("\\[\\[\\s*([a-zA-Z_]+)\\s*:\\s*([a-zA-Z_-]{1,30})\\s*\\]\\]");
    /** auto (default): think only for requests that look like an action/tool request; on; off. */
    static final String THINK_MODE = System.getProperty("aira.p5.think", "auto");
    private static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("EEEE d. MMMM yyyy, H:mm", Locale.of("cs"));

    /** One exchange: the user's message and AIRA's reply, with everything needed for history and the log. */
    static final class Turn {
        final String id = UUID.randomUUID().toString().substring(0, 8);
        final String userText;
        final TurnSource source;
        final CancellationToken token = new CancellationToken();
        final long started = System.nanoTime();
        final StringBuilder text = new StringBuilder();
        final Map<Long, String> announced = new LinkedHashMap<>();
        final Set<Long> heard = new LinkedHashSet<>();
        final List<Map<String, Object>> tools = new ArrayList<>();
        final List<Map<String, Object>> avatarEvents = new ArrayList<>();
        String engine;
        long firstTokenMs = -1;
        long totalMs;
        long assistantRow = -1;
        int historyIndex = -1;
        boolean generationDone;
        boolean interrupted;
        boolean thinking;
        boolean avatarToolUsed;
        StringBuilder greetGuard; // non-null while an unwanted opening greeting may still be cut
        String status = "generating";
        String error;

        Turn(String userText, TurnSource source) {
            this.userText = userText;
            this.source = source;
        }
    }

    private final AiraConfig config;
    private final AiraEventBus bus;
    private final StreamingChatProvider provider;
    private final ToolBroker broker;
    private final AvatarBridge avatar;
    private final ConversationStore store; // null = not persisted
    private final Consumer<Map<String, Object>> ui;
    private final String promptVersion;
    private final String promptTemplate;
    private volatile SpeechSink speech = SpeechSink.NONE;

    private final ExecutorService worker = Executors.newSingleThreadExecutor(r -> daemon(r, "aira-conversation"));
    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor(r -> daemon(r, "aira-fragments"));
    private final Object lock = new Object();
    private final List<ChatMessage> history = new ArrayList<>();
    private final List<String> notes = new ArrayList<>(); // told to the model once, in the next turn
    private final Map<String, Turn> recent = new LinkedHashMap<>(16, 0.75f, false) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, Turn> eldest) { return size() > 8; }
    };
    private Turn active;     // generating
    private Turn lastSpoken; // most recent turn whose sentences go to the window
    private long conversationId = -1;
    private String pendingFragment;
    private ScheduledFuture<?> fragmentTimer;
    private boolean userSpeaking;
    private boolean transcribing;

    public ConversationEngine(AiraConfig config, AiraEventBus bus, StreamingChatProvider provider, ToolBroker broker,
                              AvatarBridge avatar, ConversationStore store, Path promptFile, Consumer<Map<String, Object>> ui)
            throws IOException {
        this.config = config;
        this.bus = bus;
        this.provider = provider;
        this.broker = broker;
        this.avatar = avatar;
        this.store = store;
        this.ui = ui;
        List<String> lines = Files.readAllLines(promptFile, StandardCharsets.UTF_8);
        if (lines.isEmpty() || !lines.get(0).startsWith("verze:")) throw new IOException("Prompt nemá první řádek „verze: …“: " + promptFile);
        promptVersion = lines.get(0).substring(6).trim();
        promptTemplate = String.join("\n", lines.subList(1, lines.size())).strip();
        bus.subscribe(AiraEvent.SpeechFinished.class, e -> onSpeechFinished(e.turnId(), e.interrupted()));
    }

    private static Thread daemon(Runnable r, String name) {
        Thread t = new Thread(r, name);
        t.setDaemon(true);
        return t;
    }

    public void setSpeechSink(SpeechSink sink) { speech = sink == null ? SpeechSink.NONE : sink; }

    public String promptVersion() { return promptVersion; }

    // ---- input ---------------------------------------------------------------------------------------

    /** Typed message (or a finished voice utterance). A stop command never reaches the model. */
    public void submit(String rawText, TurnSource source) {
        String text = rawText == null ? "" : rawText.strip();
        if (text.length() > MAX_USER_CHARS) text = text.substring(0, MAX_USER_CHARS);
        if (text.isEmpty()) return;
        if (Utterances.isStopCommand(text)) {
            stopCommand(text, source);
            return;
        }
        Turn turn = new Turn(text, source);
        synchronized (lock) {
            if (active != null) active.token.cancel();
            active = turn;
            recent.put(turn.id, turn);
        }
        speech.stop(); // anything still playing is interrupted (SpeechFinished -> onSpeechFinished)
        worker.execute(() -> run(turn));
    }

    /** Voice transcript: merges an unfinished fragment with what follows a short pause. */
    public void onTranscript(String text) {
        String merged;
        synchronized (lock) {
            transcribing = false;
            if (fragmentTimer != null) fragmentTimer.cancel(false);
            fragmentTimer = null;
            merged = pendingFragment == null ? text.strip() : pendingFragment + " " + text.strip();
            pendingFragment = null;
            if (!Utterances.isStopCommand(merged) && Utterances.looksUnfinished(merged)) {
                pendingFragment = merged;
                // Transcription takes ~2 s on the CPU: the user may already be speaking again (or that part is
                // being transcribed) when this fragment arrives; then wait for that part, not just 1.5 s.
                long wait = userSpeaking || transcribing ? FRAGMENT_LISTENING_WAIT_MS : FRAGMENT_WAIT_MS;
                fragmentTimer = timer.schedule(this::flushFragment, wait, TimeUnit.MILLISECONDS);
                ui.accept(Map.of("type", "turn.state", "state", "waiting_for_more", "text", merged));
                LOG.info("Nedokončená promluva, čekám na pokračování: " + Redactor.preview(merged, 80));
                return;
            }
        }
        submit(merged, TurnSource.VOICE);
    }

    /** The user started (true) or stopped (false) talking; a waiting fragment then waits for that transcript. */
    public void onListening(boolean listening) {
        synchronized (lock) {
            userSpeaking = listening;
            transcribing = !listening; // an utterance ended: its transcript follows (onTranscript clears it)
            if (pendingFragment == null) return;
            if (fragmentTimer != null) fragmentTimer.cancel(false);
            fragmentTimer = timer.schedule(this::flushFragment, FRAGMENT_LISTENING_WAIT_MS, TimeUnit.MILLISECONDS);
        }
    }

    private void flushFragment() {
        String text;
        synchronized (lock) {
            text = pendingFragment;
            pendingFragment = null;
            fragmentTimer = null;
        }
        if (text != null) submit(text, TurnSource.VOICE);
    }

    /** Barge-in or the Stop button: stop generating and speaking now; the context is kept. */
    public void interrupt() {
        Turn turn;
        synchronized (lock) { turn = active; }
        if (turn != null) turn.token.cancel();
        speech.stop();
    }

    private void stopCommand(String text, TurnSource source) {
        LOG.info("Povel k zastavení: " + text);
        synchronized (lock) {
            if (fragmentTimer != null) fragmentTimer.cancel(false);
            pendingFragment = null;
            fragmentTimer = null;
        }
        interrupt();
        synchronized (lock) {
            notes.add("Uživatel tě pak zastavil povelem „" + text + "“ a ty jsi ztichla. Nevracej se k nedořečené odpovědi, "
                    + "pokud o ni sám nepožádá.");
        }
        ui.accept(Map.of("type", "turn.state", "state", "idle", "stopped", true, "command", text));
        try {
            if (store != null) {
                long conv = conversation();
                store.insert(conv, null, "user", source.name().toLowerCase(Locale.ROOT), text, null, promptVersion);
                store.insert(conv, null, "system", null, "Povel k zastavení – AIRA ztichla, bez odpovědi.", null, promptVersion);
            }
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Povel se nepodařilo uložit", e);
        }
    }

    /** New empty context (the stored history stays). */
    public void newConversation() {
        interrupt();
        synchronized (lock) {
            history.clear();
            notes.clear();
            conversationId = -1;
        }
    }

    // ---- speech feedback -----------------------------------------------------------------------------

    /** A sentence went to the window (from AnnouncingTts). */
    public void onAnnounced(long seq, String text, String engine) {
        synchronized (lock) {
            // TTS is sequential and a stopped turn's sentences are never announced, so it is the latest turn.
            Turn turn = lastSpoken;
            if (turn == null) return;
            turn.announced.put(seq, text);
            turn.engine = engine;
        }
    }

    /** The window started playing sentence {@code seq} ({@code speech.heard}). */
    public void onHeard(long seq) {
        synchronized (lock) {
            for (Turn turn : recent.values()) if (turn.announced.containsKey(seq)) turn.heard.add(seq);
        }
    }

    private void onSpeechFinished(String turnId, boolean interrupted) {
        Turn turn;
        synchronized (lock) { turn = recent.get(turnId); }
        if (turn == null) return;
        if (interrupted) markInterrupted(turn);
        else persist(turn);
    }

    private void markInterrupted(Turn turn) {
        synchronized (lock) {
            if (turn.interrupted) return;
            turn.interrupted = true;
            turn.token.cancel();
            if (!turn.generationDone) return; // the worker applies it when the stream ends
            applyInterruption(turn);
        }
        persist(turn);
    }

    /** History gets what was heard; the next turn is told about the interruption. Caller holds the lock. */
    private void applyInterruption(Turn turn) {
        String heard = heardText(turn);
        turn.status = "interrupted";
        if (turn.historyIndex < 0) {
            history.add(ChatMessage.user(turn.userText));
            if (!heard.isEmpty()) {
                history.add(ChatMessage.assistant(heard + " …"));
                turn.historyIndex = history.size() - 1;
            }
        } else if (heard.isEmpty()) {
            history.remove(turn.historyIndex);
            turn.historyIndex = -1;
        } else {
            history.set(turn.historyIndex, ChatMessage.assistant(heard + " …"));
        }
        if (heard.isEmpty()) {
            notes.add("Na předchozí zprávu uživatele („" + Redactor.preview(turn.userText, 120) + "“) jsi nestihla nic říct, "
                    + "protože pokračoval. Ber jeho zprávy dohromady a odpověz na to, co teď chce.");
        } else {
            notes.add("Uživatel tě přerušil, když jsi říkala: „" + lastSentence(heard) + "“. Zbytek té odpovědi nezazněl. "
                    + "Nezdrav, nezačínej znovu, neopakuj co už zaznělo a reaguj na to, co říká teď.");
        }
    }

    private static String heardText(Turn turn) {
        StringBuilder out = new StringBuilder();
        for (Map.Entry<Long, String> e : turn.announced.entrySet()) {
            if (turn.heard.contains(e.getKey())) out.append(out.length() > 0 ? " " : "").append(e.getValue());
        }
        return out.toString().strip();
    }

    private static String lastSentence(String heard) {
        String s = heard.length() > 160 ? "…" + heard.substring(heard.length() - 160) : heard;
        return s.strip();
    }

    // ---- one turn ------------------------------------------------------------------------------------

    private void run(Turn turn) {
        if (turn.token.isCancelled()) {
            finish(turn);
            return;
        }
        synchronized (lock) { lastSpoken = turn; }
        bus.publish(new AiraEvent.TurnStarted(turn.id, turn.source, turn.userText));
        LOG.info("turn=" + turn.id + " start source=" + turn.source + " chars=" + turn.userText.length());
        SpeechSink sink = speech;
        boolean speak = sink.isActive();
        try {
            if (store != null) {
                long conv = conversation();
                store.insert(conv, turn.id, "user", turn.source.name().toLowerCase(Locale.ROOT), turn.userText, null, promptVersion);
                turn.assistantRow = store.insert(conv, turn.id, "assistant", null, "", model(), promptVersion);
            }
            List<ToolSpec> tools = new ArrayList<>(broker.specs());
            if (avatar.available()) tools.add(0, avatar.toolSpec());
            boolean toolsUsable = !tools.isEmpty() && provider.supportsTools(model());
            if (!toolsUsable) tools = List.of();

            List<ChatMessage> messages = new ArrayList<>();
            synchronized (lock) {
                messages.add(ChatMessage.system(systemPrompt(turn, toolsUsable)));
                boolean greeted = history.stream().anyMatch(m -> m.role() == cz.aira.ai.api.AiTypes.Role.ASSISTANT);
                boolean userGreets = Utterances.normalize(turn.userText).matches("(ahoj|cau|nazdar|zdravim|dobry (den|vecer)|hej)\\b.*");
                // SCRIPT: replies (test aid) are spoken exactly as written.
                if (greeted && !userGreets && !turn.userText.startsWith("SCRIPT:")) turn.greetGuard = new StringBuilder();
                int window = config.getInt(Keys.AI_CONTEXT_MESSAGES, 2, 200);
                messages.addAll(history.subList(Math.max(0, history.size() - window), history.size()));
                notes.clear();
            }
            messages.add(ChatMessage.user(turn.userText));

            SentenceSegmenter segmenter = new SentenceSegmenter();
            // Thinking only where it decides whether a tool is used: the first round of a request for an action.
            boolean thinkFirst = !tools.isEmpty() && switch (THINK_MODE) {
                case "on" -> true;
                case "off" -> false;
                default -> config.getBoolean(Keys.OLLAMA_THINK) || Utterances.needsTools(turn.userText);
            };
            turn.thinking = thinkFirst;
            for (int round = 0; round <= MAX_TOOL_ROUNDS; round++) {
                boolean lastRound = round == MAX_TOOL_ROUNDS;
                ChatRequest request = new ChatRequest(model(), messages, lastRound ? List.of() : tools,
                        config.getDouble(Keys.AI_TEMPERATURE, 0, 2), config.getInt(Keys.AI_NUM_CTX, 0, 1_000_000),
                        round == 0 ? thinkFirst : config.getBoolean(Keys.OLLAMA_THINK));
                ReplyStreamParser parser = new ReplyStreamParser();
                StringBuilder raw = new StringBuilder();
                long roundStart = (System.nanoTime() - turn.started) / 1_000_000;
                ChatResult result = provider.streamChat(request, delta -> {
                    if (delta.text().isEmpty() || turn.token.isCancelled()) return;
                    raw.append(delta.text());
                    emit(turn, parser.feed(delta.text()), segmenter, sink, speak);
                }, turn.token);
                if (!turn.token.isCancelled()) {
                    emit(turn, parser.finish(), segmenter, sink, speak);
                    if (turn.greetGuard != null && turn.greetGuard.length() > 0) emit(turn, releaseGuard(turn), segmenter, sink, speak);
                }
                recordDirectives(turn, raw);
                if (turn.firstTokenMs < 0 && result.firstTokenMillis() >= 0) turn.firstTokenMs = roundStart + result.firstTokenMillis();
                if (result.cancelled() || turn.token.isCancelled() || result.toolCalls().isEmpty()) break;

                messages.add(ChatMessage.assistantToolCalls(parser.visibleText(), result.toolCalls()));
                for (ToolCallRequest call : result.toolCalls()) {
                    if (turn.token.isCancelled()) break;
                    messages.add(ChatMessage.toolResult(call.name(), runTool(turn, call)));
                }
                if (turn.token.isCancelled()) break;
                if (turn.text.length() > 0 && !Character.isWhitespace(turn.text.charAt(turn.text.length() - 1))) turn.text.append(' ');
            }
            if (speak && !turn.token.isCancelled()) {
                String rest = segmenter.flush();
                if (!rest.isEmpty()) speakParts(turn, rest, sink);
            }
            if (speak) sink.endTurn(turn.id);
            if (!turn.token.isCancelled() && turn.text.toString().isBlank()) {
                throw new AiProviderException(Kind.INVALID_RESPONSE, "Model vrátil prázdnou odpověď.");
            }
        } catch (AiProviderException e) {
            sink.stop();
            turn.status = "error";
            turn.error = e.kind() + ": " + e.getMessage();
            LOG.warning("turn=" + turn.id + " failed kind=" + e.kind() + " message=" + e.getMessage());
            bus.publish(new AiraEvent.TurnFailed(turn.id, e.kind().name(), e.userMessage()));
        } catch (Exception e) {
            sink.stop();
            turn.status = "error";
            turn.error = e.getClass().getSimpleName() + ": " + e.getMessage();
            LOG.log(Level.SEVERE, "turn=" + turn.id + " crashed", e);
            bus.publish(new AiraEvent.TurnFailed(turn.id, Kind.PROVIDER_ERROR.name(),
                    "V AIŘE došlo k neočekávané chybě (" + e.getClass().getSimpleName() + "). Podrobnosti jsou v logu."));
        }
        finish(turn);
    }

    private static final Pattern GREETING = Pattern.compile(
            "^\\s*(ahoj|čau|čauky|nazdar|zdravím|dobrý den|dobrý večer|hej|hezký den)([ ,]+(znovu|zase|tebe|ty))?\\s*[!,.…]+\\s*",
            Pattern.CASE_INSENSITIVE | Pattern.UNICODE_CASE);

    /** Removes an opening greeting the model added in the middle of a conversation ("Ahoj! Historie Prahy…"). */
    static String dropGreeting(String text) {
        Matcher m = GREETING.matcher(text);
        if (!m.find()) return text;
        String rest = text.substring(m.end());
        return rest.isEmpty() ? rest : Character.toUpperCase(rest.charAt(0)) + rest.substring(1);
    }

    private void emit(Turn turn, String visible, SentenceSegmenter segmenter, SpeechSink sink, boolean speak) {
        if (visible.isEmpty()) return;
        if (turn.greetGuard != null) {
            // The prompt says not to greet again; the first ~20 characters wait here so a greeting can be cut.
            turn.greetGuard.append(visible);
            if (turn.greetGuard.length() < 20) return;
            visible = releaseGuard(turn);
            if (visible.isEmpty()) return;
        }
        turn.text.append(visible);
        bus.publish(new AiraEvent.AssistantDelta(turn.id, visible));
        if (speak && !turn.token.isCancelled()) for (String sentence : segmenter.feed(visible)) speakParts(turn, sentence, sink);
    }

    private static String releaseGuard(Turn turn) {
        String text = turn.greetGuard.toString();
        turn.greetGuard = null;
        String cut = dropGreeting(text);
        if (!cut.equals(text)) LOG.info("turn=" + turn.id + " opakovaný pozdrav vynechán: " + text.substring(0, text.length() - cut.length()).strip());
        return cut;
    }

    private void speakParts(Turn turn, String sentence, SpeechSink sink) {
        for (String part : SpeechChunker.split(sentence)) sink.speak(turn.id, part);
    }

    /**
     * Logs the inline directives. A longer action written as a tag ("[[action:dance]]") instead of a tool call
     * is still carried out through the body when the user asked for exactly that action (once per turn, only
     * when no avatar_action ran): the model then says "watch this" and the body really does it.
     */
    private void recordDirectives(Turn turn, CharSequence raw) {
        Matcher m = DIRECTIVE.matcher(raw);
        while (m.find()) {
            String value = m.group(2).toLowerCase(Locale.ROOT);
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("kind", m.group(1).toLowerCase(Locale.ROOT));
            e.put("value", value);
            e.put("inline", true);
            // Only what the user asked for: "I can stretch [[action:stretch]] or bow…" is an offer, not a request.
            if (!turn.avatarToolUsed && !turn.token.isCancelled() && avatar.hasAction(value)
                    && Utterances.asksForAction(turn.userText, value)) {
                turn.avatarToolUsed = true;
                e.put("executed", true);
                Thread.ofVirtual().start(() -> {
                    AvatarBridge.Result r = avatar.execute(JSON.createObjectNode().put("action", value));
                    LOG.info("turn=" + turn.id + " akce ze značky " + value + " ok=" + r.ok());
                    e.put("ok", r.ok());
                });
            }
            turn.avatarEvents.add(e);
        }
    }

    private String runTool(Turn turn, ToolCallRequest call) {
        bus.publish(new AiraEvent.ToolActivity(turn.id, call.name(), "start", ""));
        ui.accept(Map.of("type", "tool.activity", "turnId", turn.id, "tool", call.name(), "phase", "start"));
        long t0 = System.nanoTime();
        boolean ok;
        String content;
        if (AvatarBridge.TOOL.equals(call.name())) {
            turn.avatarToolUsed = true;
            AvatarBridge.Result r = avatar.execute(call.arguments());
            ok = r.ok();
            content = r.message();
            Map<String, Object> e = new LinkedHashMap<>();
            e.put("kind", "avatar_action");
            e.put("value", r.action());
            e.put("ok", r.ok());
            e.put("seconds", r.seconds());
            turn.avatarEvents.add(e);
        } else {
            ToolCallResult r = broker.execute(call, turn.token);
            ok = r.success();
            content = r.content();
        }
        long ms = (System.nanoTime() - t0) / 1_000_000;
        Map<String, Object> log = new LinkedHashMap<>();
        log.put("name", call.name());
        log.put("arguments", String.valueOf(call.arguments()));
        log.put("ok", ok);
        log.put("ms", ms);
        log.put("result", Redactor.preview(content, 600));
        turn.tools.add(log);
        bus.publish(new AiraEvent.ToolActivity(turn.id, call.name(), ok ? "success" : "failed", Redactor.preview(content, 160)));
        ui.accept(Map.of("type", "tool.activity", "turnId", turn.id, "tool", call.name(), "phase", ok ? "success" : "failed",
                "ms", ms));
        LOG.info("turn=" + turn.id + " tool=" + call.name() + " ok=" + ok + " ms=" + ms);
        // Results go back as data; a failure is stated explicitly so the model reports it truthfully.
        return (ok ? "VÝSLEDEK (úspěch): " : "VÝSLEDEK (NEÚSPĚCH – akce se neprovedla): ") + content;
    }

    private void finish(Turn turn) {
        turn.totalMs = (System.nanoTime() - turn.started) / 1_000_000;
        boolean cancelled;
        synchronized (lock) {
            turn.generationDone = true;
            if (active == turn) active = null;
            cancelled = turn.token.isCancelled() || turn.interrupted;
            if (cancelled && !"error".equals(turn.status)) {
                turn.interrupted = true;
                applyInterruption(turn);
            } else if (!"error".equals(turn.status)) {
                turn.status = "complete";
                history.add(ChatMessage.user(turn.userText));
                history.add(ChatMessage.assistant(turn.text.toString().strip()));
                turn.historyIndex = history.size() - 1;
            } else {
                history.add(ChatMessage.user(turn.userText));
                notes.add("Při odpovědi na předchozí zprávu nastala technická chyba a odpověď nedošla celá.");
            }
        }
        String reply = turn.text.toString().strip();
        bus.publish(new AiraEvent.AssistantCompleted(turn.id, reply, cancelled));
        bus.publish(new AiraEvent.TurnMetrics(turn.id, turn.firstTokenMs, turn.totalMs, -1));
        if (cancelled && turn.announced.isEmpty()) ui.accept(Map.of("type", "turn.state", "state", "idle", "turnId", turn.id,
                "interrupted", true));
        LOG.info("turn=" + turn.id + " " + turn.status + " firstTokenMs=" + turn.firstTokenMs + " totalMs=" + turn.totalMs
                + " chars=" + reply.length() + " tools=" + turn.tools.size());
        persist(turn);
    }

    private void persist(Turn turn) {
        if (store == null || turn.assistantRow < 0) return;
        try {
            List<String> parts;
            String spoken;
            synchronized (lock) {
                parts = new ArrayList<>(turn.announced.values());
                spoken = heardText(turn);
            }
            store.finishAssistant(turn.assistantRow, turn.text.toString().strip(), spoken, turn.firstTokenMs, turn.totalMs,
                    turn.status, turn.error, turn.engine, parts, turn.tools, turn.avatarEvents);
        } catch (Exception e) {
            LOG.log(Level.WARNING, "Odpověď se nepodařilo uložit do historie", e);
        }
    }

    private long conversation() throws java.sql.SQLException {
        synchronized (lock) {
            if (conversationId < 0) conversationId = store.newConversation(promptVersion, model());
            return conversationId;
        }
    }

    private String model() { return config.get(Keys.OLLAMA_MODEL); }

    /** Template + body capabilities + the current situation and one-shot notes. Caller holds the lock. */
    private String systemPrompt(Turn turn, boolean toolsUsable) {
        StringBuilder out = new StringBuilder(promptTemplate.replace("{AVATAR_CAPABILITIES}", avatar.promptText()));
        out.append("\n\nAktuální situace\n- Teď je ").append(LocalDateTime.now().format(DATE)).append('.');
        boolean greeted = history.stream().anyMatch(m -> m.role() == cz.aira.ai.api.AiTypes.Role.ASSISTANT);
        out.append(greeted ? "\n- Rozhovor už běží a pozdravili jste se. Nezdrav znovu."
                : "\n- Rozhovor právě začíná. Pozdrav jen tehdy, když tě uživatel pozdravil.");
        out.append(turn.source == TurnSource.VOICE
                ? "\n- Uživatel mluví hlasem; přepis řeči může obsahovat chyby, domysli rozumný význam."
                : "\n- Uživatel píše.");
        if (!toolsUsable) out.append("\n- Nástroje teď nejsou k dispozici; když by byly potřeba, řekni to.");
        else if (broker.specs().isEmpty()) out.append("\n- Internet a soubory teď nejsou k dispozici (nástroje vypnuté).");
        for (String note : notes) out.append("\n- ").append(note);
        return out.toString();
    }

    // ---- for tests -----------------------------------------------------------------------------------

    public boolean idle() {
        synchronized (lock) { return active == null; }
    }

    /** Copy of the context the next turn will send (roles and texts). */
    public List<String> historySnapshot() {
        synchronized (lock) {
            List<String> out = new ArrayList<>();
            for (ChatMessage m : history) out.add(m.role() + ": " + m.content());
            for (String n : notes) out.add("NOTE: " + n);
            return out;
        }
    }

    @Override public void close() {
        interrupt();
        worker.shutdownNow();
        timer.shutdownNow();
    }
}
