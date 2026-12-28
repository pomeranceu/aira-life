package cz.aira.next.p5;

/**
 * Leaves out what a roleplaying model writes but must not say: "(smiles softly)" and "*waves*", and the form of a script:
 * "Aira: " at the start of a line and the quotes of a line that starts with one. Works on a stream.
 * A bracket with a digit ("(2019)") stays, and so does one that never closes.
 */
final class StageDirections {
    private final StringBuilder held = new StringBuilder();
    private char close;
    private static final String LABEL = "aira:";
    private final StringBuilder start = new StringBuilder(); // the start of a line while it may still be the label
    private boolean atStart = true;
    private boolean quoted;

    String feed(String text) {
        StringBuilder out = new StringBuilder();
        for (char c : text.toCharArray()) out.append(directions(script(c)));
        return out.toString();
    }

    private String script(char c) {
        boolean quote = "\"\u201c\u201d\u201e".indexOf(c) >= 0;
        if (c == '\n') {
            String rest = start.toString();
            start.setLength(0);
            atStart = true;
            quoted = false;
            return rest + c;
        }
        if (!atStart) return quoted && quote ? "" : String.valueOf(c);
        if (start.isEmpty() && Character.isWhitespace(c)) return String.valueOf(c);
        if (start.isEmpty() && quote) { // "Aira: may also come after it
            quoted = true;
            return "";
        }
        start.append(c);
        if (LABEL.startsWith(start.toString().toLowerCase(java.util.Locale.ROOT))) {
            if (start.length() == LABEL.length()) start.setLength(0); // the label is gone, a quote may follow
            return "";
        }
        atStart = false;
        String rest = start.toString();
        start.setLength(0);
        return quoted ? rest.replaceAll("[\"\u201c\u201d\u201e]", "") : rest;
    }

    private String directions(String text) {
        StringBuilder out = new StringBuilder();
        for (char c : text.toCharArray()) {
            if (close == 0) {
                if (c == '(' || c == '*') {
                    close = c == '(' ? ')' : '*';
                    held.append(c);
                } else out.append(c);
                continue;
            }
            held.append(c);
            if (c != close) continue;
            if (held.chars().anyMatch(Character::isDigit)) out.append(held);
            held.setLength(0);
            close = 0;
        }
        return out.toString();
    }

    String finish() {
        String rest = directions(start.toString()) + held;
        start.setLength(0);
        held.setLength(0);
        close = 0;
        return rest;
    }
}
