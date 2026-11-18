package cz.aira.next.p5;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Cuts reply text into the pieces the voice receives, without changing or dropping a character (the pieces
 * joined with spaces give the input back).
 * <ul>
 *   <li><b>One sentence per piece.</b> Pocket TTS is trained on single sentences: given "Super! Povedlo se!
 *       Děkuju ti moc za pomoc." it said only "Super, povedlo se." and "Hotovo. Teď ty." became "Hotovo."
 *       (measured 2026-11-18, services/tts/verify_tts.py). AIRA's segmenter joins sentences shorter than 12
 *       letters with the next one, so every sentence end is cut here again.</li>
 *   <li><b>At most 90 characters.</b> Pocket splits its input into chunks of 50 tokens and skips words beyond
 *       that ("Chunk has 54 tokens" for a 115-character Czech sentence, about 2.1 characters per token); XTTS
 *       warns above 186 characters. A longer sentence is cut at a comma / semicolon / dash, else before a
 *       conjunction, else at the last space.</li>
 * </ul>
 */
public final class SpeechChunker {
    public static final int MAX_CHARS = 90;
    private static final int MIN_PART = 25;
    private static final Set<String> CONJUNCTIONS = Set.of("a", "ale", "ani", "nebo", "že", "protože", "když", "aby",
            "který", "která", "které", "kteří", "jestli", "takže", "jenže", "pokud", "než", "zatímco", "and", "but", "or",
            "because", "which", "that", "when", "so");
    // Same list as AIRA's SentenceSegmenter: a dot after these does not end a sentence.
    private static final Set<String> ABBREVIATIONS = Set.of("např", "tzv", "atd", "apod", "tj", "resp", "mj", "cca", "č", "str",
            "obr", "tab", "mgr", "ing", "dr", "prof", "doc", "p", "pí", "sl", "sv", "min", "max", "vs", "mr", "mrs", "ms", "etc");

    private SpeechChunker() { }

    public static List<String> split(String text) {
        List<String> out = new ArrayList<>();
        for (String sentence : joinShort(sentences(text.strip()))) {
            String rest = sentence;
            while (rest.length() > MAX_CHARS) {
                int cut = cutPoint(rest);
                out.add(rest.substring(0, cut).strip());
                rest = rest.substring(cut).strip();
            }
            if (!rest.isEmpty()) out.add(rest);
        }
        return out;
    }

    /**
     * A sentence of one or two words ("Ty co?", "Super!") said on its own came out garbled (Whisper heard "Dětlo"
     * for "Ty co?"); joined with its neighbour it is spoken clearly ("Super, povedlo se, děkuju…"). It stays in the
     * same piece as the next sentence (or the previous one at the end); {@link TtsText} turns the inner sentence
     * end into a comma for the voice, so the voice still gets one sentence.
     */
    static List<String> joinShort(List<String> sentences) {
        List<String> out = new ArrayList<>();
        String carry = null;
        for (String s : sentences) {
            String joined = carry == null ? s : carry + " " + s;
            carry = null;
            if (words(s) <= 2 && joined.length() <= MAX_CHARS) carry = joined;
            else out.add(joined);
        }
        if (carry != null) {
            int last = out.size() - 1;
            if (last >= 0 && out.get(last).length() + carry.length() < MAX_CHARS) out.set(last, out.get(last) + " " + carry);
            else out.add(carry);
        }
        return out;
    }

    private static int words(String s) { return s.isBlank() ? 0 : s.trim().split("\\s+").length; }

    /** Splits after every . ! ? … (also runs like "?!") that is followed by a space and is a real sentence end. */
    static List<String> sentences(String s) {
        List<String> out = new ArrayList<>();
        int start = 0;
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (".!?…".indexOf(c) < 0) continue;
            int end = i;
            while (end + 1 < s.length() && ".!?…".indexOf(s.charAt(end + 1)) >= 0) end++;
            if (end + 1 >= s.length() || !Character.isWhitespace(s.charAt(end + 1))) {
                i = end;
                continue;
            }
            if (c == '.' && end == i && (abbreviation(s, i) || ordinal(s, i))) continue;
            String piece = s.substring(start, end + 1).strip();
            if (!piece.isEmpty()) out.add(piece);
            start = end + 1;
            i = end;
        }
        String tail = s.substring(start).strip();
        if (!tail.isEmpty()) out.add(tail);
        return out;
    }

    private static boolean abbreviation(String s, int dot) {
        int start = dot;
        while (start > 0 && Character.isLetter(s.charAt(start - 1))) start--;
        String word = s.substring(start, dot).toLowerCase(Locale.ROOT);
        return ABBREVIATIONS.contains(word) || (word.length() == 1 && Character.isLetter(word.charAt(0)));
    }

    /** "3. ledna": an ordinal number, not a sentence end. */
    private static boolean ordinal(String s, int dot) {
        if (dot == 0 || !Character.isDigit(s.charAt(dot - 1))) return false;
        int after = dot + 1;
        while (after < s.length() && s.charAt(after) == ' ') after++;
        return after < s.length() && Character.isLowerCase(s.charAt(after));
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
            String word = s.substring(i + 1, end < 0 ? s.length() : end).toLowerCase(Locale.ROOT);
            if (CONJUNCTIONS.contains(word)) return i;
        }
        int space = s.lastIndexOf(' ', MAX_CHARS);
        return space > MIN_PART ? space : MAX_CHARS;
    }
}
