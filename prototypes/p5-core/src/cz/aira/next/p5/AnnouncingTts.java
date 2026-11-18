package cz.aira.next.p5;

import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import java.util.function.Function;

import cz.aira.core.cancellation.CancellationToken;
import cz.aira.voice.tts.TtsProvider;

/**
 * Wraps AIRA's TTS (unchanged) and tells the character window what each sentence is before its audio
 * arrives: {@code speech.begin} (text, cues, which voice) at the sentence's first PCM, {@code speech.end}
 * (total bytes) when synthesis finished. The audio itself reaches the window through {@link UiPcmLine} in
 * playback order; the window cuts the PCM stream into sentences with these byte counts.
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

    private static final ThreadLocal<String> CURRENT_ENGINE = ThreadLocal.withInitial(() -> "unknown");

    public interface Announcer { void send(Map<String, Object> message); }

    private final TtsProvider inner;
    private final CueTracker cues;
    private final Announcer ui;
    private final Function<String, String> languageOf; // engine id -> language of its voice
    private final AtomicLong seq = new AtomicLong();

    public AnnouncingTts(TtsProvider inner, CueTracker cues, Announcer ui, Function<String, String> languageOf) {
        this.inner = inner;
        this.cues = cues;
        this.ui = ui;
        this.languageOf = languageOf;
    }

    @Override public String id() { return inner.id(); }
    @Override public TtsHealth health() { return inner.health(); }
    @Override public List<String> listVoices() throws TtsException { return inner.listVoices(); }
    @Override public boolean streamsAudio() { return inner.streamsAudio(); }

    @Override public TtsResult synthesize(String text, PcmSink sink, CancellationToken token) throws TtsException {
        long id = seq.incrementAndGet();
        List<CueTracker.Cue> sentenceCues = cues.takeFor(text);
        long[] bytes = {0};
        boolean[] announced = {false};
        long t0 = System.nanoTime();
        try {
            TtsResult result = inner.synthesize(text, new PcmSink() {
                @Override public void begin(PcmFormat format) {
                    String engine = CURRENT_ENGINE.get();
                    ui.send(Map.of("type", "speech.begin", "seq", id, "text", text, "engine", engine,
                            "lang", languageOf.apply(engine), "rate", format.sampleRate(), "channels", format.channels(),
                            "cues", sentenceCues, "ttsFirstMs", (System.nanoTime() - t0) / 1_000_000));
                    announced[0] = true;
                    sink.begin(format);
                }
                @Override public void write(byte[] data, int offset, int length) {
                    bytes[0] += length;
                    sink.write(data, offset, length);
                }
            }, token);
            return result;
        } finally {
            if (announced[0]) ui.send(Map.of("type", "speech.end", "seq", id, "bytes", bytes[0], "cancelled", token.isCancelled()));
        }
    }
}
