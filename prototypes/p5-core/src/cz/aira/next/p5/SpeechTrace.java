package cz.aira.next.p5;

import java.io.BufferedWriter;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardOpenOption;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.logging.Logger;

import com.fasterxml.jackson.databind.ObjectMapper;

import cz.aira.core.logging.Redactor;

/**
 * Every stage of a reply on its way to the speaker, one JSON line per event in {@code <home>/trace/speech-<date>.jsonl},
 * so input and output text of each stage can be compared:
 * {@code transcript} (STT) → {@code model.raw} (stream as received, with directives) → {@code reply.visible}
 * (after the directive parser) → {@code tts.part} (piece handed to speech) → {@code tts.in} (text the voice gets)
 * → {@code tts.out} (audio produced) → {@code heard} (the window started playing it) → {@code turn.coverage}.
 * Text is passed through {@link Redactor}; no audio is stored.
 */
public final class SpeechTrace {
    private static final Logger LOG = Logger.getLogger("aira.next.trace");
    private static final ObjectMapper JSON = new ObjectMapper();
    private final Path dir;
    private BufferedWriter out;
    private LocalDate day;

    public SpeechTrace(Path dir) { this.dir = dir; }

    public synchronized void log(String event, Object... keyValues) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("ts", Instant.now().toString());
        m.put("ev", event);
        for (int i = 0; i + 1 < keyValues.length; i += 2) {
            Object v = keyValues[i + 1];
            m.put(String.valueOf(keyValues[i]), v instanceof String s ? Redactor.redact(s) : v);
        }
        try {
            if (out == null || !LocalDate.now().equals(day)) {
                if (out != null) out.close();
                Files.createDirectories(dir);
                day = LocalDate.now();
                out = Files.newBufferedWriter(dir.resolve("speech-" + day + ".jsonl"), StandardCharsets.UTF_8,
                        StandardOpenOption.CREATE, StandardOpenOption.APPEND);
            }
            out.write(JSON.writeValueAsString(m));
            out.newLine();
            out.flush();
        } catch (IOException e) {
            LOG.warning("Záznam řeči nelze zapsat: " + e.getMessage());
        }
    }

    /** Lower-case words without punctuation; digits read as Czech words (so "250" equals "dvě stě padesát"). */
    public static List<String> words(String text) {
        String s = TtsText.forCzechVoice(text == null ? "" : ConversationEngine.PSEUDO_TOOL.matcher(text).replaceAll(" ")).toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N}\\s]", " ");
        List<String> out = new ArrayList<>();
        for (String w : s.trim().split("\\s+")) if (!w.isEmpty()) out.add(w);
        return out;
    }

    /** Words of {@code reference} not found, in order, in {@code heard} (look-ahead of 4, first 4 letters suffice). */
    public static List<String> missing(String reference, String heard) {
        List<String> h = words(heard);
        List<String> out = new ArrayList<>();
        int j = 0;
        for (String w : words(reference)) {
            int found = -1;
            for (int k = j; k < Math.min(h.size(), j + 4); k++) {
                String x = h.get(k);
                if (x.equals(w) || (x.length() >= 4 && w.length() >= 4 && x.substring(0, 4).equals(w.substring(0, 4)))) {
                    found = k;
                    break;
                }
            }
            if (found < 0) out.add(w);
            else j = found + 1;
        }
        return out;
    }
}
