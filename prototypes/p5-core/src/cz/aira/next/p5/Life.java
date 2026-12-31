package cz.aira.next.p5;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.ai.api.AiTypes.ToolSpec;

/**
 * Her own life: a mood that lasts to the next day, a wish and a diary, kept in one file. In a quiet moment the model decides
 * what she does (see {@link ConversationEngine#live}); everything here is harmless: words, her body, reading the web on fixed topics and,
 * only at level 3, two ways of teasing. She never closes, clicks or types anything on her own.
 */
final class Life {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd'T'HH:mm");
    private static final int DIARY = 200;
    private static final int TOLD = 8;
    private static final int SPOKEN_ALONE = 3;
    private static final long ASLEEP_GAP_MS = 10 * 60_000;
    private static final long FREE_ASLEEP_GAP_MS = 110_000;
    private static final long FREE_LOOK_GAP_MS = 90_000;
    private static final long TEASE_GAP_MS = 4 * 60_000;
    private static final long LOOK_GAP_MS = 3 * 60_000;
    static final List<String> TEASES = List.of("grab_cursor", "get_in_way");

    /** What she may read about on her own. Fixed, so that nothing from the talk can get into a search. */
    static final Map<String, String> TOPICS = Map.of("anime", "new anime this season", "games", "new indie games this week", "space", "space discovery news", "animals", "surprising animal facts",
            "food", "unusual desserts from around the world", "music", "new city pop and anime songs", "japan", "interesting places in Japan", "odd_news", "funny odd news this week");

    private final Path file;
    private final ObjectNode state;
    private final List<String> lastActs = new ArrayList<>();
    private int spokenAlone;
    private long spokeAt = Long.MIN_VALUE / 2;
    private long lookedAt = Long.MIN_VALUE / 2;
    private long teasedAt = Long.MIN_VALUE / 2;

    Life(Path file) {
        this.file = file;
        ObjectNode read = JSON.createObjectNode();
        if (Files.exists(file)) try {
            if (JSON.readTree(Files.readString(file)) instanceof ObjectNode o) read = o;
        } catch (IOException e) { // kept aside, not lost
            try { Files.move(file, file.resolveSibling(file.getFileName() + ".vadny"), StandardCopyOption.REPLACE_EXISTING); } catch (IOException ignored) { }
        }
        state = read;
    }

    /** What she wrote down from the talks. */
    synchronized List<String> memories() {
        List<String> out = new ArrayList<>();
        state.path("diary").forEach(d -> out.add(d.path("text").asText()));
        return out;
    }

    synchronized void forget(String memory) {
        ArrayNode days = state.withArray("diary");
        for (int i = days.size() - 1; i >= 0; i--) if (days.get(i).path("text").asText().equals(memory)) days.remove(i);
        save();
    }

    /** The user spoke to her. */
    synchronized void answered() {
        spokenAlone = 0;
        lastActs.clear();
    }

    /** {@code free} = level 3: only the page's pace holds her back. */
    private boolean maySpeak(boolean awake, boolean free, long nowMs) { return free ? awake || nowMs - spokeAt > FREE_ASLEEP_GAP_MS : awake ? spokenAlone < SPOKEN_ALONE : nowMs - spokeAt > ASLEEP_GAP_MS; }

    /** What she can choose from now. The small model would only talk: nothing twice in a row, silence at most twice. */
    synchronized List<String> choices(boolean awake, boolean body, boolean web, boolean tease, boolean eyes, long nowMs) {
        List<String> out = new ArrayList<>(List.of("nothing"));
        if (maySpeak(awake, tease, nowMs)) out.add("speak");
        if (body) out.add("move");
        if (web) out.add("read");
        if (eyes && maySpeak(awake, tease, nowMs) && nowMs - lookedAt > (tease ? FREE_LOOK_GAP_MS : LOOK_GAP_MS)) out.add("look");
        if (tease && maySpeak(awake, true, nowMs) && nowMs - teasedAt > TEASE_GAP_MS) out.addAll(TEASES);
        int n = lastActs.size();
        if (n >= 1 && out.size() > 1 && (!lastActs.get(n - 1).equals("nothing") || n >= 2 && lastActs.get(n - 2).equals("nothing"))) out.remove(lastActs.get(n - 1));
        return out;
    }

    static ToolSpec decision(List<String> choices, List<String> movements, boolean news) {
        ObjectNode schema = JSON.createObjectNode().put("type", "object");
        ObjectNode p = schema.putObject("properties");
        field(p, "mood", "How you feel now, one to three words.");
        field(p, "why", "What really caused the mood, a few words.");
        field(p, "want", "What you would like now, a few words.");
        choice(p, "act", "What you do now. nothing = stay quiet; speak = say something to the user; move = do something with your body, silently; read = read something on the web for yourself."
                + (choices.contains("look") ? " look = glance at the user's screen and say something about it." : "")
                + (choices.contains(TEASES.get(0)) ? " grab_cursor = playfully take the user's mouse cursor for two seconds; get_in_way = walk to the middle of the screen in front of what they are doing." : ""), choices);
        if (choices.contains("move")) choice(p, "movement", "Only for move.", movements);
        if (choices.contains("read")) choice(p, "topic", "Only for read.", TOPICS.keySet().stream().sorted().toList());
        field(p, "about", "Only for speak: a new subject from your own life, opinions or memories, or a question; not what you two have already talked about.");
        if (news) field(p, "diary", "A fact the user said about themselves that is worth remembering for weeks, in their own words. Empty when there is none.");
        schema.putArray("required").add("mood").add("why").add("want").add("act");
        if (news) ((ArrayNode) schema.path("required")).add("diary");
        return new ToolSpec("decide", "What you feel and what you do now.", schema);
    }

    private static void field(ObjectNode p, String name, String text) { p.putObject(name).put("type", "string").put("description", text); }

    private static void choice(ObjectNode p, String name, String text, List<String> values) {
        ArrayNode e = p.putObject(name).put("type", "string").put("description", text).putArray("enum");
        values.forEach(e::add);
    }

    /** Takes over the mood, wish and diary; returns what she does. {@code heard}: the user's own words, the only source of facts. */
    synchronized String decided(JsonNode a, List<String> choices, long nowMs, String heard) {
        for (String f : List.of("mood", "why", "want")) if (!text(a, f).isEmpty()) state.put(f, text(a, f));
        state.put("at", LocalDateTime.now().format(TIME));
        if (said(text(a, "diary"), heard)) diary(text(a, "diary"));
        String act = a.path("act").asText("");
        if (!choices.contains(act)) { // it asked for what is not on offer (mostly talking again): something else she feels like
            List<String> other = act.equals("speak") ? choices.stream().filter(c -> c.equals("move") || c.equals("read") || c.equals("look") || TEASES.contains(c)).toList() : List.of();
            act = other.isEmpty() ? "nothing" : other.get(java.util.concurrent.ThreadLocalRandom.current().nextInt(other.size()));
        }
        lastActs.add(act);
        if (lastActs.size() > 5) lastActs.remove(0);
        if (TEASES.contains(act)) teasedAt = nowMs;
        if (act.equals("look")) lookedAt = nowMs;
        if (act.equals("speak") || act.equals("look") || TEASES.contains(act)) { // she says something with it
            spokenAlone++;
            spokeAt = nowMs;
        }
        save();
        return act;
    }

    private static String text(JsonNode a, String field) {
        String s = a.path(field).asText("").replaceAll("\\s+", " ").strip();
        return s.length() > 220 ? s.substring(0, 220) : s;
    }

    /** Something she did or lived through. The same thing is not written twice. */
    synchronized void diary(String entry) {
        String said = entry.replaceAll("\\s+", " ").strip();
        if (said.length() < 8 || said.matches("(?i)(empty|nothing|none|n/a)\\b.{0,20}")) return;
        ArrayNode days = state.withArray("diary");
        for (JsonNode d : days) if (alike(d.path("text").asText(), said)) return;
        days.addObject().put("at", LocalDateTime.now().format(TIME)).put("text", said);
        while (days.size() > DIARY) days.remove(0);
        save();
    }

    /** At least half of the entry's longer words come from the user: the model wrote its own inventions down as facts (2026-12-28). */
    static boolean said(String entry, String heard) {
        List<String> words = java.util.Arrays.stream(entry.toLowerCase(Locale.ROOT).split("\\W+")).filter(w -> w.length() > 3 && !w.equals("user") && !w.equals("they") && !w.equals("their") && !w.equals("that")).toList();
        var known = java.util.Set.copyOf(List.of(heard.toLowerCase(Locale.ROOT).split("\\W+")));
        return !words.isEmpty() && words.stream().filter(known::contains).count() * 2 >= words.size();
    }

    /** Most words are the same. */
    static boolean alike(String a, String b) {
        var x = new java.util.HashSet<>(List.of(a.toLowerCase(Locale.ROOT).split("\\W+")));
        var y = new java.util.HashSet<>(List.of(b.toLowerCase(Locale.ROOT).split("\\W+")));
        int smaller = Math.min(x.size(), y.size());
        x.retainAll(y);
        return x.size() >= 0.75 * smaller;
    }

    /** For her prompt; "" before her first decision. */
    synchronized String told() {
        StringBuilder out = new StringBuilder();
        if (state.hasNonNull("mood")) out.append("\n- Your mood ").append(ago(state.path("at").asText())).append(": ").append(state.path("mood").asText()).append(", because ").append(state.path("why").asText())
                .append(". You would like: ").append(state.path("want").asText()).append(". Let it colour what you say and what you agree to; never announce it like a report.");
        JsonNode days = state.path("diary");
        if (!days.isEmpty()) out.append("\n- Your own memories (true; bring one up only when it fits, never recite them):");
        for (int i = Math.max(0, days.size() - TOLD); i < days.size(); i++) out.append("\n  * ").append(ago(days.get(i).path("at").asText())).append(": ").append(days.get(i).path("text").asText());
        return out.toString();
    }

    synchronized String lastActs() { return lastActs.isEmpty() ? "nothing yet" : String.join(", ", lastActs); }

    private static String ago(String at) {
        try {
            long m = ChronoUnit.MINUTES.between(LocalDateTime.parse(at, TIME), LocalDateTime.now());
            return m < 10 ? "now" : m < 90 ? m + " minutes ago" : m < 36 * 60 ? Math.round(m / 60.0) + " hours ago" : Math.round(m / 1440.0) + " days ago";
        } catch (java.time.format.DateTimeParseException e) {
            return "some time ago";
        }
    }

    private void save() {
        try {
            Path tmp = file.resolveSibling(file.getFileName() + ".tmp");
            Files.writeString(tmp, JSON.writerWithDefaultPrettyPrinter().writeValueAsString(state), StandardCharsets.UTF_8);
            Files.move(tmp, file, StandardCopyOption.REPLACE_EXISTING);
        } catch (IOException e) {
            java.util.logging.Logger.getLogger("aira.p5").warning("Deník se neuložil: " + e.getMessage());
        }
    }
}
