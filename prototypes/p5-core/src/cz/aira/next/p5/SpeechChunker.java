package cz.aira.next.p5;

import java.util.ArrayList;
import java.util.List;
import java.util.Set;

/**
 * Cuts over-long sentences before TTS. Pocket TTS splits its input into chunks of at most 50 tokens and
 * skips words beyond that ("Chunk has 51 tokens (max 50)" in its log); XTTS warns above 186 characters for
 * Czech. A longer sentence is cut at a comma / semicolon / dash, else before a conjunction, else at the last space. Each part is spoken (and
 * carries its gestures) on its own; the pause between parts is the same as between sentences.
 */
public final class SpeechChunker {
    // Live run 2026-11-18: at 140 characters Pocket still reported 54 tokens for a 115-character Czech part
    // (about 2.1 characters per token), so parts stay at 90 characters or fewer. A dash at a cut is dropped:
    // Pocket has no "–" at the start of a chunk (logged as "⁇").
    public static final int MAX_CHARS = 90;
    private static final int MIN_PART = 25;
    private static final Set<String> CONJUNCTIONS = Set.of("a", "ale", "ani", "nebo", "že", "protože", "když", "aby",
            "který", "která", "které", "kteří", "jestli", "takže", "jenže", "pokud", "než", "zatímco", "and", "but", "or",
            "because", "which", "that", "when", "so");

    private SpeechChunker() { }

    public static List<String> split(String sentence) {
        List<String> out = new ArrayList<>();
        String rest = sentence.strip();
        while (rest.length() > MAX_CHARS) {
            int cut = cutPoint(rest);
            out.add(rest.substring(0, cut).strip());
            rest = rest.substring(cut).strip().replaceFirst("^[–—-]+\\s*", "");
        }
        if (!rest.isEmpty()) out.add(rest);
        return out;
    }

    /** Index where the first part ends (exclusive), between MIN_PART and MAX_CHARS. */
    private static int cutPoint(String s) {
        int best = -1;
        for (int i = MIN_PART; i < MAX_CHARS && i < s.length() - 1; i++) {
            char c = s.charAt(i);
            if ((c == ',' || c == ';' || c == ':') && s.charAt(i + 1) == ' ') best = i + 1;
            if ((c == '–' || c == '—') && s.charAt(i - 1) == ' ') best = i - 1;
        }
        if (best > 0) return best;
        for (int i = Math.min(MAX_CHARS, s.length() - 1); i > MIN_PART; i--) {
            if (s.charAt(i) != ' ') continue;
            int end = s.indexOf(' ', i + 1);
            String word = s.substring(i + 1, end < 0 ? s.length() : end).toLowerCase();
            if (CONJUNCTIONS.contains(word)) return i;
        }
        int space = s.lastIndexOf(' ', MAX_CHARS);
        return space > MIN_PART ? space : MAX_CHARS;
    }
}
