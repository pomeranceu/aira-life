package cz.aira.next.p5;

import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * "Thank you." - "Thank you? I suppose I did earn it." The user minded how often a reply starts by giving their own words back
 * as a question (2026-12-28: 7 of 20 with the 9B model, still 5 with a rule in the prompt). Only questions count: "Good night."
 * or "I love you." said back is an answer. Works on the start of a stream.
 * Accounts of what the user did ("I'll just remember that…") are left out anywhere in a reply.
 * The same for "I was just about to jump, and now you want me to click?": nearly every reply to a row of commands opened so.
 */
final class Parrot {
    /** Replies between two repetitions that may stay: now and then it is natural. */
    static final int EVERY = 10;
    private static final int LONGEST = 180;
    private static final Pattern FIRST = Pattern.compile("^\\s*[^.!?…]+[.!?…]+[\"“”]*(?=\\s|$)");
    private static final Pattern NAGS = Pattern.compile("(?iU)^[\\s\"“„]*(?:(?:oh|ah|so|well|hm+|tak|takže|no|jo|ach)[, ]+)*(?:"
            + "(?:i|you|first|we)\\b.*\\b(?:and|but|so)\\s+now\\s+(?:you\\b|i (?:have|need) to\\b|i['’]m supposed)"
            + "|i(?: was|['’]m) (?:just |still )?(?:about to|in the middle of)\\b|i(?:['’]ve)? (?:only )?just (?:did|done|gave|given|showed|shown|opened|finished|jumped|walked)\\b"
            + "|you (?:really |just |now |already |also )*want(?:ed)? me to\\b.*\\?"
            + "|(?:zrovna|právě|sotva|nejdřív|teprve|teď|před chvílí)\\b.*\\b(?:a|ale|už)\\s+(?:teď|hned|už|zas|zase)\\b.*"
            + "|(?:ty )?(?:teď |zase |už )*(?:po mně|ode mě) (?:teď |zase |už )*chceš\\b.*)");
    private static final Pattern WORD = Pattern.compile("[\\p{L}\\d]+(?:'\\p{L}+)?");
    private static final Map<String, String> TURNED = Map.ofEntries(Map.entry("you", "i"), Map.entry("i", "you"), Map.entry("me", "you"), Map.entry("your", "my"), Map.entry("my", "your"),
            Map.entry("i'm", "you're"), Map.entry("you're", "i'm"), Map.entry("am", "are"), Map.entry("are", "am"), Map.entry("můj", "tvůj"), Map.entry("moje", "tvoje"), Map.entry("mě", "tebe"), Map.entry("tebe", "mě"), Map.entry("ty", "já"), Map.entry("já", "ty"));
    private static final Set<String> FILLER = Set.of("a", "an", "the", "oh", "so", "well", "and", "my", "your", "really", "just", "tak", "no", "jo", "hm");

    // "I'll just remember that you promised, and see if you keep it.": 25 replies in one evening ended so (2026-12-29), copied from her own history.
    private static final String TIC = "(?:you know )?(?:i['’]ll|i will|i['’]m (?:just )?(?:going to|gonna)) (?:(?:just|only|also|always|simply) )*(?:remember|keep (?:it |that )?in mind|count how many)\\b|(?:i['’]m|i am) (?:(?:just|only|still)[ .…]*)*(?:keeping (?:track|count|score)|counting)\\b"
            + "|(?:já )?(?:si )?(?:to )?(?:(?:jen|jenom|prostě) )*(?:(?:budu si|si) (?:to )?(?:(?:jen|jenom|prostě) )*(?:pamatovat|zapamatuj[iu]|pamatuj[iu])|zapamatuj[iu] si)\\b";
    private static final Pattern NOTES = Pattern.compile("(?iU)^[\\s\"“„]*(?:(?:oh|ah|so|well|fine|okay|but|and|tak|takže|no|jo|dobře|a|ale)[, ]+)*(?:" + TIC + ")");
    private static final Pattern NOTES_AT_END = Pattern.compile("(?iU)\\s*[,;–—-]+\\s*(?:(?:but|and|so|a|ale) )?(?:" + TIC + ")[^.!?…]*");
    private static final Pattern ASKED_TO_REMEMBER = Pattern.compile("(?iU)\\b(?:remember|remind|forget|pamatuj\\w*|zapamatuj\\w*|nezapome\\w*)\\b");

    private final String user;
    private final boolean mayStay;
    private final StringBuilder held = new StringBuilder();
    private String spare = ""; // left out, but better than saying nothing at all
    private boolean said;
    boolean stayed; // a repetition was left in the reply
    String dropped = "";

    Parrot(String user, boolean mayStay) {
        this.user = user;
        this.mayStay = mayStay;
    }

    /** What may go on now, whole sentences only (the voice needs them whole anyway). */
    String feed(String text) {
        held.append(text);
        return decide(false);
    }

    String finish() {
        String rest = decide(true);
        if (said || spare.isEmpty()) return rest;
        said = true;
        if (notes(spare)) return Pattern.compile("\\p{L}*[ěščřžýáíéůú]").matcher(spare).find() ? "Dobře." : "Okay.";
        stayed = true;
        return spare;
    }

    private String decide(boolean end) {
        StringBuilder out = new StringBuilder();
        while (!held.isEmpty()) {
            Matcher m = FIRST.matcher(held);
            boolean whole = m.find() && (end || m.end() < held.length());
            if (!whole && !end && held.length() <= LONGEST) break;
            int to = whole ? m.end() : held.length();
            while (to < held.length() && Character.isWhitespace(held.charAt(to))) to++;
            String sentence = held.substring(0, to);
            held.delete(0, to);
            boolean habit = nags(sentence) || notes(sentence) && !ASKED_TO_REMEMBER.matcher(user).find();
            boolean repeats = !said && repeats(user, sentence);
            if (repeats && !habit && mayStay) stayed = true;
            else if (repeats || habit) {
                if (!said) spare = sentence;
                dropped += sentence.strip() + " ";
                continue;
            }
            String kept = ASKED_TO_REMEMBER.matcher(user).find() ? sentence : NOTES_AT_END.matcher(sentence).replaceAll("");
            if (!kept.isBlank()) said = true;
            out.append(kept);
        }
        return out.toString();
    }

    /** "I'll just remember that…": keeps accounts of what the user does. */
    static boolean notes(String sentence) { return NOTES.matcher(sentence).find(); }

    /** Counts up what she has already done for the user, or that they want yet another thing. */
    static boolean nags(String sentence) { return NAGS.matcher(sentence).find(); }

    static boolean repeats(String user, String sentence) {
        if (!sentence.contains("?")) return false;
        List<String> said = words(sentence);
        Set<String> theirs = new HashSet<>(words(user));
        for (String w : List.copyOf(theirs)) if (TURNED.containsKey(w)) theirs.add(TURNED.get(w));
        List<String> core = said.stream().filter(w -> !FILLER.contains(w)).toList();
        return !core.isEmpty() && core.stream().filter(theirs::contains).count() >= 0.75 * core.size();
    }

    private static List<String> words(String text) {
        return WORD.matcher(text.toLowerCase(Locale.ROOT).replace('’', '\'')).results().map(r -> r.group()).toList();
    }
}
