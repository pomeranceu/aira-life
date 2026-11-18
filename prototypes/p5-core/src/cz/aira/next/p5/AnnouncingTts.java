package cz.aira.next.p5;

import java.io.ByteArrayOutputStream;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.BooleanSupplier;
import java.util.function.Function;
import java.util.function.UnaryOperator;

import cz.aira.core.cancellation.CancellationToken;
import cz.aira.voice.tts.TtsProvider;

/**
 * Wraps AIRA's TTS (unchanged) and tells the character window what each sentence is before its audio
 * arrives: {@code speech.begin} (text, cues, which voice) at the sentence's first PCM, {@code speech.end}
 * (total bytes) when synthesis finished. The audio itself reaches the window through {@link UiPcmLine} in
 * playback order; the window cuts the PCM stream into sentences with these byte counts.
 *
 * <p>A sentence whose synthesis was cancelled (Stop, barge-in) is never announced: the check and the send
 * happen under the gateway's send lock, and Stop cancels the token before it sends {@code speech.flush}, so
 * the window cannot receive an old sentence after the flush and attach it to the next reply.
 *
 * <p>The voice gets {@code voiceText(text)} (numbers as words etc., {@link TtsText}); the window, the cues and
 * the history keep the original text. Every sentence is traced ({@code tts.in}, {@code tts.out}); with a
 * {@link Verifier} its audio is also transcribed and compared word by word.
 */
public final class AnnouncingTts implements TtsProvider {
    /** Marks which engine is synthesising right now (the router picks it per sentence). */
    public static TtsProvider tagged(TtsProvider engine, String engineId) {
        return new TtsProvider() {
            @Override public String id() { return engine.id(); }
            @Override public TtsHealth health() { return engine.health(); }
            @Override public List<String> listVoices() throws TtsException { return engine.listVoices(); }
            @Override public boolean streamsAudio() { return engine.streamsAudio(); }
            @Override public TtsResult synthesize(String text, PcmSink sink, CancellationToken token) throws TtsException {
                CURRENT_ENGINE.set(engineId);
                return engine.synthesize(text, sink, token);
            }
        };
    }

    private static final java.util.logging.Logger LOG = java.util.logging.Logger.getLogger("aira.next.tts");
    private static volatile String lastEngine = "";
    private static final ThreadLocal<String> CURRENT_ENGINE = ThreadLocal.withInitial(() -> "unknown");

    /** Sends {@code message} only while {@code stillValid} holds, atomically with other sends. */
    public interface Announcer { boolean sendIf(BooleanSupplier stillValid, Map<String, Object> message); }

    /** Told about every sentence that really goes to the window (seq, text, engine). */
    public interface Listener { void announced(long seq, String text, String engine); }

    /** Checks the produced audio of one sentence (test mode): text the voice got, PCM s16le mono, sample rate. */
    public interface Verifier { void verify(long seq, String voiceText, byte[] pcm, int sampleRate); }

    private final TtsProvider inner;
    private final CueTracker cues;
    private final Announcer ui;
    private final Function<String, String> languageOf; // engine id -> language of its voice
    private final Listener listener;
    private final UnaryOperator<String> voiceText;
    private final SpeechTrace trace;
    private final Verifier verifier; // null = off
    private final AtomicLong seq = new AtomicLong();

    public AnnouncingTts(TtsProvider inner, CueTracker cues, Announcer ui, Function<String, String> languageOf, Listener listener,
                         UnaryOperator<String> voiceText, SpeechTrace trace, Verifier verifier) {
        this.inner = inner;
        this.cues = cues;
        this.ui = ui;
        this.languageOf = languageOf;
        this.listener = listener;
        this.voiceText = voiceText;
        this.trace = trace;
        this.verifier = verifier;
    }

    @Override public String id() { return inner.id(); }
    @Override public TtsHealth health() { return inner.health(); }
    @Override public List<String> listVoices() throws TtsException { return inner.listVoices(); }
    @Override public boolean streamsAudio() { return inner.streamsAudio(); }

    @Override public TtsResult synthesize(String text, PcmSink sink, CancellationToken token) throws TtsException {
        long id = seq.incrementAndGet();
        List<CueTracker.Cue> sentenceCues = cues.takeFor(text);
        String spoken = voiceText.apply(text);
        trace.log("tts.in", "seq", id, "text", text, "voiceText", spoken);
        long[] bytes = {0};
        int[] rate = {24000};
        boolean[] announced = {false};
        String[] engineUsed = {"unknown"};
        ByteArrayOutputStream audio = verifier == null ? null : new ByteArrayOutputStream();
        long t0 = System.nanoTime();
        String error = null;
        try {
            return inner.synthesize(spoken, new PcmSink() {
                @Override public void begin(PcmFormat format) {
                    String engine = CURRENT_ENGINE.get();
                    engineUsed[0] = engine;
                    if (!engine.equals(lastEngine)) { // the engine that really speaks, not the one that was requested
                        lastEngine = engine;
                        LOG.info("Mluví hlas: " + engine);
                    }
                    rate[0] = format.sampleRate();
                    announced[0] = ui.sendIf(() -> !token.isCancelled(), Map.of("type", "speech.begin", "seq", id, "text", text,
                            "engine", engine, "lang", languageOf.apply(engine), "rate", format.sampleRate(),
                            "channels", format.channels(), "cues", sentenceCues, "ttsFirstMs", (System.nanoTime() - t0) / 1_000_000));
                    if (announced[0]) listener.announced(id, text, engine);
                    sink.begin(format);
                }
                @Override public void write(byte[] data, int offset, int length) {
                    bytes[0] += length;
                    if (audio != null) audio.write(data, offset, length);
                    sink.write(data, offset, length);
                }
            }, token);
        } catch (TtsException | RuntimeException e) {
            error = e.getMessage();
            if (!token.isCancelled()) LOG.severe("Hlas selhal (" + CURRENT_ENGINE.get() + "): " + e.getMessage()
                    + ". Český hlas je Pocket TTS na http://127.0.0.1:8766 – běží? (services\\Start-AIRA-Next-Backends.ps1)");
            throw e;
        } finally {
            if (announced[0]) {
                ui.sendIf(() -> !token.isCancelled(), Map.of("type", "speech.end", "seq", id, "bytes", bytes[0], "cancelled", false));
            }
            trace.log("tts.out", "seq", id, "engine", engineUsed[0], "bytes", bytes[0],
                    "seconds", Math.round(bytes[0] / 2.0 / rate[0] * 100) / 100.0, "announced", announced[0],
                    "cancelled", token.isCancelled(), "error", error);
            if (audio != null && announced[0] && !token.isCancelled() && error == null) verifier.verify(id, spoken, audio.toByteArray(), rate[0]);
        }
    }
}
