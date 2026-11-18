package cz.aira.next.p5;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import cz.aira.ai.api.AiProviderException;
import cz.aira.ai.api.AiTypes.ChatDelta;
import cz.aira.ai.api.AiTypes.ChatRequest;
import cz.aira.ai.api.AiTypes.ChatResult;
import cz.aira.ai.api.AiTypes.ModelInfo;
import cz.aira.ai.api.AiTypes.ProviderHealth;
import cz.aira.ai.api.StreamingChatProvider;
import cz.aira.ai.orchestration.ReplyStreamParser;
import cz.aira.ai.orchestration.SpeechSink;
import cz.aira.core.cancellation.CancellationToken;
import cz.aira.voice.session.SpeechText;

/**
 * Keeps WHERE in the reply each avatar directive ([[emotion:x]], [[action:y]]) was, so a gesture can start with
 * the sentence that carries it. AIRA's orchestrator hides directives and keeps only the last emotion/action
 * of a round; it stays unchanged. Instead this class sits on both sides of it:
 * <ul>
 *   <li>{@link #provider} wraps the chat provider: it sees the raw stream, runs a mirror
 *       {@link ReplyStreamParser} (the same validation and whitelists) and records each directive with its
 *       offset in the visible text;</li>
 *   <li>{@link #sink} wraps the speech sink: for every sentence the orchestrator sends to TTS it looks the
 *       sentence up in the visible text and attaches the directives that belong to it.</li>
 * </ul>
 * The TTS side ({@link AnnouncingTts}) takes the cues of each sentence from {@link #takeFor(String)}.
 */
public final class CueTracker {
    /** One avatar directive: kind {@code emotion} or {@code action}; {@code at} = 0..1 inside its sentence. */
    public record Cue(String kind, String value, double at) { }

    /** A sentence handed to TTS, with the cleaned text TTS will receive and its cues. */
    public record SentenceCues(String turnId, String speechText, List<Cue> cues) { }

    private static final Pattern DIRECTIVE = Pattern.compile("\\[\\[\\s*([a-zA-Z_]+)\\s*:\\s*([a-zA-Z_-]{1,30})\\s*\\]\\]");

    private record Mark(String kind, String value, int offset) { }

    private final Object lock = new Object();
    // Values accepted as inline cues: by default AIRA's own whitelists; with a character window connected,
    // what its body really has (avatar.capabilities), so the model can use every co-speech gesture.
    private final Supplier<Set<String>> emotions;
    private final Supplier<Set<String>> actions;

    public CueTracker() { this(() -> ReplyStreamParser.EMOTIONS, () -> ReplyStreamParser.ACTIONS); }

    public CueTracker(Supplier<Set<String>> emotions, Supplier<Set<String>> actions) {
        this.emotions = emotions;
        this.actions = actions;
    }

    // Visible text of the current turn (all rounds) WITHOUT whitespace: offsets are counted in non-space
    // characters, because the mirror parser (fed char by char) and the orchestrator's parser (fed in chunks)
    // may leave different spaces around a removed directive; the letters are always the same.
    private final StringBuilder visible = new StringBuilder();
    private final List<Mark> marks = new ArrayList<>();
    private final List<SentenceCues> pending = new ArrayList<>();
    private int searchFrom;

    /** Starts a new turn (called by the gateway when the orchestrator announces TurnStarted). */
    public void reset() {
        synchronized (lock) {
            visible.setLength(0);
            marks.clear();
            pending.clear();
            searchFrom = 0;
        }
    }

    public StreamingChatProvider provider(StreamingChatProvider inner) {
        return new StreamingChatProvider() {
            @Override public String id() { return inner.id(); }
            @Override public ProviderHealth health() { return inner.health(); }
            @Override public List<ModelInfo> listModels() throws AiProviderException { return inner.listModels(); }
            @Override public boolean supportsTools(String model) { return inner.supportsTools(model); }
            @Override public ChatResult streamChat(ChatRequest request, Consumer<ChatDelta> onDelta, CancellationToken token)
                    throws AiProviderException {
                ReplyStreamParser mirror = new ReplyStreamParser();
                StringBuilder raw = new StringBuilder();
                int[] scanned = {0};
                ChatResult result = inner.streamChat(request, delta -> {
                    if (!delta.text().isEmpty()) observe(mirror, raw, scanned, delta.text(), false);
                    onDelta.accept(delta);
                }, token);
                observe(mirror, raw, scanned, "", true);
                synchronized (lock) {
                    // The orchestrator separates tool rounds with a space; keep offsets aligned with that.
                }
                return result;
            }
        };
    }

    /**
     * Feeds the mirror parser one character at a time, so the moment a directive's closing "]]" arrives
     * the visible text is exactly the text before it (the parser releases text up to a "[[" at once).
     */
    private void observe(ReplyStreamParser mirror, StringBuilder raw, int[] scanned, String chunk, boolean end) {
        synchronized (lock) {
            if (end) {
                appendVisible(mirror.finish());
                return;
            }
            for (int i = 0; i < chunk.length(); i++) {
                char c = chunk.charAt(i);
                appendVisible(mirror.feed(String.valueOf(c)));
                raw.append(c);
                if (c != ']' || raw.length() < 2 || raw.charAt(raw.length() - 2) != ']') continue;
                Matcher m = DIRECTIVE.matcher(raw);
                if (!m.find(scanned[0]) || m.end() != raw.length()) continue;
                scanned[0] = m.end();
                String key = m.group(1).toLowerCase(Locale.ROOT);
                String value = m.group(2).toLowerCase(Locale.ROOT);
                if (!key.equals("emotion") && !key.equals("action") && !key.equals("avatar_action")) continue;
                // Same whitelists as the parser; models mix up the keys, so the value decides the kind.
                String kind = emotions.get().contains(value) ? "emotion"
                        : actions.get().contains(value) ? "action" : null;
                if (kind != null) marks.add(new Mark(kind, value, visible.length()));
            }
        }
    }

    private void appendVisible(String text) {
        for (int i = 0; i < text.length(); i++) if (!Character.isWhitespace(text.charAt(i))) visible.append(text.charAt(i));
    }

    private static String letters(String text) { return text.replaceAll("\\s+", ""); }

    public SpeechSink sink(SpeechSink inner) {
        return new SpeechSink() {
            @Override public boolean isActive() { return inner.isActive(); }
            @Override public void speak(String turnId, String sentence) {
                String speechText = SpeechText.clean(sentence);
                if (!speechText.isEmpty()) {
                    synchronized (lock) { pending.add(new SentenceCues(turnId, speechText, cuesFor(sentence))); }
                }
                inner.speak(turnId, sentence);
            }
            @Override public void endTurn(String turnId) { inner.endTurn(turnId); }
            @Override public void stop() {
                synchronized (lock) { pending.clear(); }
                inner.stop();
            }
        };
    }

    /**
     * Directives belonging to {@code sentence}: those whose offset lies inside it or right at its end
     * ("Ahoj! [[action:wave]]" belongs to "Ahoj!"), as in the P2 rule.
     */
    private List<Cue> cuesFor(String sentence) {
        List<Cue> out = new ArrayList<>();
        String key = letters(sentence);
        int start = visible.indexOf(key, searchFrom);
        if (start < 0 || key.isEmpty()) return out; // text changed on the way; no positional cues for this one
        int end = start + key.length();
        for (Mark mark : marks) {
            boolean firstSentence = searchFrom == 0 && mark.offset() < start;
            // offset == end: right after the sentence, before the next one ("Ahoj! [[action:wave]]").
            if ((mark.offset() >= start && mark.offset() <= end) || firstSentence) {
                double at = Math.max(0, Math.min(1, (mark.offset() - start) / (double) Math.max(1, end - start)));
                out.add(new Cue(mark.kind(), mark.value(), at));
            }
        }
        searchFrom = end;
        return out;
    }

    /** Diagnostics for the self-check: visible text and directive marks. */
    String debug() {
        synchronized (lock) { return "visible=[" + visible + "] marks=" + marks; }
    }

    /** Cues of the sentence TTS is about to speak (matched by its cleaned text, in order). */
    public List<Cue> takeFor(String speechText) {
        synchronized (lock) {
            for (int i = 0; i < pending.size(); i++) {
                if (pending.get(i).speechText().equals(speechText)) {
                    List<Cue> cues = pending.get(i).cues();
                    pending.subList(0, i + 1).clear();
                    return cues;
                }
            }
            return List.of();
        }
    }
}
