package cz.aira.next.p5;

import java.text.Normalizer;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;

/** Recognising what kind of utterance the user made, before any model is asked. */
public final class Utterances {
    private Utterances() { }

    // Whole utterance (after removing the name, politeness and punctuation) must be one of these.
    private static final Set<String> STOP = Set.of(
            "stop", "stuj", "stop stop", "prestan", "prestan tancit", "prestan tancovat", "uz netancuj", "stop dancing", "prestan mluvit", "prestan uz", "prestan uz mluvit", "uz prestan",
            "ticho", "bud ticho", "bud zticha", "zticha", "zmlkni", "mlc", "dost", "uz dost", "to staci", "staci",
            "dobre staci", "uz staci", "pockej", "pockej chvili", "moment", "pauza", "nemluv", "dost uz", "konec",
            "quiet", "stop talking", "shut up", "enough", "be quiet", "stop it", "that s enough", "hold on", "wait", "never mind");
    private static final Set<String> FILLER = Set.of("aira", "airo", "airu", "prosim", "uz", "hele", "no", "tak", "jo", "please", "ok", "okay", "hey");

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
            "ze", "u", "po", "za", "od", "jako", "prostě", "vlastně", "bych", "and", "the", "of", "but", "because", "or", "with", "if", "my", "an", "for");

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
            // Body movements are not here: commanded ones are started by the core itself (commandedActions).
            "\\b(udelej|ukaz|predved|hledej|najdi|vyhledej|"
            + "dohledej|zjisti|podivej se|aktualn|novink|zprav|pocasi|teplot|prs|snez|predpoved|kurz|cena|ceny|stoji|vysledk|"
            + "soubor|slozk|vytvor|"
            + "zapis|uloz|precti|stranku|stranka|webu|internet|http|www|"
            // open requests where she should decide and act on her own (and not invent what she "found")
            + "zajimav|prekvap|noveho|deje ve svete|rekni mi neco|neco mi rekni|povidej|co budeme|co navrhujes|co bys navrhla|vymysli|napad|nudim|bav me)");

    /**
     * True when a message probably asks for a tool or a body action. Such turns let the model think first:
     * measured with qwen3.5:9b and the real prompt, it then called the right tool in 11 of 12 requests
     * (6 of 12 without thinking), at the cost of 1-4 s before the first word.
     */
    public static boolean needsTools(String text) {
        return ACTION_REQUEST.matcher(normalize(text)).find();
    }

    // Imperatives (no accents) that command a body movement: "zatanči", "sedni si", "vstaň", "protáhni se"…
    private static final Map<String, java.util.regex.Pattern> COMMANDS = Map.of(
            // "Zatanči.", "Začni tančit.", "Pojď si zatancovat.", "Zatancuj mi.", "Rozjeď nějaký tanec.", "Můžeš mi zatancovat?",
            // "Zkus toho haďáka." (live 2026-11-19: three of these were not recognised and nothing danced)
            "dance", java.util.regex.Pattern.compile("\\b(zatanc\\w*|tancuj\\w*|zacni (s )?tan\\w*|pojd(me)? si (za)?tanc\\w*|rozje[dt]\\w* (\\w+ )?tan\\w*"
                    + "|predved\\w* (\\w+ )?tan\\w*|(muzes|mohla bys|zkus|chci videt|ukaz)( mi| si| se| nejak\\w*| ten| toho| ty)* (za)?tan\\w*"
                    + "|(zkus|udelej|predved|ukaz|dej|zahraj)\\w*( mi| si| ten| toho| ty| nejak\\w*)* (hadi\\w*|hadak\\w*|rumb\\w*|uprock\\w*|breakdanc\\w*|samb\\w*|(anime|blazniv\\w*|soul\\w*) tan\\w*))\\b"
                    + "|^((hey |ok |okay |please |aira |now |come on )*|.*\\b(can|could|will|would) you (please )?|.*\\bi want you to )(dance|do (a|the|some) (\\w+ )?danc\\w*|show me (a|some|your) (\\w+ )?danc\\w*)\\b"),
            "sit_down", java.util.regex.Pattern.compile("\\b(sedni|sednete|sednte|posad se|posadte se|sedej|sit down|take a seat)\\b(?!.* (na zem|floor|ground|knees)\\b)"),
            "stand_up", java.util.regex.Pattern.compile("\\b(vstan|vstante|postav se|stoupni si|stan|stand up|get up)\\b"),
            "stretch", java.util.regex.Pattern.compile("\\b(protahni|protahnete|stretch yourself|do a stretch)\\b|^(please |now )?stretch\\b"),
            "bow", java.util.regex.Pattern.compile("\\b((uklon|poklon)( se)?|take a bow|bow (to|for) me)\\b"),
            "celebrate", java.util.regex.Pattern.compile("\\b(zajasej|oslavuj|celebrate with me|let s celebrate)\\b"),
            // Not "lie" alone ("don't lie to me") and not "lay" about things.
            "lie_down", java.util.regex.Pattern.compile("\\b(lehni( si)?|lehnete|poloz se|schoul se|(lie|lay|laying|lying) (down|on your side)|curl up)\\b(?!.*\\b(tummy|stomach|belly|brich\\w*|brisk\\w*)\\b)"),
            "lie_on_tummy", java.util.regex.Pattern.compile("\\b(lehni|poloz|lie|lay|laying|lying)\\b.*\\b(tummy|stomach|belly|brich\\w*|brisk\\w*)\\b"),
            "hug_knees", java.util.regex.Pattern.compile("\\b(obejmi( si)? kolena|hug your knees|sit (down )?on the (floor|ground)|sedni si na zem)\\b"),
            "kneel", java.util.regex.Pattern.compile("\\b(klekni( si)?|kneel( down)?|(get|go|sit) (down )?on your knees)\\b"));

    // A clear request for a tool: search / current facts, a file, a web page (no accents).
    private static final java.util.regex.Pattern TOOL_REQUEST = java.util.regex.Pattern.compile(
            "\\b(najdi|vyhledej|hledej|dohledej|zjisti|aktualn\\w*|zprav[ay]|novink\\w*|pocasi|prset|predpoved\\w*|kurz|kolik\\w*( \\w+){0,3} stoj\\w*"
            + "|cen[ay] |http|www|stranku|webu|search|look up|google|find( me| out)|weather|forecast|news|exchange rate|how much (does|do|is|are)|price of)\\b|\\b(vytvor|zapis|uloz|precti|otevri|najdi)\\w*\\b.*\\b(soubor\\w*|slozk\\w*)");

    private static final java.util.regex.Pattern MUSIC_REQUEST = java.util.regex.Pattern.compile(
            "\\b(hudb\\w*|pisn\\w*|pisnick\\w*|skladb\\w*|playlist\\w*|radi[oa]\\w*|muzik\\w*)\\b|\\bpust\\w*( mi)? (neco|nejak\\w*)|\\bmusic\\b|\\bplay( me)? (something|some|a song|songs|the radio|radio|lofi|jazz|rock|pop)\\b");

    // "Vypni hudbu.", "Zastav to.", "Ztlum tu muziku." — never a request to play (live test: "Vypni hudbu" started it again).
    private static final java.util.regex.Pattern MUSIC_STOP = java.util.regex.Pattern.compile(
            "\\b(vypni|vypnout|zastav|zastavit|ztlum|stopni|utlum)\\w*( mi| prosim| uz)*( tu| tu tu| tuhle)? (hudb\\w*|muzik\\w*|radi\\w*|pisn\\w*|pisnick\\w*|to)\\b"
                    + "|\\b(stop|turn off|switch off|pause|mute)( playing)?( the| that| this)? (music|song|radio)\\b|\\bturn (the|that) (music|radio) off\\b");

    public static boolean asksForMusicStop(String text) {
        return MUSIC_STOP.matcher(normalize(text)).find();
    }

    /** "Najdi mi nějakou hudbu", "Pusť mi něco na pozadí", "Zahraj písničku". */
    public static boolean asksForMusic(String text) {
        return !asksForMusicStop(text) && MUSIC_REQUEST.matcher(normalize(text)).find();
    }

    /** A style for music_play from the words, else something calm for the background. */
    public static String musicStyle(String text) {
        String n = normalize(text);
        if (n.matches(".*\\b(lofi|lo fi)\\b.*")) return "lofi";
        if (n.matches(".*\\bjazz\\w*.*")) return "jazz";
        if (n.matches(".*\\b(klasick|vazn)\\w*.*")) return "classical";
        if (n.matches(".*\\brock\\w*.*")) return "rock";
        if (n.matches(".*\\bpop\\w*.*")) return "pop";
        if (n.matches(".*\\b(tanec|tanecn|party)\\w*.*")) return "dance";
        if (n.matches(".*\\b(cesk|cz)\\w*.*")) return "czech";
        return "chillout";
    }

    /** A plain request to search (not a file operation): "najdi mi…", "jaké bude počasí", "kolik to stojí". */
    public static boolean asksForSearch(String text) {
        String n = normalize(text);
        return TOOL_REQUEST.matcher(n).find() && !asksForMusic(text) && !n.matches(".*\\b(soubor|slozk)\\w*.*") && !n.matches(".*\\b(http|www)\\b.*");
    }

    /** True when the message plainly asks for a tool, so an answer without any tool call is not accepted at once. */
    // Something to be done on the computer: open, write down, remember, switch a scene, draft.
    private static final java.util.regex.Pattern DESKTOP_REQUEST = java.util.regex.Pattern.compile(
            "\\b(otevri|otevres|klikni|zmackni|napis (do|v|ve)\\b|(click|press|tap)( on)? \\w+|type .* in(to)?\\b|na co (se da|muzu) klik\\w*|spust|spustis|zapis|zapises|pridej|odskrtni|zapamatuj|prepni|prepnes|napis mi (navrh|e ?mail|zpravu)"
                    + "|co mam\\b.*\\bukol\\w*|ukaz mi ukoly|jake mam ukoly"
                    + "|open|launch|start (the |up )?(steam|spotify|discord|chrome|obs|minecraft|youtube|calculator|counter|cs|notepad)\\w*|write (that |this |it )?down|add .*\\b(task|list|to ?do)\\w*"
                    + "|remind me|remember (that|my|i)|(what|which|show|read|tell).*\\b(tasks?|to ?do list|to ?dos)|(mark|cross|check|tick) .*\\b(done|off|finished)|switch .*\\bscene|write me an? (e ?mail|message|draft)|draft an?)\\b");

    // Any wording of "do something for me" (English talk with the local model): only decides that the model is asked for a tool first.
    private static final java.util.regex.Pattern TO_DO = java.util.regex.Pattern.compile("\\b(can|could|would|will) you\\b|\\bplease\\b|\\b(i|we) (need|want|have|ve got)\\b|\\bi d like\\b|\\b(shopping|packing|grocery|to ?do) list\\b|\\ba list\\b"
            // The last work did not turn out: "It's still open", "There's still just brackets", "Nothing changed".
            + "|\\bstill (open\\w*|there|on|the same|just|don ?t|not|missing)\\b|\\b(didn|doesn|don|can|haven) t (see|work|change|do it|close|save|write)\\b|\\bnothing (changed|happened)\\b"
            + "|\\bdon ?t let me forget\\b|\\bin mind\\b"
            + "|^((hey|hi|ok|okay|so|and|well|now|then|aira|just|also|oh|yes|yeah|no|alright) )*(let s|make|create|start|write|note|add|put|set|turn|pull|open|launch|run|play|skip|pause|resume|stop|remove|delete|erase|clear|cross|close|find|check|look|show|read|remind|remember|save|schedule|switch|change|go to|bring|mute|type|click)\\b");

    public static boolean asksToDo(String text) {
        return TO_DO.matcher(normalize(text).replaceAll("[^\\p{L}\\p{N}]+", " ").strip()).find();
    }

    private static final java.util.regex.Pattern MY_NAME = java.util.regex.Pattern.compile("(?iu)\\b(?:my name is|my name's|jmenuju se|jmenuji se)\\s+((?-i:\\p{Lu})[\\p{L}'-]+(?:\\s+(?-i:\\p{Lu})[\\p{L}'-]+)?)");

    /** "My name is Tom Black." -> Tom Black, otherwise "". */
    static String tellsName(String text) {
        java.util.regex.Matcher m = MY_NAME.matcher(text);
        return m.find() ? m.group(1) : "";
    }

    /** "Write there my name" (not "what is my name", "say my name"). */
    static boolean wantsOwnName(String text) { return normalize(text).matches(".*\\b(write|put|add|type|sign|insert|fill|napis|dopln|pridej|dopis)\\b.*\\b(my name|moje jmeno|me jmeno)\\b.*"); }

    static boolean namesTextOrList(String text) { return normalize(text).matches(".*\\b(list|seznam\\w*|e ?mail\\w*|text\\w*|letter|message|note|draft|dopis\\w*|zprav\\w*)\\b.*"); }

    static boolean isNotepad(String app) { return normalize(app).matches(".*(notepad|poznamkov|concept|koncept).*"); }

    static boolean asksToSave(String text) { return !normalize(text).matches(".*\\b(don ?t|do not|without|neukladej|bez)\\b.*") && normalize(text).matches(".*\\b(sav(e|ed|ing)|desktop|keep|store|uloz\\w*|ploch\\w*)\\b.*"); }

    static boolean asksForAnother(String text) { return normalize(text).matches(".*\\b(new|another|different|second|other|next|separate|nov\\w*|jin\\w*|dalsi|druh\\w*)\\b.*"); }

    /** While she dances: "Can you stop?", "Just stop it. Stop it all." */
    static boolean stopsDance(String text) { return normalize(text).matches(".*\\b(stop|enough|prestan|zastav|dost|skonci)\\b.*") && !normalize(text).matches(".*\\b(don ?t|never|can ?t|ne)\\b.*"); }

    private static final java.util.regex.Pattern IF_DONE = java.util.regex.Pattern.compile("^((so|and|well|ok|okay|hey|aira|wait|but|tak|a|no|hele) )*((did|have) you (really |actually )?(do|done|make|made|save|saved|create|created|finish|finished|send|sent|click|clicked|close|closed|open|opened|write|written)"
            + "|is (it|that|the file|the list) (really |already )?(done|saved|ready|finished|there|closed)|where is (it|that|the file|the list)|i (don t|can t|do not|cannot) (see|find) (it|that|the file|the list)"
            + "|(uz )?(jsi|mas) (to|ho) |je to (uz )?(hotov|uloz)|kde (to|ten soubor) je|(ne)?vidim (to|ho))");

    /** "Did you save it?", "I don't see it": a question about a task given before. */
    public static boolean asksIfDone(String text) {
        return IF_DONE.matcher(normalize(text).replaceAll("[^\\p{L}\\p{N}]+", " ").strip()).find();
    }

    public static boolean asksForDesktop(String text) { return DESKTOP_REQUEST.matcher(normalize(text)).find(); }

    public static boolean asksForTool(String text) {
        return TOOL_REQUEST.matcher(normalize(text)).find() || asksForMusic(text);
    }

    /** Which dance the words ask for (dance_snake, dance_samba…), else dance (her choice). */
    public static String danceVariant(String text) {
        String n = normalize(text);
        if (n.matches(".*\\b(hadi|hadak|had|snake)\\w*.*")) return "dance_snake";
        if (n.matches(".*\\brumb\\w*.*")) return "dance_rumba";
        if (n.matches(".*\\b(uprock|breakdanc|hip ?hop)\\w*.*")) return "dance_uprock";
        if (n.matches(".*\\bsamb\\w*.*")) return "dance_samba";
        if (n.matches(".*\\banime (za)?(tan|danc)\\w*.*")) return "dance_anime";
        if (n.matches(".*\\b(blazniv|silly)\\w* (za)?(tan|danc)\\w*.*")) return "dance_silly";
        if (n.matches(".*\\bsoul\\w* (za)?(tan|danc)\\w*.*")) return "dance_soul";
        return "dance";
    }

    // English requests to dance, wherever they are in the sentence (live 2026-12-26: "you can go for the anime dance",
    // "let's skip to another dance" and "where is a dance?" started nothing while she said she was dancing).
    private static final String DANCE_WORD = "(danc(e|es|ing)|rumba|samba|uprock|breakdance)";
    private static final java.util.regex.Pattern DANCE_EN = java.util.regex.Pattern.compile(
            "\\b(do|go for|go with|go ahead with|start|begin|try|switch|change|skip to|move on to|show|give|perform|see|let s|how about|another|next|where (is|s))( \\w+){0,4} " + DANCE_WORD + "\\b"
                    + "|\\b" + DANCE_WORD + "( \\w+){0,2} (again|please|now)\\b|^((yes|yeah|no|ok|okay|please|now) )*(the |another )?((anime|snake|silly|soul|hip hop) dance|rumba|samba|uprock)$");
    private static final java.util.regex.Pattern NOT_DANCE_EN = java.util.regex.Pattern.compile(
            "\\b(stop|quit|enough|no more|without)\\b|\\b(don t|do not|never) (\\w+ ){0,2}danc|\\bskip (the|this|that)\\b|\\bdanc\\w* (music|song|songs|video|videos|class|party|game)\\b"
                    + "|^(so |and |well )*(what|which|why|who|when|how (many|do|did|long)|do you|did you|are you|were you) ");
    // An answer to what she said about dancing: "Yeah." to her offer, "You can start.", "I don't see anything."
    private static final java.util.regex.Pattern AGREED = java.util.regex.Pattern.compile("((yes|yeah|yep|sure|ok|okay|please|aira|jo|ano|jasne|klidne|dobre|prosim) ?)+");
    private static final java.util.regex.Pattern GO_ON = java.util.regex.Pattern.compile(
            "((yes|yeah|yep|sure|ok|okay|please|now|aira|so|well|then|just|jo|ano|jasne|tak|no) )*(you can (start|begin|go)|start|begin|go|go for it|go ahead|do it|let s go|let s see( it)?|show me|i m (ready|waiting)|zacni|muzes( zacit)?|do toho|ukaz)( now| then| please| aira| already| it)*"
                    + "|.*\\b(i (don t|do not|didn t|can t) see (it|you|any|anything|that)|have you( already)? started|nic nevidim|nevidim (nic|to))\\b.*");

    private static final java.util.regex.Pattern DANCE_TALK = java.util.regex.Pattern.compile("\\b(" + DANCE_WORD + "|tan(ec|ce|cit)|zatanc\\w*)\\b");

    /** True when a short answer means "yes, dance" because she has just talked about dancing. */
    static boolean agreesToDance(String userText, String lastReply) {
        if (!DANCE_TALK.matcher(normalize(lastReply)).find()) return false;
        String n = normalize(userText);
        return GO_ON.matcher(n).matches() || lastReply.matches("(?is).*(\\?\\s*$|\\b(i (could|can|might)|if you (want|like)|shall i|můžu|jestli chceš)\\b.*)") && AGREED.matcher(n).matches();
    }

    /** Whisper hears "dance" from this user as "lens" or "Rens" (live 2026-12-26, five times); only while they talk about dancing. */
    static String dancingWords(String userText, String lastReply) {
        return DANCE_TALK.matcher(normalize(lastReply)).find() ? userText.replaceAll("(?i)\\b(lens|rens|lance)\\b", "dance") : userText;
    }

    /** The dance named last in a text ("…skip the snake dance… how about the anime dance?" -> dance_anime), else dance. */
    static String lastDanceNamed(String text) {
        String[] clauses = text.split("[.!?,;:…–—]+");
        for (int i = clauses.length - 1; i >= 0; i--) if (!danceVariant(clauses[i]).equals("dance")) return danceVariant(clauses[i]);
        return "dance";
    }

    /** "Do it again" or "where is it?": the dance she talked about, not another one. */
    static boolean sameDance(String userText) { return normalize(userText).matches(".*\\b(again|where|see|znovu|jeste jednou|nevidim)\\b.*") && !normalize(userText).matches(".*\\b(another|other|different|jiny)\\b.*"); }

    /** Body movements the message commands, in the order they appear ("Vstaň a protáhni se." -> stand_up, stretch). */
    public static List<String> commandedActions(String text) {
        String n = normalize(text);
        java.util.TreeMap<Integer, String> found = new java.util.TreeMap<>();
        for (Map.Entry<String, java.util.regex.Pattern> e : COMMANDS.entrySet()) {
            java.util.regex.Matcher m = e.getValue().matcher(n);
            if (m.find()) found.put(m.start(), e.getKey());
        }
        java.util.regex.Matcher dance = DANCE_EN.matcher(n);
        if (!found.containsValue("dance") && dance.find() && !NOT_DANCE_EN.matcher(n).find()) found.put(dance.start(), "dance");
        return List.copyOf(found.values());
    }

    // Body action id -> word stems (no accents) a request for it contains.
    private static final Map<String, String> ACTION_WORDS = Map.of(
            "dance", "tanc|tanec|zatanc|danc",
            "sit_down", "sedn|posad|sit", "stand_up", "vstan|vstat|postav|stand|get up", "stretch", "protahn|protah|stretch",
            "bow", "uklon|poklon|bow", "greet_bow", "uklon|poklon|bow", "celebrate", "zajasej|oslav|jasej|celebrat");

    /** True when the user's message itself asks for this body action (not just the model offering it). */
    public static boolean asksForAction(String userText, String actionId) {
        if (actionId.startsWith("dance_")) return danceVariant(userText).equals(actionId);
        String stems = ACTION_WORDS.get(actionId);
        if (actionId.equals("relax")) stems = "odpocin|uvoln|relax";
        if (actionId.startsWith("lie_")) stems = "leh|poloz|schoul|lie|lay|lying|curl";
        if (actionId.equals("hug_knees")) stems = "kolen|knees|floor|ground|zem";
        if (actionId.equals("kneel")) stems = "klek|kneel|knees";
        return stems != null && java.util.regex.Pattern.compile("\\b(" + stems + ")").matcher(normalize(userText)).find();
    }

    static String normalize(String text) {
        String n = Normalizer.normalize(text.toLowerCase(Locale.ROOT), Normalizer.Form.NFD).replaceAll("\\p{M}", "");
        return n.replaceAll("[^a-z0-9 ]", " ").trim().replaceAll("\\s+", " ");
    }

    private static final java.util.regex.Pattern RIVAL = java.util.regex.Pattern.compile("(?iu)\\b(?:another|other|new|second|different)\\s+(?:ai\\s+|anime\\s+)?(?:girl|girlfriend|woman|waifu|ai)\\b|\\bai girlfriend\\b"
            + "|\\bdate with (?:her|another|someone|some|a)\\b|\\bcheat(?:ing|ed)? on you\\b|\\b(?:smarter|prettier|cuter|hotter|nicer|better|funnier) than you\\b"
            + "|\\bjin(?:á|ou|é|ý|ého|ým)\\s+(?:ai|umělou|uměl[áé]|holk\\p{L}*|přítelkyn\\p{L}*|žen\\p{L}*|dívk\\p{L}*)|\\bai přítelkyn\\p{L}*|\\brande s (?!tebou)|\\bpodvád\\p{L}* tě"
            + "|\\b(?:chytřejší|hezčí|krásnější|milejší|lepší|vtipnější) než ty\\b");
    private static final java.util.regex.Pattern MAKES_UP = java.util.regex.Pattern.compile("(?iu)\\b(?:sorry|apologi[sz]e|only one|just (?:joking|kidding)|(?:was|am|'m) (?:joking|kidding)|love you|forgive me|only you"
            + "|promiň|omlouvám|odpusť|jediná|dělám si srandu|dělal jsem si|to byl vtip|žertoval|miluju tě|mám rád tebe|jenom tebe)\\b");

    /** The user talks about another girl or AI as a partner, or says that someone is better than her. */
    static boolean mentionsRival(String text) { return RIVAL.matcher(text).find(); }

    /** An apology or a declaration that ends her being cross. */
    static boolean makesUp(String text) { return MAKES_UP.matcher(text).find(); }
}
