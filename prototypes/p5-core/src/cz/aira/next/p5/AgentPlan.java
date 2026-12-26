package cz.aira.next.p5;

import java.util.ArrayList;
import java.util.List;
import java.util.Random;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.ai.api.AiTypes.ToolCallRequest;

/**
 * Clear tasks the core carries out itself before the model is asked, so the model only says what happened.
 * Live runs 2026-11-27/28 with qwen3.5:9b choosing tools itself: "Najdi mi něco zajímavého" started music,
 * "Překvap mě" ended with a gesture only, searches used the user's literal sentence. Anything not recognised here
 * is left to the model as before.
 */
public final class AgentPlan {
    private AgentPlan() { }

    /** Tool calls to run now; readTop = after the search, also read the best result. */
    public record Plan(String why, List<ToolCallRequest> calls, boolean readTop) {
        /** What the model is told to say about the result (the user does not see it). */
        public String hint() { return hint(false); }

        String hint(boolean english) {
            String tool = calls.get(0).name();
            if (english) return readTop
                    ? "Pick one concrete, really interesting thing from the page and say it in your own words in 1-2 sentences. Do not mention the page or the search."
                    : switch (tool) {
                        case "music_play" -> "Say in one sentence what is playing, the station name exactly as in the result. If nothing plays, say so.";
                        case "web_search" -> "Answer from the results in 1-3 sentences. If the answer is not there, say so; make nothing up.";
                        case "web_read" -> "Answer from the page. If it could not be opened, say so and do not invent its content.";
                        default -> "Say in one short sentence what you are doing.";
                    };
            if (readTop) return "Vyber z přečtené stránky jednu konkrétní, opravdu zajímavou věc a řekni ji vlastními slovy v 1–2 větách. "
                    + "Stránku ani hledání nezmiňuj. Když stránka nic zajímavého neobsahuje, vyber to nejlepší z výsledků hledání.";
            return switch (tool) {
                case "music_play" -> "Jednou větou řekni, co hraje – název stanice přesně podle výsledku, nic si k němu nepřidávej. "
                        + "Když hudba nehraje, řekni to po pravdě.";
                case "web_search" -> "Odpověz podle výsledků 1–3 větami. Když v nich odpověď není, řekni to; nic si nevymýšlej.";
                case "web_read" -> "Odpověz podle obsahu stránky. Když ji nešlo otevřít, řekni to po pravdě a obsah si nevymýšlej.";
                default -> "Jednou krátkou větou řekni, co právě děláš.";
            };
        }
    }

    private static final Pattern URL = Pattern.compile("https?://\\S+");
    // A request to play (not "máš ráda hudbu?"): a verb that asks for it.
    private static final Pattern PLAY_VERB = Pattern.compile("\\b(pust|zahraj|hraj|spust|najdi|vyber|dej|chci|potrebuju|zapni|play|put on|find|start)\\w*");
    private static final Pattern SURPRISE = Pattern.compile("\\b(prekvap\\w*|nudim se|bav me|udelej neco|surprise me|i m bored|entertain me)\\b");
    // Open requests without a topic: "Najdi mi něco zajímavého.", "Řekni mi nějakou zajímavost.", "Co je nového?"
    private static final Pattern OPEN = Pattern.compile("\\b(neco zajimav\\w*|nejakou zajimavost|nejake zajimavost\\w*|zajimavost\\w*|neco noveho|co je noveho|something interesting|(a |some )?fun facts?|what s new)\\b");
    private static final Pattern NEWS = Pattern.compile("\\b(co je noveho|deje ve svete|novinky|zpravy|what s new|the news|in the world)\\b");
    private static final Pattern TOPIC = Pattern.compile("(?iu)\\b(?:o|ze|z|na téma|ohledně|about)\\s+(\\p{L}[\\p{L} ]{2,40})");
    // Words that only introduce a search, removed to get the query.
    private static final Pattern LEAD = Pattern.compile("(?iuU)^(?:\\s*(?:(?:airo|aira|prosím|hele|tak|a|mi|si|pro mě|na internetu|na netu|na webu|"
            + "najdi|najdeš|vyhledej|vyhledat|hledej|dohledej|zjisti|zjistíš|podívej se|mrkni|můžeš|mohla bys|řekni|hey|please|can you|could you|search for|search the web for|search|look up|google|find out|find me|find|tell me|on the internet|online)\\b|,))+\\s*");

    static final List<String> TOPICS = List.of("vesmír", "zvířata", "historie", "lidské tělo", "oceány", "technologie", "příroda",
            "vynálezy", "dinosauři", "počasí a klima");
    static final List<String> TOPICS_EN = List.of("space", "animals", "history", "the human body", "oceans", "technology", "nature",
            "inventions", "dinosaurs", "weather");

    /** The plan for this message, or null when the model should decide. */
    public static Plan forUtterance(String userText, Set<String> tools, Random random) { return forUtterance(userText, tools, random, false); }

    static Plan forUtterance(String userText, Set<String> tools, Random random, boolean english) {
        String n = Utterances.normalize(userText);
        if (n.isEmpty() || Utterances.asksForMusicStop(userText)) return null; // stop is done by the core already

        Matcher url = URL.matcher(userText);
        if (url.find() && tools.contains("web_read")) {
            return new Plan("adresa ve zprávě", List.of(call("web_read", "url", url.group().replaceAll("[.,!?)]+$", ""))), false);
        }
        if (Utterances.asksForMusic(userText) && PLAY_VERB.matcher(n).find() && tools.contains("music_play")) {
            return new Plan("hudba", List.of(call("music_play", "style", Utterances.musicStyle(userText))), false);
        }
        if (SURPRISE.matcher(n).find()) {
            List<Plan> options = new ArrayList<>();
            if (tools.contains(AvatarBridge.TOOL)) {
                options.add(new Plan("překvapení: tanec", List.of(call(AvatarBridge.TOOL, "action", "dance")), false));
            }
            if (tools.contains("music_play")) {
                String style = List.of("chillout", "jazz", "lofi", "dance").get(random.nextInt(4));
                options.add(new Plan("překvapení: hudba", List.of(call("music_play", "style", style)), false));
            }
            if (tools.contains("web_search")) options.add(openSearch(random, english));
            return options.isEmpty() ? null : options.get(random.nextInt(options.size()));
        }
        if (!tools.contains("web_search")) return null;
        if (NEWS.matcher(n).find() && !n.matches(".*\\b(pocasi|kurz)\\b.*")) {
            return new Plan("zprávy", List.of(call("web_search", "query", english ? "top world news today" : "hlavní zprávy dnes")), true);
        }
        if (OPEN.matcher(n).find()) {
            Matcher topic = TOPIC.matcher(userText.replaceAll("[.!?]", ""));
            if (topic.find()) return new Plan("zajímavost na téma", List.of(call("web_search", "query", (english ? "interesting facts about " : "zajímavosti ") + topic.group(1).trim())), true);
            return openSearch(random, english);
        }
        if (Utterances.asksForSearch(userText)) {
            String query = query(userText);
            if (!query.isBlank()) return new Plan("hledání", List.of(call("web_search", "query", query)), false);
        }
        return null;
    }

    /** "Najdi mi recept na svíčkovou, prosím." -> "recept na svíčkovou". */
    static String query(String userText) {
        String q = LEAD.matcher(userText.strip()).replaceFirst("");
        q = q.replaceAll("(?iu)[,]?\\s*(prosím|díky|airo|aira)\\s*[.!?]*$", "").replaceAll("[.!]+$", "").strip();
        return q.isEmpty() ? userText.strip() : q;
    }

    private static Plan openSearch(Random random, boolean english) {
        List<String> topics = english ? TOPICS_EN : TOPICS;
        String topic = topics.get(random.nextInt(topics.size()));
        return new Plan("zajímavost (" + topic + ")", List.of(call("web_search", "query", (english ? "interesting facts about " : "zajímavosti ") + topic)), true);
    }

    private static ToolCallRequest call(String tool, String key, String value) {
        ObjectNode args = JsonNodeFactory.instance.objectNode().put(key, value);
        return new ToolCallRequest(tool, args);
    }
}
