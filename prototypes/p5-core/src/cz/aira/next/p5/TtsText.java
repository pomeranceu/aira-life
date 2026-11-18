package cz.aira.next.p5;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Text for the Czech voice (Pocket TTS / XTTS), changed only where the voice would otherwise lose words. The
 * displayed reply and the history keep the model's text unchanged.
 *
 * <p>Measured 2026-11-18 (services/tts/verify_tts.py: TTS audio transcribed by Whisper):
 * <ul>
 *   <li>digits: "Stojí to asi 250 tisíc korun, tedy 10 % platu." was spoken as "Stojí to asi." – the rest lost;
 *       with the numbers written as words every word was spoken;</li>
 *   <li>a dash: "… díky chlorofylu – ten pohlcuje …" stopped at the dash; with a comma it was spoken whole;</li>
 *   <li>quotes and similar symbols are not in the voice's vocabulary (logged by Pocket as "⁇").</li>
 * </ul>
 * Numbers are read in the basic (nominative) form, e.g. "3 lidé" -> "tři lidé", "5. místo" -> "pět místo";
 * shortcut: no case or ordinal agreement; good enough to be understood, upgrade with a real Czech normaliser.
 */
public final class TtsText {
    private TtsText() { }

    private static final String[] ONES = {"nula", "jedna", "dva", "tři", "čtyři", "pět", "šest", "sedm", "osm", "devět", "deset",
            "jedenáct", "dvanáct", "třináct", "čtrnáct", "patnáct", "šestnáct", "sedmnáct", "osmnáct", "devatenáct"};
    private static final String[] TENS = {"", "", "dvacet", "třicet", "čtyřicet", "padesát", "šedesát", "sedmdesát", "osmdesát", "devadesát"};
    private static final String[] HUNDREDS = {"", "sto", "dvě stě", "tři sta", "čtyři sta", "pět set", "šest set", "sedm set",
            "osm set", "devět set"};

    private static final Pattern GROUPED = Pattern.compile("\\b(\\d{1,3})(?:[  ](\\d{3}))+(?!\\d)");
    private static final Pattern TIME = Pattern.compile("\\b([01]?\\d|2[0-3]):([0-5]\\d)(?!\\d)");
    private static final Pattern DECIMAL = Pattern.compile("\\b(\\d+)[,.](\\d+)(?!\\d)");
    private static final Pattern INTEGER = Pattern.compile("\\d+");

    /** The text as the Czech voice should receive it. */
    public static String forCzechVoice(String text) {
        String s = text;
        // Abbreviations the voice skipped ("od cca 420 tisíc korun" lost "cca" and "korun", audio check 2026-11-18).
        s = s.replaceAll("\\bcca\\.?(?=\\s)", "cirka").replaceAll("\\bnapř\\.", "například").replaceAll("\\btzv\\.", "takzvaný")
                .replaceAll("\\btj\\.", "to jest").replaceAll("\\batd\\.", "a tak dále").replaceAll("\\bapod\\.", "a podobně")
                .replaceAll("\\bresp\\.", "respektive").replaceAll("(?<=\\d|\\s)Kč(?!\\p{L})", "korun").replaceAll("\\bkm/h\\b", "kilometrů za hodinu")
                .replaceAll("(?<=\\d|\\s)km(?!\\p{L})", "kilometrů").replaceAll("(?<=\\d|\\s)kg(?!\\p{L})", "kilogramů");
        // Long laughter ("Hahahaha,") took 1.6 s of uncertain audio; once the rest of that sentence was lost.
        s = s.replaceAll("(?iu)\\b(h[aeo]){3,}\\b", "haha");
        // One piece = one sentence for the voice (Pocket stops after the first sentence end): a short sentence that
        // SpeechChunker joined with its neighbour is separated by a comma instead ("Super! Povedlo se." -> "Super, povedlo se.").
        s = s.replaceAll("[.!?…]+\\s+(?=\\p{L})", ", ");
        // A dot inside a word or name ("Volkswagen ID.3") also ended the sentence for the voice: 11 words were lost.
        s = s.replaceAll("(?<=\\p{L})\\.(?=[\\p{L}\\d])|(?<=\\d)\\.(?=\\p{L})", " "); // not "40.5" (a decimal)
        s = s.replaceAll("\\s*[–—]\\s*", ", ").replaceAll("(?<=\\s)-(?=\\s)", ",");
        s = s.replaceAll("[„“”\"«»‚‘’`]", "").replace("…", ".");
        s = s.replaceAll("\\s*%", " procent").replaceAll("\\s*°C", " stupňů").replaceAll("\\s*°", " stupňů")
                .replace("€", " eur").replace("$", " dolarů").replace("&", " a ").replace("+", " plus ")
                .replace("=", " rovná se ").replace("×", " krát ");
        s = replace(GROUPED, s, m -> words(Long.parseLong(m.group().replaceAll("[  ]", ""))));
        s = replace(TIME, s, m -> words(Long.parseLong(m.group(1))) + " " + words(Long.parseLong(m.group(2))));
        s = replace(DECIMAL, s, m -> {
            long whole = Long.parseLong(m.group(1));
            String w = whole == 1 ? "celá" : whole >= 2 && whole <= 4 ? "celé" : "celých";
            return words(whole) + " " + w + " " + words(Long.parseLong(m.group(2)));
        });
        s = replace(INTEGER, s, m -> m.group().length() > 12 ? spellDigits(m.group()) : words(Long.parseLong(m.group())) + " ");
        return s.replaceAll("\\s+([,.!?])", "$1").replaceAll(",{2,}", ",").replaceAll("\\s{2,}", " ").strip()
                .replaceAll("^[,;:]\\s*", "");
    }

    private static String replace(Pattern p, String s, java.util.function.Function<Matcher, String> f) {
        Matcher m = p.matcher(s);
        StringBuilder out = new StringBuilder();
        while (m.find()) m.appendReplacement(out, Matcher.quoteReplacement(f.apply(m)));
        m.appendTail(out);
        return out.toString();
    }

    private static String spellDigits(String digits) {
        StringBuilder out = new StringBuilder();
        for (char c : digits.toCharArray()) out.append(out.length() > 0 ? " " : "").append(ONES[c - '0']);
        return out.toString();
    }

    /** Czech cardinal number in words (nominative), 0 .. 999 999 999 999. */
    public static String words(long n) {
        if (n < 20) return ONES[(int) n];
        StringBuilder out = new StringBuilder();
        long billions = n / 1_000_000_000L;
        long millions = n / 1_000_000L % 1000;
        long thousands = n / 1000 % 1000;
        long rest = n % 1000;
        if (billions > 0) append(out, scale(billions, "miliarda", "miliardy", "miliard"));
        if (millions > 0) append(out, scale(millions, "milion", "miliony", "milionů"));
        if (thousands > 0) append(out, thousands == 1 ? "tisíc" : scale(thousands, "tisíc", "tisíce", "tisíc"));
        if (rest > 0) append(out, below1000((int) rest));
        return out.toString();
    }

    private static String scale(long count, String one, String few, String many) {
        String number = count == 1 ? (one.equals("miliarda") ? "jedna" : "jeden") : count == 2 && one.equals("miliarda") ? "dvě"
                : count == 2 && one.equals("tisíc") ? "dva" : below1000((int) count);
        String noun = count == 1 ? one : count >= 2 && count <= 4 ? few : many;
        return number + " " + noun;
    }

    private static String below1000(int n) {
        StringBuilder out = new StringBuilder();
        if (n >= 100) append(out, HUNDREDS[n / 100]);
        int r = n % 100;
        if (r >= 20) {
            append(out, TENS[r / 10]);
            if (r % 10 > 0) append(out, ONES[r % 10]);
        } else if (r > 0 || n == 0) {
            append(out, ONES[r]);
        }
        return out.toString();
    }

    private static void append(StringBuilder out, String part) {
        if (out.length() > 0) out.append(' ');
        out.append(part);
    }
}
