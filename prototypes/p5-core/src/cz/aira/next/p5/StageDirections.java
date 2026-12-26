package cz.aira.next.p5;

/**
 * Leaves out what a roleplaying model writes but must not say: "(smiles softly)" and "*waves*". Works on a stream.
 * A bracket with a digit ("(2019)") stays, and so does one that never closes.
 */
final class StageDirections {
    private final StringBuilder held = new StringBuilder();
    private char close;

    String feed(String text) {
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
        String rest = held.toString();
        held.setLength(0);
        close = 0;
        return rest;
    }
}
