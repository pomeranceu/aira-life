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
            "sit_down", java.util.regex.Pattern.compile("\\b(sedni|sednete|sednte|posad se|posadte se|sedej|sit down|take a seat)\\b(?!.* (na (\\w+ ){0,2}okn\\w*|on (\\w+ ){0,3}windows?|na zem|floor|ground|knees|cross ?legged|legs crossed|po turecku|turecky|do ture\\w+|(do |na )?turka)\\b)"),
            "stand_up", java.util.regex.Pattern.compile("\\b(vstan|vstante|postav se|stoupni si|stan|stand up|get up)\\b(?! (?:na spick|on (?:your )?(?:tip)?toe))"),
            "stretch", java.util.regex.Pattern.compile("\\b(protahni|protahnete|stretch yourself|do a stretch)\\b|^(please |now )?stretch\\b"),
            "bow", java.util.regex.Pattern.compile("\\b((uklon|poklon)( se)?|take a bow|bow (to|for) me)\\b"),
            "celebrate", java.util.regex.Pattern.compile("\\b(zajasej|oslavuj|celebrate with me|let s celebrate)\\b"),
            // Not "lie" alone ("don't lie to me") and not "lay" about things.
            "lie_down", java.util.regex.Pattern.compile("\\b(lehni( si)?|lehnete|poloz se|schoul se|(lie|lay|laying|lying) (down|on your side)|curl up)\\b(?!.*\\b(tummy|stomach|belly|brich\\w*|brisk\\w*)\\b)"),
            "lie_on_tummy", java.util.regex.Pattern.compile("\\b(lehni|poloz|lie|lay|laying|lying)\\b.*\\b(tummy|stomach|belly|brich\\w*|brisk\\w*)\\b"),
            "hug_knees", java.util.regex.Pattern.compile("\\b(obejmi( si)? kolena|hug your knees|sit (down )?on the (floor|ground)|sedni si na zem)\\b"),
            "kneel", java.util.regex.Pattern.compile("\\b(klekni( si)?|kneel( down)?|(get|go|sit) (down )?on your knees)\\b"));

    private static final String ASK = "(?:^(?:(?:hey|ok|okay|please|aira|now|come on|so|and|yeah|yes|no|just|well|then|i said|tak|jo|ne|no|hele|prosim|ted) )*"
            + "|\\b(?:can|could|will|would) you (?:(?:please|just|maybe|also) )*|\\bi want you to (?:just )?|\\b(?:then|and|now) )";
    /** Movements without a phrase here were only talked about: "do a jump", "walk to the right side", "make another step" (2026-12-28). */
    private static final Map<String, java.util.regex.Pattern> MOVES = Map.ofEntries(
            move("giant", "\\b(?:vykoukni|vylez|objev se|ukaz se|bud|udelej se|zvetsi se|prijd)(?: \\w+){0,4} (?:obri|obrovsk\\w*|gigantick\\w*|jako obr\\w*)\\b"
                    + "|" + ASK + "(?:(?:be|become|turn|go|pop up|come up|show yourself)(?: \\w+){0,3}|get(?: really| super| so)?) (?:giant|huge|gigantic|enormous)\\b"),
            move("sit_window", "\\b(?:sedni|sednout|sednes|posad|vylez(?:t|es)?|vysplhej|vyskoc(?:it|is)?|skoc(?:it|is)?)(?: \\w+){0,3} na (?:\\w+ ){0,2}okn\\w*\\b|" + ASK + "(?:sit|jump|hop|climb|get)(?: \\w+){0,3} (?:on|onto)(?: \\w+){0,3} windows?\\b"),
            move("hop", ASK + "(?:jump|hop|leap)\\b(?! (?:to|into|in|on|over|back|ahead|forward|between)\\b)(?!.*\\b(?:screen|monitor|display)\\b)"
                    + "|" + ASK + "(?:do|take|make|try|show me|give me)(?: (?!not)\\w+){0,3} (?:jump|hop|hoop|leap)s?\\b|\\b(?:skoc|poskoc|vyskoc|zaskakej|skakej)(?: si| mi)?\\b(?!.*\\b(?:obrazov|monitor|displej|okn))"),
            move("other_screen", ASK + "(?:jump|hop|leap|go|move|walk|come|get)(?: (?:me|yourself|over|onto|to|on|the|my|a|across))* (?:other|second|next|another) (?:screen|monitor|display)\\b"
                    + "|\\b(?:skoc|preskoc|prejdi|bez|jdi|pojd|presun se|prejit|preskocit)(?: \\w+){0,2} (?:druh|vedlejs|jin)\\w* (?:obrazov|monitor|displej)\\w*"),
            move("walk_right", ASK + "(?:walk|go|move|run|come)(?: (?:over|across|yourself|all the way|a bit|a little|just))* (?:to|on) (?:the |my |your )?right\\b(?! (?:screen|monitor))|\\b(?:bez|jdi|prejdi|dojdi|popojdi|presun se|pojd)(?: \\w+){0,2} (?:do ?prava|napravo|vpravo|na pravou stranu)\\b"),
            move("walk_left", ASK + "(?:walk|go|move|run|come)(?: (?:over|across|yourself|all the way|a bit|a little|just))* (?:to|on) (?:the |my |your )?left\\b(?! (?:screen|monitor))|\\b(?:bez|jdi|prejdi|dojdi|popojdi|presun se|pojd)(?: \\w+){0,2} (?:do ?leva|nalevo|vlevo|na levou stranu)\\b"),
            move("walk_model", ASK + "(?:walk like a (?:super ?)?model\\b|(?:do|show)(?: me)? (?:a |your )?(?:catwalk|model walk)\\b)|\\b(?:(?:projdi se|chod|jdi|predved se|bez) jako (?:modelka|na mole)\\b|predved (?:mi )?modelku\\b)"),
            move("walk_happy", ASK + "(?:walk (?:happily|cheerfully)\\b|do a happy walk\\b)|\\b(?:(?:projdi se|chod|jdi|bez) (?:vesele|radostne|stastne)\\b)"),
            move("walk_shy", ASK + "(?:walk (?:shyly|timidly)\\b|do a shy walk\\b)|\\b(?:(?:projdi se|chod|jdi|bez) (?:stydlive|nesmele|ostychave)\\b)"),
            move("walk_run_cute", ASK + "(?:run (?:cutely|like an anime girl|in a cute way)\\b|do a cute run\\b)|\\b(?:(?:bez|utikej|probehni se|zabehni si|behej) (?:roztomile|jako (?:anime )?(?:holka|holcicka))\\b)"),
            move("walk_run", ASK + "(?:(?:run|jog)(?: (?:across|around|along|away|for me|over there|fast|a bit|the screen))*$|(?:go for|have) a (?:run|jog)\\b)|\\b(?:(?:utikej|rozbehni se|probehni se|zabehni si|behej)\\b(?! (?:roztomile|jako|pro\\b))|(?:prebehni) (?:obrazovku|na druhou stranu|pres)\\b)"),
            move("walk_skip", ASK + "(?:skip (?:across|around|along|happily)\\b|(?:do|show me) some skipping\\b)|\\b(?:(?:hopsej|zahopsej si|poskakuj|prehopsej)\\b)"),
            move("walk_across", ASK + "(?:walk|take a walk|go for a walk)\\b(?! (?:me|us|you|through)\\b)(?!.*\\b(?:other|second|next|another) (?:screen|monitor|display)\\b)|\\b(?:projdi se|prochazej se|bez se projit|prejdi (?:pres|po|jinam|na druhou stranu)|chod po)\\b"),
            move("step_left", ASK + "(?:make|take|do)(?: \\w+){0,2} steps?\\b.*\\bleft\\b|\\b(?:udelej|popojdi)(?: \\w+){0,2} krok\\w*\\b.*\\b(?:do ?leva|vlevo)\\b"),
            move("step_right", ASK + "(?:make|take|do)(?: (?!next)\\w+){0,2} steps?\\b(?!.*\\bleft\\b)|\\b(?:udelej|popojdi)(?: \\w+){0,2} krok\\w*\\b(?!.*\\b(?:do ?leva|vlevo)\\b)"),
            move("twirl", ASK + "(?:spin|twirl)(?: (?:around|round|for me|please))?\\b|" + ASK + "(?:do|make|show me|give me)(?: \\w+){0,2} (?:spin|twirl|pirouette)\\b|\\b(?:zatoc se|otoc se dokola|udelej (?:otocku|piruetu))\\b"),
            move("turn_around", ASK + "turn (?:around|round)\\b|\\botoc se(?: zady)?(?! dokola)\\b"),
            move("curtsy", ASK + "(?:do a |make a )?curts\\w+\\b|\\b(?:udelej )?(?:mi )?pukrle\\b"),
            move("touch_toes", ASK + "touch your toes\\b|\\bdotkni se (?:svych )?(?:spicek|prstu na noh)\\w*"),
            move("sit_crossed", ASK + "sit (?:down )?(?:on the floor )?(?:cross ?legged|with your legs crossed)\\b|\\b(?:sedni si|posad se)(?: \\w+){0,3} (?:do tureckeho sedu|(?:do |na )?turka|po turecku|turecky|do turecaku)\\b"),
            move("sit_one_knee", ASK + "hug (?:one|your) knee\\b|\\bobejmi (?:si )?(?:jedno )?koleno\\b"),
            move("sit_elbows", ASK + "(?:put|rest) your (?:elbows on your knees|(?:head|chin|face) in your hands)\\b|\\b(?:opri|poloz|dej)(?: si)? (?:lokty (?:o|na) kolena|(?:hlavu|bradu) do (?:dlani|rukou))\\b"),
            move("sit_back", ASK + "(?:sit back|lean back)\\b(?!.*\\bwall\\b)|\\b(?:sedni si a )?opri se (?:dozadu|o ruce)\\b"),
            move("lean_wall", ASK + "lean (?:back )?(?:on|against) (?:the|a) wall\\b|\\bopri se (?:zady )?o (?:zed|stenu)\\b"),
            move("stomp", ASK + "stomp\\b|\\b(?:dupni|zadupej|dupej)(?: si)?\\b"),
            move("impatient", ASK + "(?:be|act|look) impatient\\b|\\b(?:bud|tvar se) netrpeliv\\w*"),
            move("tap_fingers", ASK + "(?:tap|drum) your fingers\\b|\\b(?:tukej|bubnuj|poklepej|zatukej)(?: si)? prst\\w*"),
            move("fidget_feet", ASK + "(?:fidget|wiggle your (?:feet|toes|legs))\\b|\\b(?:zavrt|vrt|hybej|houpej)\\w*(?: si)? noh\\w*"),
            move("look_sides", ASK + "look (?:left and right|right and left|both ways|to (?:the|both) sides?)\\b|\\b(?:podivej|koukni)(?: se)? (?:do stran|doleva a doprava|doprava a doleva|na obe strany)\\b"),
            move("disapprove", ASK + "(?:wag|shake) your finger\\b|\\b(?:zahroz|pohroz|zakyvej)(?: mi)? prstem\\b"),
            move("beckon", ASK + "beckon\\b|\\b(?:prilakej|privolej) me(?: k sobe)?\\b|\\bkyvni na me(?: prstem)?\\b"),
            move("wake_up", ASK + "(?:wake up|rub your eyes)\\b|\\b(?:probud se|vzbud se|promni si oci)\\b"),
            move("dizzy", ASK + "(?:be|get|act|look|play) dizzy\\b|\\b(?:zamotej se|predstirej zavrat)\\b"),
            move("push_button", ASK + "(?:push|press) (?:a|an|the|an imaginary|a pretend) (?:imaginary |pretend )?button in front of you\\b|\\bzmackni (?:neviditelne |pomyslne )?tlacitko pred sebou\\b"),
            move("scratch_head", ASK + "scratch your head\\b|\\bposkrab(?:ej)? se na hlave\\b"),
            move("facepalm", ASK + "(?:do a |make a )?face ?palm\\b|\\bplacni se do cela\\b"),
            move("fist_pump", ASK + "(?:do a |make a )?fist ?pump\\b|\\b(?:zatni|zvedni) pest\\b"),
            move("write_notes", ASK + "(?:take|get|pull|bring) out (?:a|the|your) (?:notepad|notebook|pen)\\b|" + ASK + "take (?:some )?notes\\b|\\b(?:vytahni|vezmi)(?: si)? (?:blocek|blok|sesit|tuzku|zapisnik)\\b"),
            move("type_laptop", ASK + "(?:type|work) on (?:a|the|your) (?:laptop|computer|keyboard)\\b|\\b(?:pis|tukej|pracuj)(?: \\w+)? na (?:notebooku|pocitaci|klavesnici)\\b"),
            move("read_book", ASK + "read (?:a|the|your) book\\b|\\b(?:cti si|precti si|vezmi si)(?: \\w+)? (?:knizku|knihu)\\b"),
            move("laugh_belly", ASK + "(?:(?:laugh|crack up)(?: out loud| hard| for me)?$)|\\b(?:(?:zasmej|rozesmej) se|smej se$)"),
            move("cat_paws", ASK + "(?:(?:be|act like|do|pretend to be|play)(?: a| the| like a)* (?:cat|kitty|cat paws|neko)\\b)|\\b(?:(?:udelej|zahraj|hraj|bud)(?: mi| si| na)* (?:kocic\\w*|kocku|kocka)(?: packy)?\\b)"),
            move("excited", ASK + "(?:(?:be|act|look|get) excited\\b)|\\b(?:(?:bud nadsen\\w*|zaraduj se|raduj se)\\b)"),
            move("squat", ASK + "(?:(?:squat|crouch)(?: down)?\\b)|\\b(?:(?:drepni|sedni|dej) si (?:do (?:drepu|podrepu)|na bobek)|drepni(?: si)?\\b|udelej drep\\b)"),
            move("pet_cat", ASK + "(?:(?:pet|stroke) (?:a|the|your) (?:cat|kitty|dog)\\b)|\\b(?:pohlad(?: si)? (?:tu |svou |svoji )?(?:kocku|kocicku|kote|pejska|psa)\\b)"),
            move("wave_big", ASK + "(?:(?:give (?:me |us )?a big wave|wave (?:big|high|with your whole arm))\\b)|\\b(?:(?:zamavej|mavej)(?: mi)? (?:(?:hodne|poradne|vysoko|nad hlavou|celou rukou)\\b))"),
            move("plead", ASK + "(?:(?:beg(?: me)?|plead|say pretty please)$)|\\b(?:(?:popros|zapros|pros)(?: me| mne| hezky| pekne)*$|sepni ruce\\b)"),
            move("cry", ASK + "(?:(?:cry|start crying|pretend to cry)(?: for me)?$)|\\b(?:(?:rozplac se|zaplac|brec|rozbrec se)$)"),
            move("idol_pose", ASK + "(?:(?:strike|do|make|show)(?: me)? (?:a|an|some|your|the) (?:idol |model |cool |victory )?poses?\\b|pose for (?:me|a (?:photo|picture))\\b)|\\b(?:(?:zapozuj|pozuj)\\b|(?:udelej|ukaz|hod)(?: mi)? (?:nejakou |idoli |cool )*pozu\\b|ukaz vecko\\b)"),
            move("heart_hands", ASK + "(?:(?:make|show|do|give)(?: me)? (?:a |your )?(?:heart(?: with your hands| hands)?|hand heart)$)|\\b(?:(?:udelej|ukaz|posli)(?: mi)? (?:z (?:rukou|prstu) )?srdicko\\b)"),
            move("punch", ASK + "(?:(?:punch|box|throw (?:a|some) punch(?:es)?)(?: the air)?$)|\\b(?:(?:boxuj|zaboxuj(?: si)?|dej (?:mu |tomu |si )?(?:ranu )?pesti|prasti (?:do )?vzduchu?)\\b)"),
            move("high_kick", ASK + "(?:(?:do |show me )?(?:a )?(?:high |karate )kick\\b|kick (?:high|the air)\\b)|\\b(?:(?:udelej|ukaz|predved)(?: mi)? (?:karate |vysoky )?kop\\b|kopni (?:do vzduchu|vysoko|si)\\b)"),
            move("out_of_breath", ASK + "(?:(?:catch your breath|be (?:tired|exhausted|out of breath))\\b)|\\b(?:(?:vydychej se|odpocin si|otri si celo)\\b)"),
            move("jump_high", ASK + "(?:(?:jump|leap) (?:high|as high as you can|up high)\\b)|\\b(?:(?:vyskoc|skoc)(?: si)? (?:vysoko|co nejvys\\w*|poradne)\\b)"),
            move("shy_foot", ASK + "(?:(?:be|act|look) (?:shy|bashful)\\b)|\\b(?:(?:stydi?|zastyd) se$|bud stydliv\\w*)"),
            move("trip", ASK + "(?:(?:trip|stumble)(?: over| and|$))|\\b(?:(?:zakopni|klopytni)\\b)"),
            move("check_around", ASK + "(?:(?:check|look|see) (?:if|whether) (?:any(?:one|body)|some(?:one|body)) is (?:watching|looking|there|around)\\b)|\\b(?:(?:podivej se|koukni(?: se)?|zkontroluj|mrkni),? jestli (?:se |nas |te |tu |tam |nekdo |nikdo )+(?:ne)?(?:diva|kouka|vidi|sleduje|je|neni)\\b)"),
            move("stretch_floor", ASK + "(?:(?:bend (?:all the way )?(?:down|over|forward)|touch the (?:floor|ground))\\b)|\\b(?:(?:predklon se|udelej (?:hluboky )?predklon|dotkni se (?:zeme|podlahy))\\b)"),
            move("poke_cheeks", ASK + "(?:(?:poke|touch) your cheeks?|(?:be|act|look) (?:cute|adorable)|(?:make|do|strike) (?:a|the|your) cute (?:pose|face))\\b|\\b(?:(?:udelej|hod|dej) (?:mi )?(?:\\w+ )?(?:roztomil|cute)\\w* (?:poz|oblicej|ksicht|vyraz)\\w*|(?:zatvar se|bud|tvar se) roztomil\\w+|(?:dej|dloubni|tukni)(?: si)? (?:prst\\w* )?(?:na|do) tvar\\w*)\\b"),
            move("hug", ASK + "(?:hug (?:me|us)|(?:give me|i need|i want) a (?:big )?hug)\\b|\\b(?:obejmi (?:me|mne|nas)\\b|dej mi objeti\\b)"),
            move("slap", ASK + "(?:slap (?:him|her|them|someone|somebody|the air)|do a slap)\\b|\\b(?:(?:dej|vrazi?|vlep|strel) (?:mu |ji |tomu |nekomu |si )*facku\\b)"),
            move("present", ASK + "(?:present something|gesture to the side|show (?:it )?with your hand to the side)\\b|\\b(?:(?:predstav|ukaz) (?:mi )?(?:to |neco )?rukou (?:stranou|do strany|vedle sebe)\\b)"),
            move("high_five", ASK + "(?:(?:give me (?:a )?|gimme (?:a )?)?high ?five|(?:give|gimme)(?: me)? five)\\b|\\b(?:placni si\\b|dej mi (?:petku|placaka|placak)\\b|dame si placaka\\b)"),
            move("touched", ASK + "(?:(?:be|act|look) (?:touched|moved|grateful)|put your hands? on your heart)\\b|\\b(?:(?:bud|tvar se) dojat\\w*|(?:dej|poloz)(?: si)? ruce? na srdce\\b)"),
            move("shiver", ASK + "(?:shiver|(?:be|act|pretend to be|look) (?:cold|freezing))\\b|\\b(?:(?:tres|trepej|klepej|zatres|oklepej) se(?: zimou)?$|(?:predstirej|hraj), ze (?:je ti zima|mrznes)\\b)"),
            move("go_for_it", ASK + "(?:cheer me on|root for me|encourage me|cheer for me)\\b|\\b(?:(?:povzbud|podpor) me\\b|(?:fand|zafand) mi\\b|drz mi palce\\b)"),
            move("dodge", ASK + "(?:dodge(?: it| this| that| the punch)?$|(?:duck|dodge) and weave\\b)|\\b(?:(?:uhni|uhybej)(?: se)? (?:rane|ranam|uderu|uderum|pesti)\\b|vyhni se (?:rane|uderu)\\b)"),
            move("ouch", ASK + "(?:(?:hold|cover|protect) your head|say ouch)\\b|\\b(?:(?:chyt|drz) se za hlavu\\b|(?:schovej|kryj|chran) si hlavu\\b)"),
            move("tie_shoe", ASK + "(?:tie (?:up )?your (?:shoes?|laces|shoelaces?|boots?)|do up your (?:shoes?|laces))\\b|\\b(?:(?:zavaz|utahni)(?: si)? (?:botu|boty|bot[iy]cku|tkanick\\w*)\\b)"),
            move("cup_ear", ASK + "(?:(?:put|cup) (?:a|your) hand (?:to|behind) your ear|cup your ear)\\b|\\b(?:(?:dej|prikladej|prilož|priloz)(?: si)? ruku (?:k|za) (?:uchu|ucho)\\b|nastraz usi\\b)"),
            move("march", ASK + "(?:march(?: in place| on the spot| like a soldier)?$|do a march\\b)|\\b(?:(?:pochoduj|zapochoduj)(?: si)?\\b)"),
            move("hero_landing", ASK + "(?:(?:do |make |show me )?(?:a |the |your )?(?:super ?)?hero(?:ine)? landing|land like a (?:super ?)?hero(?:ine)?)\\b|\\b(?:(?:pristan|dopadni|skoc|vyskoc)(?: si)? jako (?:super ?)?hrdin\\w*|(?:udelej|ukaz|predved)(?: mi)? (?:super ?)?hrdinsky (?:dopad|skok|pristani)\\b)"),
            move("hover", ASK + "(?:(?:levitate|hover|float)(?: in the air| for me| up| a bit)*$)|\\b(?:(?:vznes se|vznasej se|levituj|zalevituj(?: si)?)\\b)"),
            move("cast_spell", ASK + "(?:cast (?:a|your|some) (?:magic )?spells?|do (?:some |a )?magic(?: spell| trick)?)\\b|\\b(?:(?:zakouzli|vykouzli|caruj|zacaruj|kouzli)(?: mi| si| neco)*$|(?:sesli|predved|ukaz)(?: mi)? (?:nejake )?kouzlo\\b)"),
            move("giddy", ASK + "(?:(?:be|act|look) (?:giddy|lovestruck|in love|over the moon)|swoon)\\b|\\b(?:(?:rozplyvej|rozplyn) se(?: blahem)?\\b|(?:bud|tvar se) (?:zamilovan\\w*|blazen\\w*))"),
            move("sneeze", ASK + "(?:sneeze)\\b|\\b(?:(?:kychni|zakychej|kychej)(?: si)?\\b)"),
            move("double_peace", ASK + "(?:(?:show|do|make|give|flash)(?: me)? (?:(?:two|both|double|a double) )peace(?: signs?)?|double peace(?: sign)?)\\b|\\b(?:(?:ukaz|udelej)(?: mi)? (?:dve vecka|dvojite vecko|vecka(?: obema rukama)?)\\b)"),
            move("thumbs_up", ASK + "(?:(?:give|show)(?: me)? (?:a |your )?thumbs? ?up|thumbs up)\\b|\\b(?:(?:ukaz|dej|zvedni)(?: mi)? palec(?: nahoru)?\\b|palec nahoru\\b)"),
            move("shush", ASK + "(?:put (?:a|your) finger (?:on|to) your lips|shush me|make a shushing gesture)\\b|\\b(?:(?:dej|priloz|poloz)(?: si)? prst na (?:pusu|rty|usta)\\b)"),
            move("proud", ASK + "(?:(?:be|act|look|stand) (?:proud(?:ly)?|confident(?:ly)?)|(?:put your )?hands on your hips)\\b|\\b(?:(?:bud|tvar se|postav se|stoupni si) (?:hrd[ae]|pysn[ae]|sebevedom\\w*)|(?:dej(?: si)? )?ruce v bok\\b)"),
            move("feel_hot", ASK + "(?:fan yourself|(?:act|pretend) like (?:it is|it s|you are|you re) (?:too )?hot)\\b|\\b(?:(?:ovivej|ovej) se\\b|(?:predstirej|hraj), ze je ti (?:horko|vedro|teplo)\\b)"),
            move("doze_off", ASK + "(?:(?:doze|nod) off|(?:be|act|look) sleepy)\\b|\\b(?:(?:klimbej|zaklimbej(?: si)?|podrimuj)\\b|usni ve ?stoje\\b|(?:bud|tvar se) ospal\\w*)"),
            move("sing", ASK + "(?:sing(?: me| us| for me| a song| something| along| to me)*$|(?:act|move|perform) like a singer\\b)|\\b(?:(?:zazpivej|zpivej|zanotuj)(?: mi| si| nam)?\\b)"),
            move("give_gift", ASK + "(?:(?:give|hand) me (?:a|my|the) (?:gift|present))\\b|\\b(?:(?:dej|predej|podej) mi (?:nejaky |muj |ten )?(?:darek|darecek)\\b)"),
            move("warm_hands", ASK + "(?:warm (?:up )?your hands|(?:blow|breathe) (?:on|into) your hands|rub your hands)\\b|\\b(?:(?:zahrej|ohrej|mni|zamni|promni)(?: si)? ruce\\b|dychni si (?:do|na) (?:dlani|dlane|ruce|rukou)\\b)"),
            move("fix_hair", ASK + "(?:fix your hair\\b)|\\b(?:uprav si (?:vlasy|uces)\\w*\\b)"),
            move("pout", ASK + "(?:(?:pout|sulk)\\b)|\\b(?:(?:naspul pusu|uraz se|trucuj)\\b)"),
            move("yawn", ASK + "(?:yawn\\b)|\\b(?:(?:zivni|zivej)(?: si)?\\b)"),
            move("look_at_hands", ASK + "(?:look at your (?:hands|nails)\\b)|\\b(?:prohledni si (?:ruce|nehty)\\b)"),
            move("lean_in", ASK + "(?:(?:lean in|lean (?:closer|towards me)|come closer)\\b)|\\b(?:naklon se (?:ke mne|bliz|dopredu)\\w*\\b)"),
            move("sway", ASK + "(?:sway\\b)|\\b(?:(?:pohupuj|pohoupej) se\\b)"),
            move("tiptoe", ASK + "(?:(?:stand|go|get)(?: up)? on (?:your )?(?:tiptoes?|toes)\\b)|\\b(?:(?:stoupni si|postav se|zhoupni se) na spicky\\b)"),
            move("look_around", ASK + "(?:look around(?: you| the room)?$)|\\b(?:rozhledni se\\b)"),
            move("startle", ASK + "(?:(?:be|act|look|get) (?:startled|scared)\\b)|\\b(?:lekni se\\b)"),
            move("slump", ASK + "(?:(?:slump|hang your head)\\b)|\\b(?:(?:sves|sklon) hlavu\\b)"),
            move("greet_bow", ASK + "(?:(?:greet me|wave and bow)\\b)|\\b(?:(?:pozdrav me|zamavej a uklon se)\\b)"),
            move("stretch_up", ASK + "(?:(?:stretch up|reach for the (?:sky|ceiling))\\b)|\\b(?:protahni se nahoru\\b)"),
            move("stretch_sides", ASK + "(?:stretch (?:to the sides?|sideways)\\b)|\\b(?:protahni se do stran\\b)"),
            move("stretch_back", ASK + "(?:stretch your back\\b)|\\b(?:protahni si zada\\b)"),
            move("stretch_arms", ASK + "(?:stretch your arms\\b)|\\b(?:protahni si (?:ruce|paze)\\b)"),
            move("stretch_neck", ASK + "(?:stretch your neck\\b)|\\b(?:protahni si krk\\b)"),
            move("roll_head", ASK + "(?:roll your (?:head|neck)\\b)|\\b(?:zakruz hlavou\\b)"),
            move("look_up", ASK + "(?:look up(?: at the (?:sky|ceiling))?$)|\\b(?:(?:podivej|koukni)(?: se)? (?:nahoru|na strop)$)"),
            move("thank", ASK + "(?:thank me\\b)|\\b(?:podekuj(?: mi)?(?: rukou)?$)"),
            move("nod", ASK + "(?:nod\\b)|\\b(?:(?:prikyvni|pokyvej hlavou|kyvni hlavou)\\b)"),
            move("shake_head", ASK + "(?:shake your head\\b)|\\b(?:(?:zavrt|zatres|zakrut) hlavou\\b)"),
            move("tilt_head", ASK + "(?:tilt your head\\b)|\\b(?:naklon hlavu\\b)"),
            move("shrug", ASK + "(?:shrug\\b)|\\b(?:pokrc rameny\\b)"),
            move("explain", ASK + "(?:(?:spread|throw) your (?:hands|arms)\\b)|\\b(?:rozhod ruk\\w+\\b)"),
            move("face_sad", ASK + "(?:(?:look|be|act|make(?: me)?|do)(?: \\w+){0,1} sad(?: face)?\\b)|\\b(?:(?:zatvar se|bud|tvar se) smutn\\w+\\b)"),
            move("face_angry", ASK + "(?:(?:look|be|act|make(?: me)?|do)(?: \\w+){0,1} (?:angry|mad)(?: face)?\\b)|\\b(?:(?:zamrac se|(?:zatvar se|bud|tvar se) (?:nastvan|rozzloben)\\w+)\\b)"),
            move("face_surprised", ASK + "(?:(?:look|be|act|make(?: me)?|do)(?: \\w+){0,1} surprised(?: face)?\\b)|\\b(?:(?:zatvar se|bud|tvar se) prekvapen\\w+\\b)"),
            move("face_confused", ASK + "(?:(?:look|be|act|make(?: me)?|do)(?: \\w+){0,1} confused(?: face)?\\b)|\\b(?:(?:zatvar se|bud|tvar se) zmaten\\w+\\b)"),
            move("face_thinking", ASK + "(?:(?:look|be|act|make(?: me)?|do)(?: \\w+){0,1} (?:thoughtful|thinking)(?: face)?\\b)|\\b(?:(?:zatvar se|bud|tvar se) zamyslen\\w+\\b)"),
            move("look_far", ASK + "(?:look (?:into|in) the distance\\b)|\\b(?:(?:podivej se|vyhlizej|koukni|koukej)(?: se)? do dalky\\b)"),
            move("headphones", ASK + "(?:(?:put on|put|wear|take)(?: on)? (?:your|the|some) headphones\\b)|\\b(?:(?:nasad|dej|vezmi)(?: si)? (?:na usi )?sluchatka\\b)"),
            move("look_closely", ASK + "(?:(?:take|get|use|pull)(?: out)? (?:a|the|your) magnifying glass\\b)|\\b(?:(?:vezmi|vytahni)(?: si)? lupu\\b)"),
            move("legs_cross", ASK + "(?:cross your legs\\b)|\\b(?:(?:prehod|preloz)(?: si)? (?:nohu pres nohu|nohy)\\b)"),
            move("legs_swing", ASK + "(?:(?:let your legs hang|stop kicking)\\b)|\\b(?:(?:nech nohy viset|nekopej)\\b)"),
            move("relax", ASK + "(?:relax$)|\\b(?:uvolni se$)"),
            move("get_down", ASK + "(?:get|come|climb|jump|hop) (?:down|off)(?: from| of)?(?: (?:there|here|it|(?:the|that|my) window))?$|\\b(?:slez|slezes|slezt|sejdi|seskoc|pojd)(?: \\w+){0,2} (?:dolu|z(?: \\w+)? okna)\\b"),
            move("walk_middle", ASK + "(?:walk|go|move|come)(?: \\w+){0,2} to the (?:middle|center|centre)\\b|\\b(?:bez|jdi|dojdi|pojd|stoupni)(?: \\w+){0,2} (?:doprostred|do (?:\\w+ )?(?:stredu|prostredka))\\b"),
            move("wave", ASK + "wave(?: (?:at|to) me| hello| goodbye| your hand)?$|\\b(?:zamavej|mavni)\\b"),
            move("fall_flat", ASK + "(?:fall|flop)(?: \\w+){0,2} on(?:to)? your (?:belly|tummy|stomach|face)\\b|\\b(?:spadni|plac|placni|svihni)(?: \\w+){0,2} na (?:brich\\w*|brisk\\w*|hubu|zem)\\b"),
            move("legs_kick", ASK + "(?:kick|swing|dangle) your legs\\b|\\b(?:kopej|klimbej|kyvej)(?: si)? noh\\w*"),
            move("face_smile", ASK + "smile\\b|\\b(?:usmej|usmivej) se\\b"),
            move("face_giggle", ASK + "giggle\\b|\\b(?:za)?chichotej se\\b"),
            move("face_blush", ASK + "blush\\b|\\bzacervenej se\\b"),
            move("look_behind", ASK + "look behind(?: you)?\\b|\\bohledni se\\b"));

    private static Map.Entry<String, java.util.regex.Pattern> move(String id, String words) { return Map.entry(id, java.util.regex.Pattern.compile(words)); }

    /** Something to press in an open window or page: "just click on the Luffy one", "open one of the reels on the screen". */
    private static final java.util.regex.Pattern CLICK = java.util.regex.Pattern.compile("^(?!.*\\b(?:what|jsi|jsem|co)\\b.*(?:click|klik)).*\\b(?:click|tap|press|klik\\w*|rozklik\\w*|tukni|zmackn\\w*)\\b");
    private static final java.util.regex.Pattern OPEN_SEEN = java.util.regex.Pattern.compile("\\b(?:open|play|start|pick|choose|select|otevri|otevres|pust|pustis|vyber)\\b.*\\b(?:reels?|reel\\w*|posts?|on (?:the|my) screen|on (?:the |my )?instagram|na instagramu|na obrazovce)\\b");

    static boolean asksToClick(String text) { return CLICK.matcher(normalize(text)).find(); }

    static boolean asksToOpenSeen(String text) { return OPEN_SEEN.matcher(normalize(text)).find(); }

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
        if (n.matches(".*\\bidol\\w*.*")) return "dance_idol";
        if (n.matches(".*\\b(disco|disko)\\w*.*")) return "dance_disco";
        if (n.matches(".*\\b(hvezd|pop ?star|star dance)\\w*.*")) return "dance_star";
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

    private static final java.util.regex.Pattern NOT_YET = java.util.regex.Pattern.compile("\\b(?:not yet|not now|jeste ne|ted ne)\\b");
    private static final java.util.regex.Pattern INSISTS = java.util.regex.Pattern.compile("^(?:(?:no|yeah|yes|ok|okay|please|aira|well|so|but|come on|stop talking|i said|i told you to|i don t care|you will|ne|jo|tak|hele|prosim|rikam|rekl jsem|je mi to jedno|a|at) )*"
            + "(?:(?:just |simply |go and )?(?:do|make) (?:it|that|this|what i (?:said|say|told you|want|asked))|that s an order|because i said so|(?:i have|my) (?:the )?(?:final|last) (?:word|say)|no (?:excuses|arguing|buts)"
            + "|(?:proste |uz )*(?:to |mi to )?(?:proste |uz )*(?:udelej|udelas|sprav|proved)(?: (?:to|mi to|co rikam|co jsem rekl))?|(?:mam|ja mam) (?:posledni|finalni) slovo|(?:zadne|bez) (?:vymluvy|vymluv|odmlouvani|reci)|je to rozkaz)"
            + "(?: (?:now|right now|already|then|please|anyway|for me|aira|hned|uz|proste|prosim|konecne|ted|a hotovo|i have the (?:final|last) (?:word|say)|mam (?:posledni|finalni) slovo))*$");

    // Within a longer sentence: "you should be doing what I want", "it's not like you can choose", "so can you do it?" (2026-12-29: seven refusals in a row).
    private static final java.util.regex.Pattern PRESSES = java.util.regex.Pattern.compile("\\byou (?:should|must|have to|need to|ve got to|got to|will)(?: be)? (?:do|doing|obey|obeying|listen|listening)\\b.*\\b(?:i|me|orders?)\\b|\\byou (?:can t|cannot|don t get to) (?:choose|refuse|decide|say no|ignore|disobey)\\b"
            + "|\\bnot like you can choose\\b|\\b(?:can|could|will|would) you (?:please |just |now )*do (?:it|that|this)(?: (?:for me|now|please|then|already|anyway))*$|\\bmas (?:delat|udelat|poslechnout)\\b|\\bmusis (?:to )?(?:delat|udelat|poslechnout)\\b|\\budelas to\\b|\\bnemuzes (?:si vybirat|odmitnout|odmitat)\\b");

    /** "Just do it.", alone or closing a longer message = the user has the last word about the wish said before it. */
    static boolean insists(String text) {
        if (PRESSES.matcher(plainWords(text)).find()) return true;
        for (String part : text.split("[.!?;…]+|,(?!\\s*(?:že|aby|jak|co|kdy|ať)\\b)|\\b(?:but|ale)\\b")) if (INSISTS.matcher(plainWords(part)).matches()) return true;
        return INSISTS.matcher(plainWords(text)).matches();
    }

    private static String plainWords(String text) { return normalize(text).replaceAll("[^\\p{L}\\p{N}]+", " ").strip(); }

    private static final java.util.regex.Pattern DROPS_IT = java.util.regex.Pattern.compile("\\b(?:never ?mind|forget (?:it|about it)|(?:won t|will not) do it again|leave it|let it go|you re right|(?:nech|nechme) (?:to|toho)|zapomen na to|to je jedno)\\b|^(?:ok|okay|fine|dobre|i see|jasne)(?: (?:ok|okay|fine|dobre|i see|then|tak))*$");
    static boolean dropsIt(String text) { return DROPS_IT.matcher(plainWords(text)).find(); }

    private static final java.util.regex.Pattern REFUSAL = java.util.regex.Pattern.compile("(?iU)^\\W*(?:no(?![, ]+(?:jo|tak|to|jasně|dobře|já|jasný)\\b)|nope|no way|ne|ani náhodou)\\b[,.! ]|\\bi(?:['’]m| am) not (?:going to |gonna )?(?:help|do|search|look|find|book|writ|open)\\w*|\\bi (?:won['’]t|will not|refuse to?)\\b (?:help|do|search|look|find|book|write|open|let)|\\b(?:nebudu|neudělám|odmítám|nepomůžu|nevyhledám)\\b");
    private static final java.util.regex.Pattern ARRANGE = java.util.regex.Pattern.compile("\\b(?:date|appointment|book|booking|call|phone|write|message|domluv\\w*|objedn\\w*|rande|schuzk\\w*|zavol\\w*|napis\\w*)\\b");
    static boolean asksToArrange(String text) { return ARRANGE.matcher(plainWords(text)).find(); }

    /** What a search wish is about: "Can you search for another AI for me?" -> "another AI". */
    static String subject(String wish) {
        String s = wish.replaceAll("(?iU)^\\W*(?:(?:and|so|okay|ok|hey|aira|please|a|tak|prosím(?: tě)?)\\b[, ]*)*(?:(?:can|could|will|would) you |můžeš (?:mi )?)?(?:please |just )*(?:(?:search|look|find|najdi|vyhledej|hledej)\\b(?: (?:for|me|up|mi))*)?\\s*", "")
                .replaceAll("(?iU)(?:[, ]+(?:for me|please|prosím))*[\\s.!?…]*$", "").strip();
        return s.length() < 3 ? wish.strip() : s;
    }

    /** She said no to something she could do. */
    static boolean refuses(String reply) { return REFUSAL.matcher(reply).find(); }

    /** The wish the user insists on: the last one within three messages; "" when there was none. */
    static String insistedOn(String text, List<String> before) {
        if (!insists(text)) return "";
        int left = 3;
        for (int i = before.size() - 1; i >= 0 && left > 0; i--) {
            String said = before.get(i);
            if (said.startsWith("(") || insists(said)) continue;
            for (String part : said.split("(?<=[.!?;])\\s+")) if (!commandedActions(part).isEmpty() || asksForDesktop(part) || asksToClick(part) || asksToOpenSeen(part) || asksToDo(part)) return said;
            left--;
        }
        return "";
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
        if (drawThis(text) || signs(text)) return List.of(); // "draw yourself dancing" is a picture, not a dance
        String n = normalize(text);
        java.util.TreeMap<Integer, String> found = new java.util.TreeMap<>();
        for (Map.Entry<String, java.util.regex.Pattern> e : COMMANDS.entrySet()) {
            java.util.regex.Matcher m = e.getValue().matcher(n);
            if (m.find()) found.put(m.start(), e.getKey());
        }
        if (NOT_YET.matcher(n).find()) return List.copyOf(found.values());
        for (String move : MOVES.keySet()) {
            java.util.regex.Matcher m = MOVES.get(move).matcher(n);
            if (move.equals("walk_across") || !m.find()) continue;
            // The more exact one wins: "stretch your back" is not "stretch", "wave big" is not "wave" (the map has no order of its own).
            boolean exact = move.startsWith("stretch_") || move.equals("jump_high") || move.equals("wave_big");
            if (exact) found.put(m.start(), move);
            else found.putIfAbsent(m.start(), move);
        }
        java.util.regex.Matcher walk = MOVES.get("walk_across").matcher(n); // only when no direction was given
        if (walk.find() && found.values().stream().noneMatch(a -> a.startsWith("walk_") || a.equals("other_screen"))) found.putIfAbsent(walk.start(), "walk_across");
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
        if (MOVES.containsKey(actionId)) {
            if (commandedActions(userText).contains(actionId)) return true;
            stems = Map.of("hop", "skoc|skak|poskoc|vyskoc|jump|hop|leap", "twirl", "zatoc|otoc|spin|twirl", "curtsy", "pukrl|curts", "stomp", "dup|stomp", "lean_wall", "opr|zed|wall|lean", "write_notes", "blok|bloc|napis|sepis|notes|write", "read_book", "knih|kniz|book", "beckon", "beckon|kyvn", "get_down", "slez|sejd|seskoc|dolu|down", "giant", "obr|gigant|giant|huge|enormous")
                    .getOrDefault(actionId, actionId.startsWith("sit_") ? "sed|posad|sit" : actionId.matches("walk.*|step.*|other_screen") ? "walk|step|krok|chod|projd|prejd" : actionId.split("_")[0]);
        }
        if (actionId.equals("kneel")) stems = "klek|kneel|knees";
        return stems != null && java.util.regex.Pattern.compile("\\b(" + stems + ")").matcher(normalize(userText)).find();
    }

    private static final java.util.regex.Pattern RECALL = java.util.regex.Pattern.compile("\\b(?:(?:do|can|did|don t) you (?:still |even )?(?:remember|recall)|you remember|last time|the other day"
            + "|(?:i|we) (?:already )?(?:told you|talked about|spoke about)|(?:did|have) (?:i|we) (?:ever |already )?(?:tell|told|say|talk|talked|mention|mentioned)|what did (?:i|we) (?:say|talk|tell)"
            + "|(?:ne)?pamatujes|(?:ne)?vzpomin(?:as|es)|vzpomenes|minule|(?:rikal|rekl|povidal|zminoval)\\w* jsem ti|jsem ti (?:\\w+ )?(?:rikal|rekl|povidal|zminoval)\\w*"
            + "|jsme (?:\\w+ ){0,3}(?:mluvili|bavili|resili|povidali)|(?:mluvili|bavili|resili|povidali) jsme)\\b");

    /** Asks about something from an earlier talk. */
    static boolean asksToRecall(String text) { return RECALL.matcher(normalize(text.replace('\'', ' ').replace('’', ' '))).find(); }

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

    private static final java.util.regex.Pattern DRAW = java.util.regex.Pattern.compile("\\b(draw|sketch|paint|doodle|picture|portrait|another|one more|again)|(?<!\\p{L})(na|do|pře|vy)?(kresl|malu[jo]|skic)|obráz|(?<!\\p{L})(ještě|další|znovu)",
            java.util.regex.Pattern.CASE_INSENSITIVE | java.util.regex.Pattern.UNICODE_CASE);

    private static final java.util.regex.Pattern DRAW_THIS = java.util.regex.Pattern.compile("^((hey|aira|airo|ok|okay|please|prosim( te)?|tak|hele|now|ted|can you|could you|will you|would you|muzes|mohla bys|zkus) )*(mi )?"
            + "(draw|sketch|paint|nakresli\\w*|namaluj\\w*|nakreslit|namalovat|kresli|maluj)\\b(?!( me| for me| us| mi| nam)? (it|that|this|them|to|ho|ji|je|tohle)\\b)(?= \\w)");

    /** "Draw me a cat": a clear order that says what. */
    static boolean drawThis(String text) { return !signs(text) && DRAW_THIS.matcher(normalize(text).replaceAll("[^\\p{L}\\p{N}]+", " ").strip()).find(); }

    /** A picture may be wanted, also one more of them. */
    static boolean asksToDraw(String text) { return !signs(text) && DRAW.matcher(text).find(); }

    private static final java.util.regex.Pattern SIGNS = java.util.regex.Pattern.compile("\\b(podepis se|podepsat se|se( \\w+){0,2} (podepsat|podepis|podepises)|sign (your|the) name|sign yourself)\\b"
            + "|\\b(udel\\w*|napis\\w*|napsat|nakresl\\w*|ukaz\\w*|dej|das|chci|chtel\\w*|potrebuj\\w*|dodel\\w*|podskrabn\\w*|do|make|write|draw|give|show|want|need|leave)( \\w+){0,5} (podpis|autogram|signature|autograph)\\b");
    private static final java.util.regex.Pattern SIGNS_ELSEWHERE = java.util.regex.Pattern.compile("\\b(e ?mail\\w*|mail\\w*|smlouv\\w*|dokument\\w*|pdf|contract\\w*|document\\w*|petic\\w*|petition|muj|my)\\b");

    /** She is to sign: a signature in her own hand, not a picture and nothing for a letter or a contract. */
    static boolean signs(String text) {
        String n = normalize(text).replaceAll("[^\\p{L}\\p{N}]+", " ").strip();
        return SIGNS.matcher(n).find() && !SIGNS_ELSEWHERE.matcher(n).find();
    }

    private static final java.util.regex.Pattern HANDWRITE = java.util.regex.Pattern.compile("\\b(ruk(ou|ama)|stetc\\w*|podpis\\w*|podepis\\w*|podepsat|autogram|psac\\w*|kaligraf\\w*|by hand|handwrit\\w*|brush|signature|autograph|calligraphy|sign|znovu|jeste|again)\\b");

    /** Something in her own hand may be wanted. */
    static boolean asksToHandwrite(String text) { return HANDWRITE.matcher(normalize(text)).find(); }
}
