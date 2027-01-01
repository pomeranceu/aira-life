package cz.aira.next.p5;

import java.net.InetSocketAddress;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.HashSet;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.function.BooleanSupplier;
import java.util.logging.Logger;

import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import cz.aira.agent.approvals.ApprovalService;
import cz.aira.agent.broker.ToolBroker;
import cz.aira.agent.policy.PathGuard;
import cz.aira.agent.tools.BuiltInTools;
import cz.aira.ai.ollama.OllamaProvider;
import cz.aira.ai.orchestration.ReplyStreamParser;
import cz.aira.core.AiraPaths;
import cz.aira.core.config.AiraConfig;
import cz.aira.core.config.AiraConfig.Keys;
import cz.aira.core.events.AiraEvent;
import cz.aira.core.events.AiraEvent.TurnSource;
import cz.aira.core.events.AiraEventBus;
import cz.aira.memory.MemoryService;
import cz.aira.memory.repository.Database;
import cz.aira.voice.audio.AudioInputService;
import cz.aira.voice.audio.AudioOutputService;
import cz.aira.voice.session.SpeechOutputController;
import cz.aira.voice.session.VoiceSessionController;
import cz.aira.voice.stt.LocalWhisperSttProvider;
import cz.aira.voice.tts.QwenTtsProvider;
import cz.aira.voice.tts.RoutingTtsProvider;
import cz.aira.voice.tts.WindowsSapiTtsProvider;
import cz.aira.voice.vad.EnergyVad;
import cz.aira.voice.vad.VadProvider;

/**
 * P5 prototype: AIRA's core without a window. AIRA's own classes (orchestrator, Ollama provider, reply
 * parser, sentence segmenter, TTS router and clients, speech output queue, VAD, utterance detector,
 * barge-in, STT) are used unchanged from the compiled AIRA 0.8.3; only the two ends are replaced, as
 * architecture 5.2 plans: audio output goes to the character window ({@link UiPcmLine}) and the microphone
 * comes from it ({@code mic.pcm}). One WebSocket on 127.0.0.1, guarded by a token from the environment.
 *
 * <p>Data: its own home ({@code --home}, default {@code D:\AI\AIRA-Next-data\p5-home}) and an in-memory
 * database; AIRA's real data in {@code ~/.aira} is never opened. Conversations: {@link ConversationEngine}
 * (replaces AIRA's orchestrator), stored in {@code conversations.db}; tools: internet (read-only) and files
 * (allowed folders, writing only after the user confirms in the window).
 */
public final class CoreGateway extends WebSocketServer {
    private static final Logger LOG = Logger.getLogger("aira.p5.gateway");
    private static final ObjectMapper JSON = new ObjectMapper();
    static final byte FRAME_SPEECH = 1;
    static final byte FRAME_MIC = 2;

    private final byte[] token;
    private final Object sendLock = new Object();
    private volatile WebSocket client;

    private final AiraEventBus bus = new AiraEventBus();
    private final AiraConfig config;
    private final AvatarBridge avatar = new AvatarBridge(this::sendJson);
    private final MusicTools music = new MusicTools(this::sendJson);
    private SpeechTrace trace;
    private final ConversationStore store;
    private final ConversationEngine engine;
    private final ToolBroker broker;
    private final DesktopTools.Lines memoryNotes;
    private Life life; // null without the window's brain
    private final Hand hand = new Hand(Path.of(System.getProperty("aira.p5.apps", "tools/apps.ps1")).resolveSibling("icons.ps1"), m -> sendJsonIf(() -> true, m));
    private DesktopTools.Lists lists;
    private DesktopTools.ShowDraft draft;
    /**
     * -Daira.p5.brain=window: the window chooses the brain. Either it talks to Gemini Live itself and the core only runs
     * tools, or it sends brain.set and the core talks to NVIDIA / the local model ({@link OpenAiProvider}).
     */
    private final boolean windowBrain = "window".equals(System.getProperty("aira.p5.brain"));
    private final Eyes eyes;
    private final OpenAiProvider openAi;
    private final java.util.concurrent.ExecutorService toolCalls = java.util.concurrent.Executors.newCachedThreadPool(r -> {
        Thread t = new Thread(r, "aira-tool-call");
        t.setDaemon(true);
        return t;
    });
    private final SpeechOutputController speech;
    private final VoiceSessionController voice;
    private final Map<String, CompletableFuture<Boolean>> approvals = new ConcurrentHashMap<>();
    private final CueTracker cues = new CueTracker(() -> avatar.emotions(), () -> {
        Set<String> all = new HashSet<>(ReplyStreamParser.ACTIONS);
        all.addAll(avatar.gestures());
        return all;
    });
    private final UiPcmLine.Counter played = new UiPcmLine.Counter();
    private volatile AudioInputService.FrameListener micListener;
    /** Only in the call window; elsewhere every utterance is for her. */
    private final Attention attention = new Attention(() -> System.nanoTime() / 1_000_000,
            awake -> sendJson(Map.of("type", "attention", "awake", awake)));
    /** Gemini Live is asleep in the window: the core only waits for her name and does not answer. */
    private volatile boolean wakeOnly;
    private volatile long sttMs;
    private volatile Drawing drawing;
    /** The talk runs over Gemini Live, which only speaks: a text model with the same key draws. */
    private volatile boolean liveDraws;

    CoreGateway(int port, String token, Path home) throws Exception {
        super(new InetSocketAddress("127.0.0.1", port));
        this.token = token.getBytes();
        setReuseAddr(true);
        Files.createDirectories(home);
        trace = new SpeechTrace(home.resolve("trace"));
        AiraPaths paths = new AiraPaths(home);
        config = AiraConfig.load(paths.configFile());
        if (config.get(Keys.OLLAMA_MODEL).isBlank()) config.set(Keys.OLLAMA_MODEL, "qwen3.5:9b");

        // End of a spoken sentence: 800 ms of silence cut users off mid-thought (live test); 1100 ms plus the
        // fragment merge in ConversationEngine. -Daira.p5.vadSilenceMs overrides.
        config.set(Keys.VAD_SILENCE_MS, System.getProperty("aira.p5.vadSilenceMs", "1100"));
        // Qwen voice is English (P3 decision); "auto" let the server guess the language per sentence.
        if ("auto".equals(config.get(Keys.TTS_LANGUAGE))) config.set(Keys.TTS_LANGUAGE, "english");
        // AIRA's 0.7 again: at 0.5 the model copied its own previous replies word for word in live use ("Jojo, jo! ..."
        // three times in a row, 2026-11-19). -Daira.p5.temperature overrides.
        config.set(Keys.AI_TEMPERATURE, System.getProperty("aira.p5.temperature", "0.7"));
        // Context for dozens of messages: AIRA's default window was 24 messages (12 turns), so a fact from earlier in a
        // longer talk was gone. 60 messages fit easily into 16k tokens with the short prompt.
        config.set(Keys.AI_CONTEXT_MESSAGES, System.getProperty("aira.p5.contextMessages", "60"));
        config.set(Keys.AI_NUM_CTX, System.getProperty("aira.p5.numCtx", "16384"));

        MemoryService memory = new MemoryService(Database.openInMemory(), config, bus);
        ApprovalService approvalService = new ApprovalService();
        approvalService.setHandler(this::askApproval);
        boolean toolsOn = Boolean.parseBoolean(System.getProperty("aira.p5.tools", "true"));
        broker = new ToolBroker(approvalService, memory.audit(), () -> toolsOn);
        memoryNotes = new DesktopTools.Lines(home.resolve("pamet.txt"));
        registerTools(broker, paths);
        OllamaProvider ollama = new OllamaProvider(() -> new OllamaProvider.Settings(config.get(Keys.OLLAMA_BASE_URL),
                Duration.ofSeconds(config.getInt(Keys.AI_CONNECT_TIMEOUT_S, 1, 60)),
                Duration.ofSeconds(config.getInt(Keys.AI_REQUEST_TIMEOUT_S, 5, 3600)),
                Duration.ofSeconds(config.getInt(Keys.AI_STALL_TIMEOUT_S, 5, 3600))));
        openAi = new OpenAiProvider(System.getProperty("aira.p5.brainUrl", "https://integrate.api.nvidia.com/v1"),
                System.getProperty("aira.p5.geminiUrl", "https://generativelanguage.googleapis.com/v1beta/openai"), ollama);
        OpenAiProvider local = openAi;
        eyes = new Eyes(() -> new Eyes.Target(config.get(Keys.OLLAMA_BASE_URL), local.localModel(), config.getInt(Keys.AI_NUM_CTX, 0, 1_000_000)));
        eyes.self(() -> new Eyes.Self(avatar.spot(), avatar.look()));
        if (windowBrain) {
            drawing = new Drawing(openAi, () -> liveDraws ? "gemini-3.5-flash-lite" : config.get(Keys.OLLAMA_MODEL), avatar::look, m -> sendJsonIf(() -> true, m));
            registerDesktopTools(home, paths);
            broker.register(eyes);
        }
        ConversationStore opened = null;
        try {
            opened = new ConversationStore(home.resolve("conversations.db"));
        } catch (java.sql.SQLException e) {
            LOG.warning("Historie konverzací se neotevřela, běžím bez ní: " + e.getMessage());
        }
        store = opened;
        engine = new ConversationEngine(config, bus, cues.provider(new ScriptOrModelProvider(windowBrain ? openAi : ollama)), broker, avatar, store,
                Path.of(System.getProperty("aira.p5.prompt", "prompts/aira-system.cs.txt")), this::sendJson, trace);
        if (windowBrain) {
            life = new Life(home.resolve("zivot.json"));
            engine.setLife(life);
            engine.setTease(this::tease);
            engine.setEyes(eyes);
        }
        if (lists != null) {
            engine.setOpenList(lists::open);
            engine.setOpenDraft(draft::open, () -> draft.usedAt() > lists.usedAt());
            engine.setFacts(() -> { try { return memoryNotes.all(); } catch (java.io.IOException e) { return java.util.List.of(); } });
        }

        // TTS exactly as AIRA wires it; each engine tagged so the window knows whose voice (lip-sync profile).
        Duration ttsTimeout = Duration.ofSeconds(config.getInt(Keys.TTS_TIMEOUT_S, 5, 600));
        String neuralEngine = config.get(Keys.TTS_NEURAL_ENGINE).trim().toLowerCase();
        var neural = AnnouncingTts.tagged(new QwenTtsProvider("neural-tts", "Neuronový hlas", () -> new QwenTtsProvider.Settings(
                "xtts".equals(neuralEngine) ? config.get(Keys.TTS_XTTS_BASE_URL) : voiceUrl(config.get(Keys.TTS_NEURAL_VOICE)),
                config.get(Keys.TTS_NEURAL_VOICE), config.get(Keys.PERSONA_LANGUAGE), ttsTimeout, Optional.empty())), neuralEngine);
        var qwen = AnnouncingTts.tagged(new QwenTtsProvider(() -> new QwenTtsProvider.Settings(config.get(Keys.TTS_BASE_URL),
                config.get(Keys.TTS_VOICE), config.get(Keys.TTS_LANGUAGE), ttsTimeout, Optional.empty())), "qwen");
        // AIRA's router falls back to the Windows voice (Czech: "Jakub") when the neural voice is unreachable; in
        // live use Pocket TTS had stopped and AIRA silently spoke as Jakub. AIRA Next: no automatic Windows voice;
        // the failure is reported (window + log). -Daira.p5.windowsVoice=true restores the fallback.
        var sapi = new WindowsSapiTtsProvider(() -> new WindowsSapiTtsProvider.Settings(
                config.get(Keys.TTS_WINDOWS_VOICE), config.get(Keys.PERSONA_LANGUAGE), config.getInt(Keys.TTS_WINDOWS_RATE, -10, 10)));
        // English (the local model): Pocket too, and unlike Czech the Windows voice may stand in for it.
        var windows = AnnouncingTts.tagged(Boolean.getBoolean("aira.p5.windowsVoice") ? sapi : noWindowsVoice(sapi, this::english), "sapi");
        var router = new RoutingTtsProvider(() -> new RoutingTtsProvider.Settings(
                RoutingTtsProvider.parseMode(config.get(Keys.TTS_PROVIDER)), config.get(Keys.PERSONA_LANGUAGE),
                neuralEngine.equals("pocket") ? java.util.Set.of("cs", "en") : RoutingTtsProvider.neuralLanguages(neuralEngine)), neural, qwen, windows);
        // Czech replies go to the Czech voice (router: persona language); that voice gets numbers as words etc.
        java.util.function.UnaryOperator<String> voiceText = raw -> {
            String text = raw.replaceAll("\\[\\[[^\\]]*]]", " ").replaceAll(" {2,}", " ").strip(); // feelings the model made up ("[[huff]]") were read aloud
            return config.get(Keys.PERSONA_LANGUAGE).toLowerCase().startsWith("cs") ? TtsText.forCzechVoice(text) : text;
        };
        var tts = new AnnouncingTts(router, cues, this::sendJsonIf,
                engineId -> "qwen".equals(engineId) ? "en" : config.get(Keys.PERSONA_LANGUAGE), engine::onAnnounced,
                voiceText, trace, Boolean.getBoolean("aira.p5.verifySpeech") ? this::verifySpeech : null);
        AudioOutputService output = new AudioOutputService(() -> new UiPcmLine(played, new UiPcmLine.Window() {
            @Override public void pcm(long generation, byte[] data, int offset, int length) { sendPcm(generation, data, offset, length); }
            @Override public void flush(long generation) { sendJson(Map.of("type", "speech.flush", "gen", generation)); }
        }));
        speech = new SpeechOutputController(tts, output, bus, () -> true);
        engine.setSpeechSink(cues.sink(speech));
        var neuralHealth = neural.health(); // which voice will Czech replies use?
        if (neuralHealth.available()) LOG.info("Český hlas: " + neuralEngine + " (" + neuralHealth.message() + ")");
        else LOG.severe("Český hlas " + neuralEngine + " není dostupný: " + neuralHealth.message()
                + ". AIRA bude bez hlasu, dokud neběží (services\\Start-AIRA-Next-Backends.ps1).");

        var stt = new LocalWhisperSttProvider(() -> new LocalWhisperSttProvider.Settings(config.get(Keys.STT_BASE_URL),
                Duration.ofSeconds(config.getInt(Keys.STT_TIMEOUT_S, 5, 600))));
        voice = new VoiceSessionController(config, bus, new VoiceSessionController.Microphone() {
            @Override public void start(String deviceName, AudioInputService.FrameListener listener) { micListener = listener; }
            @Override public void stop() { micListener = null; }
            @Override public String activeDevice() { return "okno postavy (WebAudio, potlačení ozvěny)"; }
        }, speakingGate(new EnergyVad(() -> config.getDouble(Keys.VAD_SENSITIVITY, 0, 1))), stt, speech,
                this::onTranscript, engine::interrupt);
        forwardEvents();
        if (windowBrain) {
            var clock = java.util.concurrent.Executors.newSingleThreadScheduledExecutor(r -> {
                Thread t = new Thread(r, "aira-attention");
                t.setDaemon(true);
                return t;
            });
            clock.scheduleWithFixedDelay(() -> attention.tick(speech.isSpeaking()), 1, 1, java.util.concurrent.TimeUnit.SECONDS);
        }
        if (!windowBrain) engine.warmUp();
    }

    private final java.util.concurrent.ExecutorService verifyWorker = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
        Thread t = new Thread(r, "aira-speech-verify");
        t.setDaemon(true);
        return t;
    });
    private final java.net.http.HttpClient http = java.net.http.HttpClient.newHttpClient();

    /**
     * Test mode (-Daira.p5.verifySpeech=true): the audio of each sentence is transcribed by the STT bridge and
     * compared with the text the voice got, so a word the voice skipped shows up in the trace ("tts.verify").
     * The audio stays in memory only.
     */
    private void verifySpeech(long seq, String voiceText, byte[] pcm, int rate) {
        verifyWorker.execute(() -> {
            try {
                // 0.3 s of silence around: Whisper's VAD filter clipped words starting at the very first sample
                // ("Máš" heard as "Znáš"); with padding the same audio was transcribed correctly.
                byte[] padded = new byte[pcm.length + 2 * (rate * 3 / 10) * 2];
                System.arraycopy(pcm, 0, padded, (rate * 3 / 10) * 2, pcm.length);
                java.io.ByteArrayOutputStream wav = new java.io.ByteArrayOutputStream();
                javax.sound.sampled.AudioFormat format = new javax.sound.sampled.AudioFormat(rate, 16, 1, true, false);
                javax.sound.sampled.AudioSystem.write(new javax.sound.sampled.AudioInputStream(new java.io.ByteArrayInputStream(padded),
                        format, padded.length / 2), javax.sound.sampled.AudioFileFormat.Type.WAVE, wav);
                var req = java.net.http.HttpRequest.newBuilder(java.net.URI.create(config.get(Keys.STT_BASE_URL).replaceAll("/+$", "")
                        + "/v1/transcribe?language=" + config.get(Keys.PERSONA_LANGUAGE))).header("Content-Type", "audio/wav")
                        .POST(java.net.http.HttpRequest.BodyPublishers.ofByteArray(wav.toByteArray())).build();
                String heard = JSON.readTree(http.send(req, java.net.http.HttpResponse.BodyHandlers.ofString()).body()).path("text").asText("");
                java.util.List<String> missing = SpeechTrace.missing(voiceText, heard);
                trace.log("tts.verify", "seq", seq, "voiceText", voiceText, "heard", heard, "missing", missing);
                engine.onVerified(seq, missing, heard);
            } catch (Exception e) {
                trace.log("tts.verify", "seq", seq, "error", e.toString());
            }
        });
    }

    /** Stands in for the Windows voice: never speaks, so the neural voice's own error is what gets reported. */
    static cz.aira.voice.tts.TtsProvider noWindowsVoice(cz.aira.voice.tts.TtsProvider sapi) { return noWindowsVoice(sapi, () -> false); }

    static cz.aira.voice.tts.TtsProvider noWindowsVoice(cz.aira.voice.tts.TtsProvider sapi, java.util.function.BooleanSupplier allowed) {
        return new cz.aira.voice.tts.TtsProvider() {
            @Override public String id() { return allowed.getAsBoolean() ? sapi.id() : "windows-off"; }
            @Override public TtsHealth health() { return allowed.getAsBoolean() ? sapi.health() : new TtsHealth(false, "hlas Windows je v AIRA Next vypnutý", 0); }
            @Override public java.util.List<String> listVoices() { return java.util.List.of(); }
            @Override public boolean streamsAudio() { return false; }
            @Override public TtsResult synthesize(String text, PcmSink sink, cz.aira.core.cancellation.CancellationToken token)
                    throws TtsException {
                if (allowed.getAsBoolean()) return sapi.synthesize(text, sink, token);
                throw new TtsException("hlas Windows je vypnutý", false, null);
            }
        };
    }

    /**
     * Tools the model may use: internet (read-only) and files. Reading is limited to the allowed folders
     * (config {@code tools.allowedDirectories}) plus AIRA's workspace; writing only into the workspace and
     * only after the user confirms it in the window (risk MEDIUM -> {@link #askApproval}).
     */
    private void registerTools(ToolBroker broker, AiraPaths paths) throws java.io.IOException {
        Path workspace = config.get(Keys.TOOLS_WORKSPACE).isBlank() ? paths.workspace() : Path.of(config.get(Keys.TOOLS_WORKSPACE));
        Files.createDirectories(workspace);
        java.util.function.Supplier<java.util.List<Path>> allowed = () -> {
            java.util.List<Path> out = new java.util.ArrayList<>();
            out.add(workspace);
            for (String dir : config.getList(Keys.TOOLS_ALLOWED_DIRS)) {
                try {
                    Path p = Path.of(dir);
                    if (p.isAbsolute()) out.add(p);
                } catch (java.nio.file.InvalidPathException ignored) { /* skipped */ }
            }
            return out;
        };
        PathGuard guard = new PathGuard(allowed);
        broker.register(new WebTools.Search());
        broker.register(new WebTools.Read());
        broker.register(new BuiltInTools.ListDirectory(guard));
        broker.register(new BuiltInTools.SearchFiles(guard));
        broker.register(new BuiltInTools.ReadTextFile(guard));
        broker.register(new BuiltInTools.CreateTextFile(() -> workspace));
        broker.register(new WebTools.Videos());
        broker.register(music.new Play());
        broker.register(music.new Stop());
        broker.register(new MusicTools.YouTubeOpen());
        LOG.info("Nástroje: web_search, web_read, music_play, music_stop, youtube_open, soubory v " + allowed.get());
    }

    private void registerDesktopTools(Path home, AiraPaths paths) throws java.io.IOException {
        broker.register(new DesktopTools.OpenApp(hand));

        broker.register(DesktopTools.openUrl());
        AppControl.tools(Path.of(System.getProperty("aira.p5.apps", "tools/apps.ps1")), hand, this::confirm).forEach(broker::register);
        broker.register(hand.new Show(Path.of(System.getProperty("aira.p5.apps", "tools/apps.ps1"))));
        Files.createDirectories(paths.workspace());
        Path desktop = Path.of(System.getProperty("aira.p5.desktop", javax.swing.filechooser.FileSystemView.getFileSystemView().getHomeDirectory().getPath()));
        broker.register(new DesktopTools.OpenFile(java.util.List.of(desktop, javax.swing.filechooser.FileSystemView.getFileSystemView().getDefaultDirectory().toPath(), Path.of(System.getProperty("user.home"), "Downloads")), f -> {
            hand.toIcon(f.getFileName().toString(), true, null);
            DesktopTools.openWith(f);
        }));
        Path notepad = Path.of(System.getProperty("aira.p5.apps", "tools/apps.ps1")).resolveSibling("notepad.ps1");
        draft = new DesktopTools.ShowDraft(paths.workspace(), desktop, DesktopTools.notepadDraft(notepad));
        broker.register(draft);
        broker.register(drawing);
        broker.register(drawing.new Writing());
        DesktopTools.tasks(new DesktopTools.Lines(home.resolve("ukoly.txt"))).forEach(broker::register);
        lists = new DesktopTools.Lists(home.resolve("seznamy"), desktop, DesktopTools.notepad(notepad));
        broker.register(lists);
        broker.register(DesktopTools.remember(memoryNotes));
        broker.register(new DesktopTools.ObsScene(Path.of(System.getenv("APPDATA"), "obs-studio", "plugin_config", "obs-websocket", "config.json")));
    }

    /** Runs a tool the window's model asked for, through the same broker (checks, approval, audit). */
    private void toolCall(JsonNode m) {
        long t0 = System.nanoTime();
        if (m.hasNonNull("key")) {
            openAi.setKey(m.path("key").asText());
            liveDraws = true;
        }
        var result = broker.execute(new cz.aira.ai.api.AiTypes.ToolCallRequest(m.path("name").asText(), m.path("args")),
                new cz.aira.core.cancellation.CancellationToken());
        trace.log("live.tool", "name", m.path("name").asText(), "ok", result.success(), "ms", (System.nanoTime() - t0) / 1_000_000);
        sendJson(Map.of("type", "tool.result", "id", m.path("id").asText(), "ok", result.success(), "content", result.content()));
    }

    /** The same question from inside a tool that is LOW risk except for this one step. */
    private boolean confirm(String action) {
        CompletableFuture<Boolean> answer = question(java.util.UUID.randomUUID().toString(), "app_click", "MEDIUM", action);
        try {
            return answer.get(60, java.util.concurrent.TimeUnit.SECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException e) {
            return false;
        } finally {
            answer.complete(false);
        }
    }

    /** MEDIUM/HIGH tool call: the window shows the exact action and the user confirms or refuses it. */
    private CompletableFuture<Boolean> askApproval(ApprovalService.ApprovalRequest request) {
        return question(request.token(), request.toolName(), request.risk().name(), request.actionPreview());
    }

    private CompletableFuture<Boolean> question(String id, String tool, String risk, String action) {
        CompletableFuture<Boolean> answer = new CompletableFuture<>();
        if (client == null) {
            answer.complete(false);
            return answer;
        }
        approvals.put(id, answer);
        answer.whenComplete((v, e) -> approvals.remove(id));
        sendJson(Map.of("type", "approval.request", "id", id, "tool", tool, "risk", risk, "action", action));
        engine.askToConfirm(); // she waited 34 s in silence for a click the user did not know about
        return answer;
    }

    /**
     * AIRA raises the VAD threshold 3x while she speaks, because in the old app her own voice from the
     * speakers reached the microphone unfiltered. Here the window removes it first (browser echo
     * cancellation), and with 3x only ~72 % of a user's speech frames counted, so barge-in took 1.5-5 s
     * (P5 measurement). The factor while speaking is therefore a setting of this adapter (default 1.5,
     * -Daira.p5.speakingGate=3 restores AIRA's behaviour); VoiceSessionController is unchanged.
     */
    static VadProvider speakingGate(VadProvider inner) {
        double gate = Double.parseDouble(System.getProperty("aira.p5.speakingGate", "1.5"));
        LOG.info("Práh VAD při řeči AIRY: " + gate + "x");
        return new VadProvider() {
            @Override public VadFrame analyze(byte[] pcm, double requested) { return inner.analyze(pcm, requested > 1 ? gate : requested); }
            @Override public void reset() { inner.reset(); }
        };
    }

    /** Talk that is not for her is dropped here: not shown, not written to the trace, not sent to any model. */
    private void onTranscript(String text) {
        if (wakeOnly) {
            if (Attention.named(text)) sendJson(Map.of("type", "wake", "text", text));
            return;
        }
        if (windowBrain && !attention.accepts(text)) return;
        trace.log("transcript", "text", text, "sttMs", sttMs);
        sendJson(Map.of("type", "transcript", "text", text, "sttMs", sttMs));
        engine.onTranscript(text);
    }

    private boolean english() { return config.get(Keys.PERSONA_LANGUAGE).startsWith("en"); }

    private volatile String wantedVoice = "";

    /** The service that has this voice: the anime ones run on the graphics card in their own (services/tts, engine qwen). */
    private String voiceUrl(String voice) {
        return voice.startsWith("anime-") ? "http://127.0.0.1:8768" : config.get(Keys.TTS_NEURAL_BASE_URL).replaceAll("/+$", "");
    }

    /** The voice chosen in the window, a name known to the Pocket server. */
    private void setVoice(String voice, String lang, boolean sample) {
        wantedVoice = voice;
        try {
            var req = java.net.http.HttpRequest.newBuilder(java.net.URI.create(voiceUrl(voice) + "/v1/audio/voices/prepare"))
                    .timeout(Duration.ofSeconds(90)).POST(java.net.http.HttpRequest.BodyPublishers.ofString(
                            JSON.createObjectNode().put("voice", voice).put("language", lang).toString())).build();
            java.net.http.HttpResponse<String> res = null;
            for (int left = 60; res == null; left--) try { // the anime voices load up to two minutes after the core starts
                res = java.net.http.HttpClient.newHttpClient().send(req, java.net.http.HttpResponse.BodyHandlers.ofString());
            } catch (java.net.ConnectException e) {
                if (left == 0 || !voice.equals(wantedVoice)) throw e;
                Thread.sleep(2000);
            }
            if (res.statusCode() != 200) throw new java.io.IOException(res.body());
        } catch (Exception e) {
            LOG.warning("Hlas " + voice + " se nepodařilo připravit: " + e.getMessage());
            sendJson(Map.of("type", "voice.error", "voice", voice));
            return;
        }
        if (!voice.equals(wantedVoice)) return; // another one was chosen meanwhile
        config.set(Keys.TTS_NEURAL_VOICE, voice);
        sendJson(Map.of("type", "voice.ready", "voice", voice));
        if (!sample || !engine.idle() || speech.isSpeaking()) return;
        speakLanguage(lang);
        String id = "voice-sample-" + System.nanoTime(); // an id that was stopped once stays silent
        speech.speak(id, english() ? "Hi, this is how I sound now. Do you like it?" : "Ahoj, takhle teď zním, líbí se ti to?");
        speech.endTurn(id);
    }

    private void sendMemory() throws java.io.IOException {
        sendJson(Map.of("type", "memory", "facts", memoryNotes.all(), "diary", life == null ? java.util.List.of() : life.memories()));
    }

    /** Which services on this computer answer (any answer means it runs), for the window to say what is missing. */
    private void health() {
        String searx = System.getenv("AIRA_SEARXNG_URL");
        Map<String, String> urls = Map.of("ears", config.get(Keys.STT_BASE_URL), "voice", voiceUrl(config.get(Keys.TTS_NEURAL_VOICE)),
                "local", config.get(Keys.OLLAMA_BASE_URL), "search", searx == null || searx.isBlank() ? "http://127.0.0.1:8888" : searx);
        Map<String, java.util.concurrent.CompletableFuture<Boolean>> asked = new LinkedHashMap<>();
        urls.forEach((id, url) -> asked.put(id, http.sendAsync(java.net.http.HttpRequest.newBuilder(java.net.URI.create(url)).timeout(Duration.ofSeconds(3)).build(),
                java.net.http.HttpResponse.BodyHandlers.discarding()).handle((r, e) -> e == null)));
        Map<String, Object> runs = new LinkedHashMap<>();
        asked.forEach((id, answer) -> runs.put(id, answer.join()));
        sendJson(Map.of("type", "health", "runs", runs));
    }

    private void listVoices() {
        try {
            var req = java.net.http.HttpRequest.newBuilder(java.net.URI.create(config.get(Keys.TTS_NEURAL_BASE_URL).replaceAll("/+$", "") + "/v1/audio/voices"))
                    .timeout(Duration.ofSeconds(5)).build();
            sendJson(Map.of("type", "voices", "voices", JSON.readTree(
                    java.net.http.HttpClient.newHttpClient().send(req, java.net.http.HttpResponse.BodyHandlers.ofString()).body()).path("voices")));
        } catch (Exception e) {
            LOG.warning("Seznam hlasů nejde načíst: " + e.getMessage());
        }
    }

    /** The chat model pushed Whisper out of the graphics memory: bring it back before the user speaks. */
    private void warmStt() {
        Thread.ofVirtual().start(() -> {
            try {
                var req = java.net.http.HttpRequest.newBuilder(java.net.URI.create(config.get(Keys.STT_BASE_URL).replaceAll("/+$", "") + "/v1/warm"))
                        .timeout(Duration.ofSeconds(60)).POST(java.net.http.HttpRequest.BodyPublishers.noBody()).build();
                LOG.info("Přepis řeči zahřátý: " + java.net.http.HttpClient.newHttpClient().send(req, java.net.http.HttpResponse.BodyHandlers.ofString()).body());
            } catch (Exception e) {
                LOG.info("Přepis řeči se nepodařilo zahřát: " + e.getMessage());
            }
        });
    }

    /** Listening, replies and voice in one language: Czech, or English for the local model. */
    private void speakLanguage(String lang) {
        config.set(Keys.STT_LANGUAGE, lang);
        config.set(Keys.PERSONA_LANGUAGE, lang);
    }

    private boolean ignoring() { return windowBrain && !attention.awake(); }

    /** Core events -> protocol messages for the character window (architecture 4.3). */
    private void forwardEvents() {
        bus.subscribe(AiraEvent.TurnStarted.class, e -> {
            cues.reset();
            sendJson(Map.of("type", "turn.state", "state", "thinking", "turnId", e.turnId(), "source", e.source().name()));
        });
        bus.subscribe(AiraEvent.AssistantDelta.class, e -> sendJson(Map.of("type", "chat.delta", "turnId", e.turnId(), "text", e.text())));
        bus.subscribe(AiraEvent.AssistantCompleted.class, e -> sendJson(Map.of("type", "chat.done", "turnId", e.turnId(),
                "text", e.fullText(), "cancelled", e.cancelled())));
        bus.subscribe(AiraEvent.EmotionSuggested.class, e -> sendJson(Map.of("type", "avatar.cue", "turnId", e.turnId(),
                "emotion", e.emotion(), "action", e.avatarAction())));
        bus.subscribe(AiraEvent.TurnFailed.class, e -> sendJson(Map.of("type", "turn.state", "state", "error",
                "turnId", e.turnId(), "message", e.userMessage())));
        bus.subscribe(AiraEvent.SpeechStarted.class, e -> sendJson(Map.of("type", "turn.state", "state", "speaking", "turnId", e.turnId())));
        bus.subscribe(AiraEvent.SpeechFinished.class, e -> sendJson(Map.of("type", "turn.state", "state", "idle",
                "turnId", e.turnId(), "interrupted", e.interrupted())));
        bus.subscribe(AiraEvent.ListeningChanged.class, e -> {
            if (e.listening()) attention.userStarts();
            engine.onListening(e.listening());
            if (!ignoring()) sendJson(Map.of("type", "turn.state", "state", e.listening() ? "user_speaking" : "transcribing"));
        });
        bus.subscribe(AiraEvent.TranscriptReady.class, e -> sttMs = e.sttMillis());
        bus.subscribe(AiraEvent.BargeIn.class, e -> sendJson(Map.of("type", "barge", "stopMs", e.stopMillis())));
        bus.subscribe(AiraEvent.MicrophoneStateChanged.class, e -> sendJson(Map.of("type", "mic.state", "open", e.capturing())));
        bus.subscribe(AiraEvent.SpeechMetrics.class, e -> sendJson(Map.of("type", "metrics", "firstAudioMs", e.firstAudioMillis(),
                "ttsFirstByteMs", e.ttsFirstByteMillis())));
        bus.subscribe(AiraEvent.TurnMetrics.class, e -> sendJson(Map.of("type", "metrics", "firstTokenMs", e.firstTokenMillis(),
                "totalMs", e.totalMillis())));
        bus.subscribe(AiraEvent.VoiceError.class, e -> {
            trace.log("voice.error", "message", e.userMessage());
            if (!ignoring() || !e.userMessage().startsWith("Nerozuměla")) sendJson(Map.of("type", "error", "message", e.userMessage()));
        });
        bus.subscribe(AiraEvent.SpeechFailed.class, e -> sendJson(Map.of("type", "error", "message", e.userMessage())));
    }

    // ---- WebSocket ----------------------------------------------------------------------------------

    @Override public void onOpen(WebSocket conn, ClientHandshake handshake) {
        String query = handshake.getResourceDescriptor();
        String given = query.contains("token=") ? query.substring(query.indexOf("token=") + 6).split("&")[0] : "";
        if (!MessageDigest.isEqual(token, given.getBytes())) {
            LOG.warning("Odmítnuto spojení bez platného tokenu");
            conn.close(4401, "unauthorized");
            return;
        }
        WebSocket old = client;
        client = conn;
        if (old != null && old != conn) old.close(4000, "replaced");
        sendJson(Map.of("type", "hello", "v", 1, "frameSpeech", FRAME_SPEECH, "frameMic", FRAME_MIC));
    }

    @Override public void onMessage(WebSocket conn, String text) {
        if (conn != client) return;
        try {
            JsonNode m = JSON.readTree(text);
            switch (m.path("type").asText()) {
                case "attention.claps" -> {
                    if (!windowBrain || attention.awake()) return;
                    attention.wake();
                    engine.submit(english() ? "(The user clapped three times to call you. Answer with one short sentence.)"
                            : "(Uživatel třikrát tleskl, tím tě volá. Ozvi se mu jednou krátkou větou.)", TurnSource.TEXT);
                }
                case "chat.send" -> engine.submit(m.path("text").asText(""), TurnSource.TEXT);
                case "chat.own" -> { // she speaks up on her own; never while asleep
                    if (m.path("call").asBoolean()) attention.wake(); // the call button works without a microphone too
                    if (!windowBrain || attention.awake() || m.path("asleep").asBoolean()) engine.speakUp(m.path("text").asText(""), m.path("first").asText(""));
                }
                case "life" -> engine.live(attention.awake(), m.path("level").asInt(2), act -> sendJson(Map.of("type", "life.done", "act", act)));
                case "tease" -> toolCalls.execute(() -> { // Gemini Live has no Life in the core
                    String act = m.path("act").asText();
                    sendJson(Map.of("type", "tease.done", "act", act, "ok", Life.TEASES.contains(act) && tease(act)));
                });
                case "eyes" -> eyes.open(m.path("on").asBoolean(false));
                case "hand" -> hand.use(m.path("on").asBoolean(false));
                case "point.done" -> hand.arrived(m.path("id").asText(), m.path("ok").asBoolean());
                case "chat.new" -> {
                    engine.newConversation();
                    if (m.path("forget").asBoolean() && store != null) store.forget();
                }
                case "memory.list" -> sendMemory();
                case "memory.set" -> {
                    if (!m.path("diary").asBoolean()) memoryNotes.replace(m.path("old").asText(""), m.path("text").asText(""));
                    else if (life != null) life.forget(m.path("old").asText());
                    sendMemory();
                }
                case "health.check" -> toolCalls.execute(this::health);
                case "turn.stop" -> engine.interrupt();
                case "speech.played" -> played.played(m.path("gen").asLong(), m.path("bytes").asLong());
                case "speech.heard" -> {
                    trace.log("heard", "seq", m.path("seq").asLong());
                    engine.onHeard(m.path("seq").asLong());
                }
                case "avatar.capabilities" -> {
                    avatar.capabilities(m);
                    music.windowOpen(true);
                    if (!windowBrain) engine.warmUp(); // the body is part of the fixed prompt: let the model process it now
                    LOG.info("Tělo: " + avatar.promptText().replace('\n', ' '));
                }
                case "brain.pick" -> {
                    openAi.setKey(m.path("key").asText(""));
                    var models = new java.util.ArrayList<String>();
                    m.path("models").forEach(x -> models.add(x.asText()));
                    toolCalls.execute(() -> {
                        var pick = openAi.pick(models, eyes.visible(broker.specs()));
                        trace.log("brain.pick", "model", String.valueOf(pick.model()), "ms", pick.millis(), "refused", pick.refused(), "answers", pick.answers());
                        sendJson(Map.of("type", "brain.picked", "model", pick.model() == null ? "" : pick.model(), "refused", pick.refused()));
                    });
                }
                case "draw.open" -> drawing.opened(m.path("ok").asBoolean());
                case "brain.set" -> {
                    liveDraws = false;
                    openAi.setKey(m.path("key").asText(""));
                    config.set(Keys.OLLAMA_MODEL, m.path("model").asText());
                    speakLanguage("en".equals(m.path("lang").asText()) ? "en" : "cs");
                    engine.setRivalNote(m.path("rival").asText(""));
                    engine.setPersona(m.path("prompt").asText(), !m.path("model").asText().equals(OpenAiProvider.LOCAL));
                    if (m.path("model").asText().equals(OpenAiProvider.LOCAL)) engine.warmUp(this::warmStt); // loading took 10 s in the first reply
                }
                case "voices.list" -> toolCalls.execute(this::listVoices);
                case "voice.set" -> toolCalls.execute(() -> setVoice(m.path("voice").asText(), "en".equals(m.path("lang").asText()) ? "en" : "cs", m.path("sample").asBoolean()));
                case "tools.list" -> sendJson(Map.of("type", "tools.specs", "tools", eyes.visible(broker.specs()), "memory", memoryNotes.all()));
                case "tool.call" -> toolCalls.execute(() -> toolCall(m));
                case "avatar.result" -> avatar.result(m);
                case "music.state" -> music.state(m);
                case "avatar.state" -> avatar.state(m);
                case "avatar.event" -> avatar.event(m);
                case "approval.answer" -> {
                    CompletableFuture<Boolean> f = approvals.get(m.path("id").asText());
                    if (f != null) f.complete(m.path("approved").asBoolean(false));
                }
                case "history.list", "history.search", "history.export", "history.messages" -> history(m);
                case "mic.start" -> {
                    wakeOnly = "wake".equals(m.path("mode").asText());
                    if (wakeOnly) speakLanguage("cs"); // Gemini Live
                    if (windowBrain && !wakeOnly) attention.wake(); // the call button is an address too
                    config.set(Keys.VOICE_MODE, "hands_free");
                    voice.startHandsFree();
                }
                case "mic.stop" -> {
                    voice.stopMicrophone();
                    attention.sleep();
                }
                case "live.latency" -> trace.log("live.latency", "ms", m.path("ms").asLong(), "model", m.path("model").asText());
                case "ptt.down" -> voice.pushToTalkPressed();
                case "ptt.up" -> voice.pushToTalkReleased();
                default -> LOG.fine("Neznámá zpráva: " + m.path("type").asText());
            }
        } catch (Exception e) {
            LOG.warning("Chybná zpráva z okna: " + e.getMessage());
        }
    }

    @Override public void onMessage(WebSocket conn, ByteBuffer frame) {
        if (conn != client || !frame.hasRemaining() || frame.get() != FRAME_MIC) return;
        AudioInputService.FrameListener listener = micListener;
        if (listener == null) return;
        byte[] pcm = new byte[frame.remaining()];
        frame.get(pcm);
        if (pcm.length == AudioInputService.FRAME_BYTES) listener.onFrame(pcm);
    }

    @Override public void onClose(WebSocket conn, int code, String reason, boolean remote) {
        if (conn == client) {
            client = null;
            engine.interrupt();
            avatar.disconnected();
            music.windowOpen(false);
            approvals.values().forEach(f -> f.complete(false));
            voice.stopMicrophone();
        }
    }

    /** History browsing from the window: list, full-text search, one conversation, export (txt/md/json). */
    private void history(JsonNode m) {
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("type", "history.result");
        out.put("request", m.path("type").asText());
        try {
            if (store == null) throw new java.sql.SQLException("historie není dostupná");
            switch (m.path("type").asText()) {
                case "history.list" -> out.put("items", store.conversations(m.path("limit").asInt(30)));
                case "history.search" -> out.put("items", store.search(m.path("q").asText(""), m.path("limit").asInt(30)));
                case "history.messages" -> out.put("items", store.messages(m.path("id").asLong()));
                default -> {
                    String format = m.path("format").asText("md");
                    if (!format.equals("txt") && !format.equals("json")) format = "md";
                    out.put("format", format);
                    out.put("text", store.export(m.path("id").asLong(), format));
                }
            }
        } catch (Exception e) {
            out.put("error", e.getMessage());
        }
        sendJson(out);
    }

    @Override public void onError(WebSocket conn, Exception ex) { LOG.warning("WebSocket: " + ex); }

    @Override public void onStart() { LOG.info("AIRA core (P5) na ws://127.0.0.1:" + getPort()); }

    void sendJson(Map<String, Object> message) { sendJsonIf(() -> true, message); }

    /** Sends only while {@code stillValid} holds; checked under the send lock (see AnnouncingTts). */
    boolean sendJsonIf(BooleanSupplier stillValid, Map<String, Object> message) {
        WebSocket c = client;
        if (c == null || !c.isOpen()) return false;
        try {
            Map<String, Object> out = new LinkedHashMap<>(message);
            out.put("v", 1);
            out.put("t", System.currentTimeMillis());
            String text = JSON.writeValueAsString(out);
            synchronized (sendLock) {
                if (!stillValid.getAsBoolean()) return false;
                c.send(text);
                return true;
            }
        } catch (Exception e) {
            LOG.warning("Odeslání selhalo: " + e.getMessage());
            return false;
        }
    }

    private void sendPcm(long generation, byte[] data, int offset, int length) {
        WebSocket c = client;
        if (c == null || !c.isOpen()) return;
        ByteBuffer frame = ByteBuffer.allocate(5 + length);
        frame.put(FRAME_SPEECH).putInt((int) generation).put(data, offset, length).flip();
        synchronized (sendLock) { c.send(frame); }
    }

    public static void main(String[] args) throws Exception {
        String token = System.getenv("AIRA_CORE_TOKEN");
        if (token == null || token.length() < 16) throw new IllegalStateException("AIRA_CORE_TOKEN (min. 16 znaků) chybí");
        int port = 5280;
        Path home = Path.of("D:\\AI\\AIRA-Next-data\\p5-home");
        for (String a : args) {
            if (a.startsWith("--port=")) port = Integer.parseInt(a.substring(7));
            if (a.startsWith("--home=")) home = Path.of(a.substring(7));
        }
        CoreGateway gateway = new CoreGateway(port, token, home);
        gateway.start();
        Runtime.getRuntime().addShutdownHook(new Thread(() -> {
            try { gateway.stop(1000); } catch (InterruptedException ignored) { Thread.currentThread().interrupt(); }
        }));
    }

    /** She teases on the real screen (level 3); never over a game or a video on the whole screen. */
    private boolean tease(String act) {
        boolean cursor = act.equals("grab_cursor");
        Path script = Path.of(System.getProperty("aira.p5.apps", "tools/apps.ps1")).resolveSibling("tease.ps1");
        try {
            Process p = new ProcessBuilder("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script.toString(), cursor ? "cursor" : "look")
                    .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
            if (!p.waitFor(10, java.util.concurrent.TimeUnit.SECONDS)) {
                p.destroyForcibly();
                return false;
            }
            if (p.exitValue() != 0) return false;
        } catch (java.io.IOException e) {
            LOG.warning("Škádlení se nepovedlo: " + e.getMessage());
            return false;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
        if (!cursor) sendJson(Map.of("type", "life.block"));
        return true;
    }
}
