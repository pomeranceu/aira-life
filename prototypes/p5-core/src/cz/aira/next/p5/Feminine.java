package cz.aira.next.p5;

import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * AIRA speaks about herself as a woman; the model (qwen3.5:9b) still slipped into the masculine ("Mluvil jsem",
 * "rád bych", "Našel jsem") in about one reply of three. This corrects only first-person forms that cannot
 * refer to anybody else: a past participle bound to "jsem" / "bych", and "rád"/"sám" next to them. Second and
 * third person ("bys rád", "je rád", "byl jsi") are never touched.
 */
public final class Feminine {
    private Feminine() { }

    private static final String PRONOUNS = "(?:(?:to|ti|tě|tu|se|si|mu|jí|ji|ho|je|tam|už|taky|také|ještě|právě|vždycky|nikdy|ne)\\s+){0,2}";
    // "udělal jsem", "byl bych"
    private static final Pattern BEFORE = Pattern.compile("(?iuU)\\b(\\p{L}{2,}?)(l)(\\s+(?:jsem|bych))\\b");
    // "jsem to udělal", "bych to udělal", "jsem byl"
    private static final Pattern AFTER = Pattern.compile("(?iuU)\\b((?:jsem|bych)\\s+" + PRONOUNS + ")(\\p{L}{2,}?)(l)\\b");
    private static final Pattern GLAD = Pattern.compile("(?iuU)\\b(jsem|bych|budu|mám|mám to|mám je|ho mám|to mám)(\\s+)rád\\b|\\b(rád)(\\s+(?:bych|jsem|budu))\\b");
    private static final Pattern ALONE = Pattern.compile("(?iuU)\\b(jsem|bych)(\\s+)sám\\b|\\b(sám)(\\s+(?:jsem|bych))\\b");
    // Words ending in -l that are not past participles (after "jsem": "jsem tvůj cíl").
    private static final Set<String> NOT_VERBS = Set.of("cíl", "styl", "model", "hotel", "anděl", "kostel", "úhel", "sval", "kanál",
            "signál", "materiál", "ideál", "mol", "bol", "fotbal", "festival", "originál", "potenciál", "tunel", "panel",
            "personál", "apríl", "profil", "detail", "e-mail", "mail", "tel", "nul", "pól");
    private static final Pattern PARTICIPLE = Pattern.compile("(?iuU).*(a|á|e|ě|i|í|y|u|ou|ek|k|š|r|d|t|ed|ét)$");

    public static String fix(String text) {
        String s = text;
        s = replace(BEFORE, s, m -> participle(m.group(1) + m.group(2)) + m.group(3));
        s = replace(AFTER, s, m -> m.group(1) + participle(m.group(2) + m.group(3)));
        s = replace(GLAD, s, m -> m.group(1) != null ? m.group(1) + m.group(2) + "ráda" : keepCase(m.group(3), "ráda") + m.group(4));
        s = replace(ALONE, s, m -> m.group(1) != null ? m.group(1) + m.group(2) + "sama" : keepCase(m.group(3), "sama") + m.group(4));
        return s;
    }

    /** "udělal" -> "udělala", "šel" -> "šla", "našel" -> "našla"; non-verbs unchanged. */
    static String participle(String word) {
        String lower = word.toLowerCase();
        if (NOT_VERBS.contains(lower) || !PARTICIPLE.matcher(lower.substring(0, lower.length() - 1)).matches()) return word;
        if (lower.endsWith("šel")) return word.substring(0, word.length() - 2) + "la"; // šel -> šla
        return word + "a";
    }

    private static String keepCase(String original, String replacement) {
        return Character.isUpperCase(original.charAt(0)) ? Character.toUpperCase(replacement.charAt(0)) + replacement.substring(1) : replacement;
    }

    private static String replace(Pattern p, String s, java.util.function.Function<Matcher, String> f) {
        Matcher m = p.matcher(s);
        StringBuilder out = new StringBuilder();
        while (m.find()) m.appendReplacement(out, Matcher.quoteReplacement(f.apply(m)));
        m.appendTail(out);
        return out.toString();
    }
}
