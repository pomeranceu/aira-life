package cz.aira.next.p5;

import java.text.Normalizer;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Recognising what kind of utterance the user made, before any model is asked. */
public final class Utterances {
    private Utterances() { }

    // Whole utterance (after removing the name, politeness and punctuation) must be one of these.
    private static final Set<String> STOP = Set.of(
            "stop", "stuj", "stop stop", "prestan", "prestan mluvit", "prestan uz", "prestan uz mluvit", "uz prestan",
            "ticho", "bud ticho", "bud zticha", "zticha", "zmlkni", "mlc", "dost", "uz dost", "to staci", "staci",
            "dobre staci", "uz staci", "pockej", "pockej chvili", "moment", "pauza", "nemluv", "dost uz", "konec",
            "quiet", "stop talking", "shut up", "enough", "be quiet");
    private static final Set<String> FILLER = Set.of("aira", "airo", "airu", "prosim", "uz", "hele", "no", "tak", "jo", "please");

    /** True for a short command that only means "be quiet now" (no new question). */
    public static boolean isStopCommand(String text) {
        String n = normalize(text);
        if (n.isEmpty() || n.split(" ").length > 5) return false;
        if (STOP.contains(n)) return true;
        StringBuilder core = new StringBuilder();
        for (String w : n.split(" ")) if (!FILLER.contains(w)) core.append(core.length() > 0 ? " " : "").append(w);
        return STOP.contains(core.toString()) || STOP.contains(("uz " + core).trim());
    }

    private static final Set<String> OPEN_ENDINGS = Set.of("a", "ale", "ani", "nebo", "že", "protože", "když", "aby", "který",
            "která", "které", "jestli", "takže", "pokud", "než", "s", "se", "v", "ve", "na", "do", "pro", "o", "k", "ke", "z",
            "ze", "u", "po", "za", "od", "jako", "prostě", "vlastně", "bych", "and", "the", "of", "but", "because");

    /**
     * True when a voice transcript ends like an unfinished thought (the user only paused): a trailing comma or
     * dots, or a last word such as a conjunction or preposition, and no closing punctuation.
     */
    public static boolean looksUnfinished(String text) {
        String t = text.strip();
        if (t.isEmpty()) return false;
        if (t.endsWith("...") || t.endsWith("…") || t.endsWith(",") || t.endsWith("-") || t.endsWith("–")) return true;
        char last = t.charAt(t.length() - 1);
        if (last == '.' || last == '?' || last == '!') {
            // Whisper often closes a cut-off fragment with a full stop; trust it unless the last word is open.
            t = t.substring(0, t.length() - 1);
            if (last != '.') return false;
        }
        String[] words = t.toLowerCase(Locale.ROOT).replaceAll("[^\\p{L}\\p{N} ]", " ").trim().split("\\s+");
        return words.length > 0 && OPEN_ENDINGS.contains(words[words.length - 1]);
    }

    // Word stems (no accents) of requests that need a tool or a body action.
    private static final java.util.regex.Pattern ACTION_REQUEST = java.util.regex.Pattern.compile(
            "\\b(zatanc|tanc|tanec|sedn|posad|vstan|vstat|protahn|uklon|zajasej|oslav|udelej|ukaz|predved|hledej|najdi|vyhledej|"
            + "dohledej|zjisti|podivej se|aktualn|novink|zprav|pocasi|teplot|prs|snez|predpoved|kurz|cena|ceny|stoji|vysledk|"
            + "soubor|slozk|vytvor|"
            + "zapis|uloz|precti|stranku|stranka|webu|internet|http|www)");

    /**
     * True when a message probably asks for a tool or a body action. Such turns let the model think first:
     * measured with qwen3.5:9b and the real prompt, it then called the right tool in 11 of 12 requests
     * (6 of 12 without thinking), at the cost of 1-4 s before the first word.
     */
    public static boolean needsTools(String text) {
        return ACTION_REQUEST.matcher(normalize(text)).find();
    }

    // Body action id -> word stems (no accents) a request for it contains.
    private static final Map<String, String> ACTION_WORDS = Map.of(
            "dance", "tanc|tanec|zatanc", "dance_rumba", "rumb", "dance_snake", "had", "dance_uprock", "uprock|hip",
            "sit_down", "sedn|posad", "stand_up", "vstan|vstat|postav", "stretch", "protahn|protah",
            "bow", "uklon|poklon", "greet_bow", "uklon|poklon", "celebrate", "zajasej|oslav|jasej");

    /** True when the user's message itself asks for this body action (not just the model offering it). */
    public static boolean asksForAction(String userText, String actionId) {
        String stems = ACTION_WORDS.get(actionId);
        if (actionId.equals("relax")) stems = "odpocin|uvoln|relax";
        return stems != null && java.util.regex.Pattern.compile("\\b(" + stems + ")").matcher(normalize(userText)).find();
    }

    static String normalize(String text) {
        String n = Normalizer.normalize(text.toLowerCase(Locale.ROOT), Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.replaceAll("[^a-z0-9 ]", " ").trim().replaceAll("\\s+", " ");
    }
}
