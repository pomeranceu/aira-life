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
                        case "video_search" -> "Say in 1-2 sentences what the newest video is called and when it came out, with the date in plain words. No addresses.";
                        case "open_url" -> "Say in one short sentence that you opened it, with the name of the site and not its address. If it failed, say so.";
                        case "spotify_play", "media_control" -> "Say in one short sentence what the result says, the song name exactly as there. If it failed, say so.";
                        case "music_play" -> "Say in one sentence what is playing, the station name exactly as in the result. If nothing plays, say so.";
                        case "web_search" -> "Answer from the results in 1-3 sentences. If the answer is not there, say so; make nothing up.";
                        case Eyes.NAME -> "You have just looked at the user's screen. Answer from what is there in 1-2 sentences, in your own way. If the look failed, say so and invent nothing.";
                        case "web_read" -> "Answer from the page. If it could not be opened, say so and do not invent its content.";
                        default -> "Say in one short sentence what you are doing.";
                    };
            if (readTop) return "Vyber z přečtené stránky jednu konkrétní, opravdu zajímavou věc a řekni ji vlastními slovy v 1–2 větách. "
                    + "Stránku ani hledání nezmiňuj. Když stránka nic zajímavého neobsahuje, vyber to nejlepší z výsledků hledání.";
            return switch (tool) {
                case "video_search" -> "Řekni 1–2 větami, jak se jmenuje nejnovější video a kdy vyšlo. Žádné adresy.";
                case "open_url" -> "Jednou krátkou větou řekni, že jsi stránku otevřela; řekni její jméno, ne adresu. Když se to nepovedlo, řekni to.";
                case "spotify_play", "media_control" -> "Jednou krátkou větou řekni, co je ve výsledku, název skladby přesně podle něj. Když se to nepovedlo, řekni to.";
                case "music_play" -> "Jednou větou řekni, co hraje – název stanice přesně podle výsledku, nic si k němu nepřidávej. "
                        + "Když hudba nehraje, řekni to po pravdě.";
                case "web_search" -> "Odpověz podle výsledků 1–3 větami. Když v nich odpověď není, řekni to; nic si nevymýšlej.";
                case Eyes.NAME -> "Právě ses podívala na obrazovku uživatele. Odpověz podle toho 1–2 větami, po svém. Když se to nepovedlo, řekni to a nic si nevymýšlej.";
                case "web_read" -> "Odpověz podle obsahu stránky. Když ji nešlo otevřít, řekni to po pravdě a obsah si nevymýšlej.";
                default -> "Jednou krátkou větou řekni, co právě děláš.";
            };
        }
    }

    private static final Pattern LOOK = Pattern.compile("\\b(look at (my|the|this) (screen|monitor|display)|(what|anything|something)\\b.{0,30}\\b(on|at) (my|the) (screen|monitor|display)|(can|do) you see (my|the|this) (screen|monitor)"
            + "|(see|guess|tell me) what i m (doing|looking at|watching|playing|reading)|what am i (doing|looking at|watching|playing|reading)|podivej se (mi )?na (moji |mou |moj |tu )?(obrazovk|monitor)\\w*|co (mam|je|vidis)\\b.{0,20}\\b(obrazov|monitor)\\w*|vidis (mi )?(moji |mou |na )?(obrazovk|monitor)\\w*|co (ted |prave |zrovna )?delam)\\b");

    /** She is asked to look at the screen. */
    static boolean looks(String userText) { return LOOK.matcher(Utterances.normalize(userText).replaceAll("[^\\p{L}\\p{N}]+", " ")).find(); }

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

        if (Utterances.signs(userText) && tools.contains("handwrite")) return new Plan("podpis", List.of(call("handwrite", "text", "Aira")), false);
        if (Utterances.drawThis(userText) && tools.contains("draw")) return new Plan("kreslení", List.of(call("draw", "what", userText)), false);
        if (looks(userText) && tools.contains(Eyes.NAME)) return new Plan("obrazovka", List.of(new ToolCallRequest(Eyes.NAME, new com.fasterxml.jackson.databind.ObjectMapper().createObjectNode())), false);
        ToolCallRequest page = media(userText) == null ? page(userText) : null;
        if (page != null && tools.contains(page.name())) return new Plan("stránka", List.of(page), false);
        Matcher url = URL.matcher(userText);
        if (url.find() && tools.contains("web_read")) {
            return new Plan("adresa ve zprávě", List.of(call("web_read", "url", url.group().replaceAll("[.,!?)]+$", ""))), false);
        }
        ToolCallRequest media = media(userText);
        if (media != null && tools.contains(media.name())) return new Plan("přehrávač", List.of(media), false);
        String creator = newVideoOf(userText);
        if (creator != null && tools.contains("video_search")) {
            ToolCallRequest search = call("video_search", "query", creator);
            ((ObjectNode) search.arguments()).put("newest", "yes");
            return new Plan("nová videa", List.of(search), false);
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

    /** Something she found; kept so that "open it" works after any search. */
    record Link(String title, String url) { }

    private static final Pattern RESULT_LINE = Pattern.compile("(?m)^\\d+\\. (.*) – (https?://\\S+)$");

    static List<Link> links(String result) {
        List<Link> out = new ArrayList<>();
        Matcher m = RESULT_LINE.matcher(result);
        while (m.find()) out.add(new Link(m.group(1).strip(), m.group(2)));
        return out;
    }

    private static final String THING = "(?:video|link|page|site|article|result|clip|song|one|clanek|odkaz|stranku|vysledek|pisnicku)";
    private static final String DO = "(?:open(?: up)?|play|start|run|launch|show|watch|put on|turn on|otevri|otevrit|pust|pustit|spust|spustit|zapni|prehraj|ukaz)(?: mi| me)?";
    private static final List<String> ORDER = List.of("first|prvni", "second|druh(?:y|ou|e)", "third|treti", "fourth|ctvrt(?:y|ou|e)", "fifth|pat(?:y|ou|e)", "sixth|sest(?:y|ou|e)");
    private static final Pattern OPEN_FOUND = Pattern.compile("^(?:yes |yeah |sure |great |jo |ano |jasne |dobre |so |then |pak )*" + DO
            + " (?:it|that|this|them|to|ho|ji|tohle|the|ten|tu)?(?: ?(" + String.join("|", ORDER) + "|last|posledni))?(?: ?" + THING + ")?(?: up| on| for me| in (?:the )?browser| on youtube| na youtube| v prohlizeci)?$");

    private static final Pattern YES = Pattern.compile("(?:(?:yes|yeah|yep|sure|ok|okay|please|do it|go ahead|of course|jo|ano|jasne|klidne|dobre|prosim|aira|airo) ?)+");
    private static final Pattern OFFER = Pattern.compile("(?iu)(?:open|play|watch|put (?:it|that) on|otevř|pust|spust|přehr)[^.!?]*\\?\\s*$"); // "Would you like me to open it?"

    /** "Open it", "Play that video", "Pusť to druhé": the link meant, or null. "It" is the one her last reply talked about. */
    static Link found(String userText, List<Link> links, String lastReply) {
        if (links.isEmpty()) return null;
        String n = POLITE.matcher(Utterances.normalize(userText)).replaceAll("");
        Matcher m = OPEN_FOUND.matcher(n);
        boolean yes = YES.matcher(Utterances.normalize(userText)).matches() && OFFER.matcher(lastReply).find();
        if (!yes && (!m.find() || n.matches(DO))) return null;
        String which = yes ? null : m.group(1);
        if (which != null) {
            if (which.matches("last|posledni")) return links.get(links.size() - 1);
            for (int i = 0; i < ORDER.size(); i++) if (which.matches(ORDER.get(i))) return i < links.size() ? links.get(i) : null;
        }
        Set<String> said = new java.util.HashSet<>(List.of(Utterances.normalize(lastReply).split(" ")));
        Link best = links.get(0);
        long most = 0;
        for (Link link : links) {
            long same = java.util.Arrays.stream(Utterances.normalize(link.title()).split(" ")).distinct().filter(w -> w.length() > 3 && said.contains(w)).count();
            if (same > most) { most = same; best = link; }
        }
        return best;
    }

    private static final Pattern THEN_OPEN = Pattern.compile("(?iu)[, ]+(?:and|a)(?: then| pak| potom)? (?:open|play|start|show|otevři|pusť|spusť|zapni|přehraj|ukaž)(?: me| mi)? (?:it|that|to|ho|ji|the first one|to první)(?: up| for me)?[ ,]*(?:please|prosím)?[.!?]*$");

    /** "Find … and open it" without the ending; null when it does not end so. */
    static String beforeOpening(String userText) {
        if (newVideoOf(userText) != null && POLITE.matcher(Utterances.normalize(userText)).replaceAll("").matches(DO + " .*")) return userText; // "Play the newest video from …"
        Matcher m = THEN_OPEN.matcher(userText.strip());
        return m.find() ? userText.strip().substring(0, m.start()) : null;
    }

    private static final List<Pattern> NEW_VIDEO = List.of(
            Pattern.compile("\\b(?:new|newest|latest|last|recent) (?:youtube )?videos? (?:from|by|of|on) (?:the )?(?:channel |youtuber |creator )?(?:called |named )?(.+)$"),
            Pattern.compile("\\bvideos? (?:from|by|of) (?:the )?(?:channel|youtuber|creator) (?:called |named )?(.+)$"),
            Pattern.compile("\\b(?:has|did|have) (.+?) (?:just |recently )?(?:release|upload|post|put out|drop|publish|make)\\w* (?:a |any |some |his |her |their )?(?:new |latest )?videos?\\b"),
            Pattern.compile("\\b(?:show me |find me |find |what s |what is |play |is there )?(?:the )?(\\w+(?: \\w+)?) s (?:new|newest|latest|last) videos?$"),
            Pattern.compile("\\b(?:nov\\w*|nejnovejsi\\w*|posledni\\w*) vide\\w* (?:od |z |na )(?:kanalu |youtubera |tvurce )?(.+)$"),
            Pattern.compile("\\b(?:vydal|nahral|pridal|natocil)[ao]? (.+?) (?:nejak\\w* |neco )?(?:nov\\w* )?vide\\w*"));

    /** "Did MrBeast release a new video?" -> the creator's name, else null. */
    static String newVideoOf(String userText) {
        String n = POLITE.matcher(Utterances.normalize(userText)).replaceAll("");
        for (Pattern p : NEW_VIDEO) {
            Matcher m = p.matcher(n);
            if (!m.find()) continue;
            String who = m.group(1).replaceAll("(?: on youtube| na youtube| na youtubu| yet| today| recently| lately| dneska?| ted)+$", "").strip();
            if (!who.matches("|he|she|they|him|her|them|you|i|we|it|nej|ni|nich|toho|tebe|me")) return who;
        }
        return null;
    }

    private static final java.util.Map<String, String> SITES = java.util.Map.ofEntries(
            site("youtube", "youtube.com"), site("google", "google.com"), site("gmail", "mail.google.com"), site("facebook", "facebook.com"), site("instagram", "instagram.com"),
            site("messenger", "messenger.com"), site("whatsapp", "web.whatsapp.com"), site("twitter", "x.com"), site("tiktok", "tiktok.com"), site("reddit", "reddit.com"),
            site("twitch", "twitch.tv"), site("netflix", "netflix.com"), site("github", "github.com"), site("chatgpt", "chatgpt.com"), site("gemini", "gemini.google.com"),
            site("wikipedia", "wikipedia.org"), site("wikipedie", "cs.wikipedia.org"), site("wikipedii", "cs.wikipedia.org"), site("amazon", "amazon.com"), site("google maps", "maps.google.com"),
            site("maps", "maps.google.com"), site("mapy", "mapy.com"), site("google drive", "drive.google.com"), site("google calendar", "calendar.google.com"), site("google translate", "translate.google.com"),
            site("prekladac", "translate.google.com"), site("seznam", "seznam.cz"), site("alza", "alza.cz"), site("alzu", "alza.cz"), site("novinky", "novinky.cz"), site("idnes", "idnes.cz"),
            site("csfd", "csfd.cz"), site("heureka", "heureka.cz"), site("heureku", "heureka.cz"), site("bazos", "bazos.cz"));
    private static java.util.Map.Entry<String, String> site(String name, String host) { return java.util.Map.entry(name, "https://" + host); }

    private static final String OPEN_VERB = "(?:open|go to|show me|take me to|bring up|pull up|launch|otevri|otevres|ukaz|jdi na|bez na|spust)(?: up| mi| me)?";
    private static final Pattern OPEN_PAGE = Pattern.compile("^" + OPEN_VERB + " (?:the |a |my )?(?:(?:website|web|webpage|page|site|web page|stranku|stranky|webovou stranku|webove stranky)(?: of| called)? )?(.+?)"
            + "(?: (?:website|web|webpage|page|site|web page|in (?:the |my )?(?:browser|chrome)|v (?:prohlizeci|chromu)))*$");
    private static final Pattern ADDRESS = Pattern.compile("(?i)(https?://\\S+|(?:[a-z0-9-]+\\.)+[a-z]{2,}(?:/\\S*)?)");
    private static final Pattern SAID_ADDRESS = Pattern.compile("^((?:[a-z0-9]+ ){1,3}?)(?:dot |tecka )?(com|cz|org|net|sk|eu|io|tv|gg)$"); // "seznam dot cz", "seznam cz"
    private static final Pattern SEARCH_ON = Pattern.compile("^(?:" + OPEN_VERB + " )?(youtube|google) (?:and |a )?(?:play|search(?: for)?|look up|find(?: me)?|pust|najdi|vyhledej)(?: mi)? (.+)$"
            + "|^(?:search|najdi|vyhledej)(?: mi)?(?: on| na)? (youtube|google)(?: for)? (.+)$|^(?:play|search(?: for)?|look up|find(?: me)?|pust|najdi|vyhledej)(?: mi)? (.+) (?:on|na) (youtube|google)$");

    /** A web page: "Open YouTube", "Otevři seznam.cz", "Find cat videos on YouTube"; null when the name is not a known site or an address. */
    static ToolCallRequest page(String userText) {
        String n = POLITE.matcher(Utterances.normalize(userText)).replaceAll("");
        Matcher s = SEARCH_ON.matcher(n);
        if (s.find()) {
            String where = s.group(1) != null ? s.group(1) : s.group(3) != null ? s.group(3) : s.group(6);
            String what = java.net.URLEncoder.encode(s.group(2) != null ? s.group(2) : s.group(4) != null ? s.group(4) : s.group(5), java.nio.charset.StandardCharsets.UTF_8);
            return call("open_url", "url", where.equals("youtube") ? "https://www.youtube.com/results?search_query=" + what : "https://www.google.com/search?q=" + what);
        }
        Matcher open = OPEN_PAGE.matcher(n);
        if (!open.find()) return null;
        String name = open.group(1);
        Matcher address = ADDRESS.matcher(userText);
        if (address.find()) {
            String a = address.group(1).replaceAll("[.,!?)]+$", "");
            if (!a.matches("(?i).*\\.(txt|pdf|docx?|xlsx?|exe|png|jpe?g|zip|mp[34])")) return call("open_url", "url", a.matches("(?i)https?://.*") ? a : "https://" + a);
        }
        if (SITES.containsKey(name)) return call("open_url", "url", SITES.get(name));
        Matcher said = SAID_ADDRESS.matcher(name);
        return said.find() ? call("open_url", "url", "https://" + said.group(1).replace(" dot ", ".").replace(" ", "") + "." + said.group(2)) : null;
    }

    private static final Pattern SPOTIFY_QUERY = Pattern.compile("(?iu)\\b(?:play|put on|pus[tť]|zahraj|přehraj|prehraj|spus[tť])\\s+(?:(?:me|mi|tam|prosím|please)\\s+)*(.+)$");
    private static final Pattern BY_ARTIST = Pattern.compile("(?i)\\bplay\\s+(?:me\\s+)?(.+\\s+by\\s+.+)$");
    private static final Pattern POLITE = Pattern.compile("^(?:(?:hey|ok|okay|please|aira|airo|now|and|can you|could you|just|prosim|hele|tak|a|muzes) )+|(?: (?:please|aira|airo|now|prosim|for me))+$");

    /** The player: "Play Bohemian Rhapsody on Spotify", "Next song", "Dej to hlasitěji"; null when it is about something else. */
    static ToolCallRequest media(String userText) {
        String n = POLITE.matcher(Utterances.normalize(userText)).replaceAll("");
        if (n.contains("video")) return null;
        String action = n.matches("(play |skip to )?(the )?next( song| track| one)?|skip( this| that| it)?( song| track| one)?|(dalsi|preskoc)( tu| to| tuhle)?( pisnick\\w*| skladb\\w*| pisen)?|(pust|dej|prepni na) dalsi( pisnick\\w*| skladb\\w*| pisen)?") ? "next"
                : n.matches("(play |go back to )?(the )?(previous|last)( song| track| one)|(pust |dej )?predchozi( pisnick\\w*| skladb\\w*| pisen)?") ? "previous"
                : n.matches("(pause|pozastav)( it| the| this| to| tu)?( music| song| spotify| hudb\\w*| pisnick\\w*)?") ? "pause"
                : n.matches("(resume|unpause|continue|keep) (playing|the music|the song|music)|(pokracuj v|zase pust) (hudbe|hudbu|prehravani)") ? "play"
                : n.matches("what( s| is)? (song|track|music)?( is| s)?( this| that| it)?( playing)?( right)?( now)?( on spotify)?|what song is (this|that|it)|co (to )?(ted |prave )?hraje( za pisnick\\w*)?") && n.matches(".*\\b(song|track|music|playing|hraje)\\b.*") ? "now"
                : n.matches("(turn|make) (it|the (music|volume|sound)|that|volume)( up| louder)|turn up( the)?( volume| music| sound)?|(volume up|louder)|(dej to |zesil |udelej to )?(hlasiteji|zesil\\w*)( hudbu| to)?") ? "volume_up"
                : n.matches("(turn|make) (it|the (music|volume|sound)|that|volume)( down| quieter)|turn down( the)?( volume| music| sound)?|(volume down|quieter)|(dej to |udelej to )?(potichu|tiseji|ztis|zeslab)( hudbu| to)?") ? "volume_down" : null;
        if (action != null) return call("media_control", "action", action);
        boolean spotify = n.contains("spotify") || n.contains("spotifaj");
        String text = userText.strip().replaceAll("[.!?]+$", "");
        Matcher by = BY_ARTIST.matcher(text);
        if (!spotify) return by.find() ? call("spotify_play", "query", tidy(by.group(1)).replaceFirst("(?i)\\s+by\\s+", " ")) : null;
        Matcher m = SPOTIFY_QUERY.matcher(text);
        // "Spusť Spotify" only opens it; "pusť Spotify" wants music.
        if (!m.find() || n.matches("spust( mi)? spotif\\w*")) return null;
        return call("spotify_play", "query", tidy(m.group(1)).replaceFirst("(?i)\\s+(by|od)\\s+", " "));
    }

    /** Only the words to search for; "" for "something", "it", "some music" (then Spotify goes on where it was). */
    private static String tidy(String q) {
        q = q.replaceAll("(?iu)\\s*\\b(?:on|in|from|through|na|ve|v|z|přes)?\\s*(?:the |my )?(?:spotify|spotifaj)\\w*(?: app)?", " ").replaceAll("(?iu)[, ]+(?:please|prosím|for me|now|aira|airo)\\s*$", "").strip();
        q = q.replaceFirst("(?iu)^(?:(?:some |any )?(?:music|songs?|something|tracks?) (?:by|from)|something od|něco od|some|the song|a song called|song|my playlist|the playlist|playlist|my|písničku|skladbu|píseň|můj playlist)\\s+(?=\\S)", "").replaceFirst("(?iu)\\s+playlist$", "");
        return q.matches("(?iu)(it|that|this|something|anything|some|a|any|the)?\\s*(music|songs?|tracks?|tunes?|playlist)?( there)?|to|něco|cokoliv?|(nějakou |nějaké )?(hudbu|muziku|písničk\\w*|skladb\\w*)") ? "" : q;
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
