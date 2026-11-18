package cz.aira.next.p5;

import java.net.InetSocketAddress;
import java.nio.ByteBuffer;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import java.util.logging.Logger;

import org.java_websocket.WebSocket;
import org.java_websocket.handshake.ClientHandshake;
import org.java_websocket.server.WebSocketServer;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;

import cz.aira.agent.approvals.ApprovalService;
import cz.aira.agent.broker.ToolBroker;
import cz.aira.ai.ollama.OllamaProvider;
import cz.aira.ai.orchestration.AiraOrchestrator;
import cz.aira.ai.prompts.PersonaPromptBuilder;
import cz.aira.ai.prompts.PersonaPromptBuilder.CharacterInfo;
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
 * database; AIRA's real data in {@code ~/.aira} is never opened. Tools are switched off.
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
    private final AiraOrchestrator orchestrator;
    private final SpeechOutputController speech;
    private final VoiceSessionController voice;
    private final CueTracker cues = new CueTracker();
    private final UiPcmLine.Counter played = new UiPcmLine.Counter();
    private volatile AudioInputService.FrameListener micListener;

    CoreGateway(int port, String token, Path home) throws Exception {
        super(new InetSocketAddress("127.0.0.1", port));
        this.token = token.getBytes();
        setReuseAddr(true);
        Files.createDirectories(home);
        AiraPaths paths = new AiraPaths(home);
        config = AiraConfig.load(paths.configFile());
        if (config.get(Keys.OLLAMA_MODEL).isBlank()) config.set(Keys.OLLAMA_MODEL, "qwen3.5:9b");

        MemoryService memory = new MemoryService(Database.openInMemory(), config, bus);
        ToolBroker broker = new ToolBroker(new ApprovalService(), memory.audit(), () -> false);
        OllamaProvider ollama = new OllamaProvider(() -> new OllamaProvider.Settings(config.get(Keys.OLLAMA_BASE_URL),
                Duration.ofSeconds(config.getInt(Keys.AI_CONNECT_TIMEOUT_S, 1, 60)),
                Duration.ofSeconds(config.getInt(Keys.AI_REQUEST_TIMEOUT_S, 5, 3600)),
                Duration.ofSeconds(config.getInt(Keys.AI_STALL_TIMEOUT_S, 5, 3600))));
        orchestrator = new AiraOrchestrator(config, bus, cues.provider(new ScriptOrModelProvider(ollama)), memory, broker,
                new PersonaPromptBuilder(config), () -> new CharacterInfo("AIRA", "", ""));

        // TTS exactly as AIRA wires it; each engine tagged so the window knows whose voice (lip-sync profile).
        Duration ttsTimeout = Duration.ofSeconds(config.getInt(Keys.TTS_TIMEOUT_S, 5, 600));
        String neuralEngine = config.get(Keys.TTS_NEURAL_ENGINE).trim().toLowerCase();
        var neural = AnnouncingTts.tagged(new QwenTtsProvider("neural-tts", "Neuronový hlas", () -> new QwenTtsProvider.Settings(
                config.get("xtts".equals(neuralEngine) ? Keys.TTS_XTTS_BASE_URL : Keys.TTS_NEURAL_BASE_URL),
                config.get(Keys.TTS_NEURAL_VOICE), config.get(Keys.PERSONA_LANGUAGE), ttsTimeout, Optional.empty())), neuralEngine);
        var qwen = AnnouncingTts.tagged(new QwenTtsProvider(() -> new QwenTtsProvider.Settings(config.get(Keys.TTS_BASE_URL),
                config.get(Keys.TTS_VOICE), config.get(Keys.TTS_LANGUAGE), ttsTimeout, Optional.empty())), "qwen");
        var windows = AnnouncingTts.tagged(new WindowsSapiTtsProvider(() -> new WindowsSapiTtsProvider.Settings(
                config.get(Keys.TTS_WINDOWS_VOICE), config.get(Keys.PERSONA_LANGUAGE), config.getInt(Keys.TTS_WINDOWS_RATE, -10, 10))), "sapi");
        var router = new RoutingTtsProvider(() -> new RoutingTtsProvider.Settings(
                RoutingTtsProvider.parseMode(config.get(Keys.TTS_PROVIDER)), config.get(Keys.PERSONA_LANGUAGE),
                RoutingTtsProvider.neuralLanguages(neuralEngine)), neural, qwen, windows);
        var tts = new AnnouncingTts(router, cues, this::sendJson,
                engine -> "qwen".equals(engine) ? "en" : config.get(Keys.PERSONA_LANGUAGE));
        AudioOutputService output = new AudioOutputService(() -> new UiPcmLine(played, new UiPcmLine.Window() {
            @Override public void pcm(long generation, byte[] data, int offset, int length) { sendPcm(generation, data, offset, length); }
            @Override public void flush(long generation) { sendJson(Map.of("type", "speech.flush", "gen", generation)); }
        }));
        speech = new SpeechOutputController(tts, output, bus, () -> true);
        orchestrator.setSpeechSink(cues.sink(speech));

        var stt = new LocalWhisperSttProvider(() -> new LocalWhisperSttProvider.Settings(config.get(Keys.STT_BASE_URL),
                Duration.ofSeconds(config.getInt(Keys.STT_TIMEOUT_S, 5, 600))));
        voice = new VoiceSessionController(config, bus, new VoiceSessionController.Microphone() {
            @Override public void start(String deviceName, AudioInputService.FrameListener listener) { micListener = listener; }
            @Override public void stop() { micListener = null; }
            @Override public String activeDevice() { return "okno postavy (WebAudio, potlačení ozvěny)"; }
        }, speakingGate(new EnergyVad(() -> config.getDouble(Keys.VAD_SENSITIVITY, 0, 1))), stt, speech,
                text -> orchestrator.submit(text, TurnSource.VOICE), orchestrator::cancelActiveTurn);
        forwardEvents();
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
        bus.subscribe(AiraEvent.ListeningChanged.class, e -> sendJson(Map.of("type", "turn.state",
                "state", e.listening() ? "user_speaking" : "transcribing")));
        bus.subscribe(AiraEvent.TranscriptReady.class, e -> sendJson(Map.of("type", "transcript", "text", e.text(), "sttMs", e.sttMillis())));
        bus.subscribe(AiraEvent.BargeIn.class, e -> sendJson(Map.of("type", "barge", "stopMs", e.stopMillis())));
        bus.subscribe(AiraEvent.MicrophoneStateChanged.class, e -> sendJson(Map.of("type", "mic.state", "open", e.capturing())));
        bus.subscribe(AiraEvent.SpeechMetrics.class, e -> sendJson(Map.of("type", "metrics", "firstAudioMs", e.firstAudioMillis(),
                "ttsFirstByteMs", e.ttsFirstByteMillis())));
        bus.subscribe(AiraEvent.TurnMetrics.class, e -> sendJson(Map.of("type", "metrics", "firstTokenMs", e.firstTokenMillis(),
                "totalMs", e.totalMillis())));
        bus.subscribe(AiraEvent.VoiceError.class, e -> sendJson(Map.of("type", "error", "message", e.userMessage())));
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
                case "chat.send" -> orchestrator.submit(m.path("text").asText(""), TurnSource.TEXT);
                case "turn.stop" -> orchestrator.cancelActiveTurn();
                case "speech.played" -> played.played(m.path("gen").asLong(), m.path("bytes").asLong());
                case "mic.start" -> {
                    config.set(Keys.VOICE_MODE, "hands_free");
                    voice.startHandsFree();
                }
                case "mic.stop" -> voice.stopMicrophone();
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
            orchestrator.cancelActiveTurn();
            voice.stopMicrophone();
        }
    }

    @Override public void onError(WebSocket conn, Exception ex) { LOG.warning("WebSocket: " + ex); }

    @Override public void onStart() { LOG.info("AIRA core (P5) na ws://127.0.0.1:" + getPort()); }

    void sendJson(Map<String, Object> message) {
        WebSocket c = client;
        if (c == null || !c.isOpen()) return;
        try {
            Map<String, Object> out = new LinkedHashMap<>(message);
            out.put("v", 1);
            out.put("t", System.currentTimeMillis());
            String text = JSON.writeValueAsString(out);
            synchronized (sendLock) { c.send(text); }
        } catch (Exception e) {
            LOG.warning("Odeslání selhalo: " + e.getMessage());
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
}
