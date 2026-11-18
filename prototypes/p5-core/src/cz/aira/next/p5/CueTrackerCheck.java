package cz.aira.next.p5;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

import cz.aira.ai.api.AiTypes.ChatDelta;
import cz.aira.ai.api.AiTypes.ChatMessage;
import cz.aira.ai.api.AiTypes.ChatRequest;
import cz.aira.ai.api.AiTypes.ChatResult;
import cz.aira.ai.api.AiTypes.ModelInfo;
import cz.aira.ai.api.AiTypes.ProviderHealth;
import cz.aira.ai.api.StreamingChatProvider;
import cz.aira.ai.orchestration.ReplyStreamParser;
import cz.aira.ai.orchestration.SentenceSegmenter;
import cz.aira.ai.orchestration.SpeechSink;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Self-check of {@link CueTracker} with AIRA's real parser and segmenter, the way the orchestrator drives
 * them (provider delta -> parser -> segmenter -> sink). Run: java -ea ... cz.aira.next.p5.CueTrackerCheck
 */
public final class CueTrackerCheck {
    // Note: AIRA's segmenter joins a sentence under 12 letters with the next one ("Ráda tě vidím!"), so a
    // directive between them lands inside the joined sentence (at = its relative position, counted in letters: spaces do not count).
    public static void main(String[] args) throws Exception {
        check("[[action:wave]] Ahoj, jsem Aira. Ráda tě vidím! [[emotion:happy]] Dnes to bude fajn.",
                List.of("Ahoj, jsem Aira.=action:wave@0.00", "Ráda tě vidím! Dnes to bude fajn.=emotion:happy@0.44"));
        check("Mám tři nápady. Za prvé [[action:nod]] procházka, za druhé kino. Co ty na to?",
                List.of("Mám tři nápady.=", "Za prvé procházka, za druhé kino.=action:nod@0.21", "Co ty na to?="));
        check("Děkuju ti moc [[action:thanks]]. To bylo milé.",
                List.of("Děkuju ti moc . To bylo milé.=action:thanks@0.48"));
        check("Tohle [[emotion:nonsense]] zůstane bez gesta.", List.of("Tohle zůstane bez gesta.="));
        for (int chunk : new int[] {1, 2, 3, 7}) {
            // Any chunking of the stream must give the same result.
            check("[[action:wave]] Ahoj, jsem Aira. Ráda tě vidím! [[emotion:happy]] Dnes to bude fajn.",
                    List.of("Ahoj, jsem Aira.=action:wave@0.00", "Ráda tě vidím! Dnes to bude fajn.=emotion:happy@0.44"), chunk);
        }
        System.out.println("CueTrackerCheck OK");
    }

    static void check(String reply, List<String> expected) throws Exception { check(reply, expected, 4); }

    static void check(String reply, List<String> expected, int chunk) throws Exception {
        CueTracker tracker = new CueTracker();
        List<String> got = new ArrayList<>();
        SpeechSink sink = tracker.sink(new SpeechSink() {
            @Override public boolean isActive() { return true; }
            @Override public void speak(String turnId, String sentence) {
                String text = cz.aira.voice.session.SpeechText.clean(sentence);
                StringBuilder s = new StringBuilder(text).append('=');
                List<String> parts = new ArrayList<>();
                for (CueTracker.Cue c : tracker.takeFor(text)) parts.add(c.kind() + ":" + c.value() + "@" + String.format(java.util.Locale.ROOT, "%.2f", c.at()));
                got.add(s.append(String.join(",", parts)).toString());
            }
            @Override public void endTurn(String turnId) { }
            @Override public void stop() { }
        });
        StreamingChatProvider fake = new StreamingChatProvider() {
            @Override public String id() { return "fake"; }
            @Override public ProviderHealth health() { return null; }
            @Override public List<ModelInfo> listModels() { return List.of(); }
            @Override public boolean supportsTools(String model) { return false; }
            @Override public ChatResult streamChat(ChatRequest r, Consumer<ChatDelta> d, CancellationToken t) {
                for (int i = 0; i < reply.length(); i += chunk) d.accept(ChatDelta.text(reply.substring(i, Math.min(reply.length(), i + chunk))));
                return new ChatResult(reply, List.of(), false, 0, 0, 0);
            }
        };
        tracker.reset();
        ReplyStreamParser parser = new ReplyStreamParser();
        SentenceSegmenter segmenter = new SentenceSegmenter();
        tracker.provider(fake).streamChat(new ChatRequest("m", List.of(ChatMessage.user("x")), List.of(), 0, 0, false), delta -> {
            String visible = parser.feed(delta.text());
            for (String s : segmenter.feed(visible)) sink.speak("t", s);
        }, CancellationToken.NONE);
        String tail = parser.finish();
        for (String s : segmenter.feed(tail)) sink.speak("t", s);
        String rest = segmenter.flush();
        if (!rest.isEmpty()) sink.speak("t", rest);
        if (!got.equals(expected)) throw new AssertionError("chunk=" + chunk + "\n debug: " + tracker.debug() + "\n reply: " + reply + "\n want: " + expected + "\n got:  " + got);
    }
}
