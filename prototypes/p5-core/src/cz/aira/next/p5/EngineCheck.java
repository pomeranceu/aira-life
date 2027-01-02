package cz.aira.next.p5;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.function.Consumer;

import com.fasterxml.jackson.databind.ObjectMapper;

import cz.aira.agent.approvals.ApprovalService;
import cz.aira.agent.broker.ToolBroker;
import cz.aira.ai.api.AiTypes.ChatDelta;
import cz.aira.ai.api.AiTypes.ChatMessage;
import cz.aira.ai.api.AiTypes.ChatRequest;
import cz.aira.ai.api.AiTypes.ChatResult;
import cz.aira.ai.api.AiTypes.ModelInfo;
import cz.aira.ai.api.AiTypes.ProviderHealth;
import cz.aira.ai.api.AiTypes.ToolCallRequest;
import cz.aira.ai.api.StreamingChatProvider;
import cz.aira.ai.orchestration.SpeechSink;
import cz.aira.core.AiraPaths;
import cz.aira.core.cancellation.CancellationToken;
import cz.aira.core.config.AiraConfig;
import cz.aira.core.config.AiraConfig.Keys;
import cz.aira.core.events.AiraEvent;
import cz.aira.core.events.AiraEvent.TurnSource;
import cz.aira.core.events.AiraEventBus;
import cz.aira.memory.MemoryService;
import cz.aira.memory.repository.Database;

/**
 * Self-check of the conversation logic without any service (run.ps1 -Check): stop commands, unfinished
 * utterances, sentence chunking, interruption -> history/notes, avatar tool round trip, store + export,
 * web guard and HTML text. A scripted model stands in for Ollama.
 */
public final class EngineCheck {
    private static int failures;

    private static void check(boolean ok, String what) {
        System.out.println((ok ? "ok   " : "FAIL ") + what);
        if (!ok) failures++;
    }

    /** Model stub: answers with the next scripted reply, streaming a few characters every 10 ms. */
    static final class Script implements StreamingChatProvider {
        final List<Object> replies = new CopyOnWriteArrayList<>(); // String or ToolCallRequest
        final List<ChatRequest> requests = new CopyOnWriteArrayList<>();
        @Override public String id() { return "script"; }
        @Override public ProviderHealth health() { return new ProviderHealth(true, "", "", 0); }
        @Override public List<ModelInfo> listModels() { return List.of(); }
        @Override public boolean supportsTools(String model) { return true; }
        @Override public ChatResult streamChat(ChatRequest request, Consumer<ChatDelta> onDelta, CancellationToken token) {
            requests.add(request);
            Object next = replies.isEmpty() ? "Hotovo." : replies.remove(0);
            if (next instanceof ToolCallRequest call) return new ChatResult("", List.of(call), false, 5, 5, 1);
            String text = (String) next;
            for (int i = 0; i < text.length(); i += 4) {
                if (token.isCancelled()) return new ChatResult("", List.of(), true, 5, 5, 1);
                onDelta.accept(ChatDelta.text(text.substring(i, Math.min(text.length(), i + 4))));
                try { Thread.sleep(10); } catch (InterruptedException e) { return new ChatResult("", List.of(), true, 5, 5, 1); }
            }
            return new ChatResult(text, List.of(), false, 5, 5, 1);
        }
    }

    public static void main(String[] args) throws Exception {
        // ---- desktop tools: which app or task the spoken words mean
        List<String> apps = List.of("Steam", "SteamVR", "Google Chrome", "Counter-Strike Global Offensive", "Poznámkový blok", "Rychlé poznámky");
        check(DesktopTools.match(apps, "steam").equals(List.of("Steam")), "aplikace: přesný název má přednost");
        check(DesktopTools.match(apps, "chrome").equals(List.of("Google Chrome")), "aplikace: část názvu");
        check(DesktopTools.match(apps, "counter strike").size() == 1, "aplikace: pomlčka nevadí");
        check(DesktopTools.match(apps, "pozn").size() == 2, "aplikace: víc možností se neotevírá naslepo");
        check(DesktopTools.match(apps, "poznamkovy blok").size() == 1, "aplikace: bez diakritiky");
        check(DesktopTools.match(apps, "?!").isEmpty() && DesktopTools.match(apps, "xyz").isEmpty(), "aplikace: neznámé nic nevrátí");
        Path taskFile = Files.createTempFile("aira-ukoly", ".txt");
        DesktopTools.Lines tasks = new DesktopTools.Lines(taskFile);
        tasks.add("koupit\nmléko");
        tasks.add("koupit chleba");
        check(tasks.remove("koupit").size() == 2 && tasks.all().size() == 2, "úkoly: nejasný úkol se neodškrtne");
        check(tasks.remove("mleko").size() == 1 && tasks.all().equals(List.of("koupit chleba")), "úkoly: odškrtne správný");
        Files.delete(taskFile);

        // ---- lists: created, changed by what was said, nothing removed when it is not clear what
        ObjectMapper lj = new ObjectMapper();
        Path listDir = Files.createTempDirectory("aira-seznamy");
        Path desk = Files.createTempDirectory("aira-plocha");
        List<String> shown = new CopyOnWriteArrayList<>();
        DesktopTools.Lists lists = new DesktopTools.Lists(listDir, desk, (f, was, now, open, close) -> {
            shown.add(f.getFileName() + " " + was + ">" + now);
            return java.util.concurrent.CompletableFuture.completedFuture(null);
        });
        var go = new cz.aira.core.cancellation.CancellationToken();
        check(lists.open().isEmpty(), "seznam: na začátku žádný otevřený");
        lists.execute(lj.readTree("{\"list\":\"shopping list\",\"add\":[\"milk\",\"goat milk\",\"two apples\"]}"), go);
        lists.execute(lj.readTree("{\"list\":\"Shopping\",\"add\":\"bread\",\"remove\":[\"apples\"]}"), go);
        check(lists.open().equals("\"shopping list\": milk; goat milk; bread"), "seznam: přidání a smazání: " + lists.open());
        check(shown.size() == 2 && shown.get(1).startsWith("shopping list.txt [milk, goat milk, two apples]>"), "seznam: okno dostane změnu");
        Files.writeString(desk.resolve("shopping list.txt"), "něco cizího");
        String save = "{\"list\":\"shopping list\",\"save_to_desktop\":true,\"close\":true}";
        check(lists.execute(lj.readTree(save), go).content().contains("shopping list (2).txt") && Files.readString(desk.resolve("shopping list.txt")).equals("něco cizího"), "seznam: na ploše nic cizího nepřepíše");
        lists.execute(lj.readTree(save.replace("true,", "true,\"add\":[\"tea\"],")), go);
        check(Files.readAllLines(desk.resolve("shopping list (2).txt")).contains("tea") && !Files.exists(desk.resolve("shopping list (3).txt")), "seznam: svůj soubor na ploše obnoví");
        check(lists.execute(lj.readTree("{\"list\":\"tea\",\"close\":true}"), go).content().contains("„shopping list“") && !Files.exists(listDir.resolve("tea.txt")), "seznam: vymyšlený název zavře ten otevřený");
        lists.execute(lj.readTree("{\"list\":\"shopping list\",\"remove\":[\"tea\"]}"), go);
        for (Path f : List.of(desk.resolve("shopping list.txt"), desk.resolve("shopping list (2).txt"), desk)) Files.delete(f);
        var unclear = lists.execute(lj.readTree("{\"list\":\"shopping list\",\"remove\":[\"mil\"]}"), go);
        check(!unclear.success() && lists.open().contains("milk; goat milk"), "seznam: nejasná položka se nesmaže");
        lists.execute(lj.readTree("{\"list\":\"..\\\\..\\\\trip\",\"add\":[\"tent\"]}"), go);
        try (var made = Files.list(listDir)) { check(made.count() == 2, "seznam: název nevyvede soubor ze složky"); }
        lists.execute(lj.readTree("{\"list\":\"shopping list\",\"clear\":true}"), go);
        check(lists.open().equals("\"shopping list\":  (other lists: trip)"), "seznam: smazat všechno, ví o druhém: " + lists.open());
        for (Path f : List.of(listDir.resolve("shopping list.txt"), listDir.resolve("trip.txt"), listDir)) Files.delete(f);
        // ---- her own life: mood and diary last, choices stay within what is allowed
        Path lifeFile = Files.createTempDirectory("aira-zivot").resolve("zivot.json");
        Life aira = new Life(lifeFile);
        check(aira.told().isEmpty() && aira.choices(true, false, false, false, false, 0).equals(List.of("nothing", "speak")), "život: začátek");
        String felt = "{\"mood\":\"happy\",\"why\":\"he praised me\",\"want\":\"to dance\",\"act\":\"%s\",\"diary\":\"The user has a big exam on Friday.\"}";
        check(aira.decided(lj.readTree(felt.formatted("speak")), aira.choices(true, true, true, false, false, 0), 0, "I have a big exam on Friday.").equals("speak"), "život: promluví");
        aira.decided(lj.readTree(felt.formatted("speak")), List.of("nothing", "speak"), 1, "I have a big exam on Friday.");
        check(!aira.choices(true, true, true, false, false, 2).contains("speak"), "život: ne třikrát totéž");
        check(aira.decided(lj.readTree(felt.formatted("delete_files")), List.of("nothing", "speak"), 3, "I have a big exam on Friday.").equals("nothing"), "život: jen nabídnuté");
        check(!aira.choices(false, true, true, false, false, 4).contains("speak") && aira.choices(false, true, true, false, false, 700_000).contains("speak"), "život: spící ruší nejvýš jednou za 10 minut");
        aira.decided(lj.readTree(felt.formatted("speak")), List.of("nothing", "speak"), 5, "I have a big exam on Friday.");
        check(!aira.choices(true, true, true, false, false, 6).contains("speak"), "život: bez odpovědi po třetí mlčí");
        check(!Life.said("The user keeps staring at the exam paper, distracted by me", "I have a big exam on Friday."), "život: výmysl se do deníku nezapíše");
        aira.answered();
        check(aira.choices(true, true, true, true, false, 7).containsAll(Life.TEASES) && !aira.choices(true, true, false, false, false, 7).contains("read"), "život: zlobí jen na úrovni 3");
        check(aira.choices(true, true, false, false, true, 7).contains("look") && !aira.choices(true, true, true, true, false, 7).contains("look"), "obrazovka: sama se podívá jen se zapnutým viděním");
        Eyes eyes = new Eyes(() -> null);
        check(eyes.visible(List.of(new cz.aira.ai.api.AiTypes.ToolSpec(Eyes.NAME, "", null))).isEmpty(), "obrazovka: vypnutou o ní model neví");
        try {
            eyes.execute(null, null);
            check(false, "obrazovka: vypnuté vidění se nespustí");
        } catch (cz.aira.agent.api.Tool.ToolException e) {
            check(true, "obrazovka: vypnuté vidění se nespustí");
        }
        for (String t : List.of("What's on my screen?", "Can you see my screen?", "Look at my screen.", "Guess what I'm doing!", "Podívej se na moji obrazovku.", "Co mám na obrazovce?")) check(AgentPlan.looks(t), "obrazovka: " + t);
        for (String t : List.of("My screen is broken.", "What are you doing?", "Look at the weather.", "Co děláš?")) check(!AgentPlan.looks(t), "obrazovka ne: " + t);
        check(AgentPlan.forUtterance("What's on my screen?", java.util.Set.of("web_search"), new java.util.Random(1), true) == null
                || !AgentPlan.forUtterance("What's on my screen?", java.util.Set.of("web_search"), new java.util.Random(1), true).calls().get(0).name().equals(Eyes.NAME), "obrazovka: vypnutá není v plánu");
        Life cheeky = new Life(lifeFile.resolveSibling("zivot3.json"));
        check(cheeky.decided(lj.readTree(felt.formatted("grab_cursor")), cheeky.choices(true, true, true, true, false, 0), 0, "").equals("grab_cursor") && !cheeky.choices(true, true, true, true, false, 60_000).contains("get_in_way")
                && cheeky.choices(true, true, true, true, false, 300_000).contains("get_in_way"), "život: zlobí nejvýš jednou za 4 minuty");
        check(aira.choices(true, true, true, false, false, 7).contains("speak"), "život: po odpovědi zase mluví");
        Life lively = new Life(lifeFile.resolveSibling("zivot4.json"));
        for (int i = 0; i < 5; i++) lively.decided(lj.readTree(felt.formatted("speak")), lively.choices(true, false, false, true, false, i), i, "");
        lively.decided(lj.readTree(felt.formatted("nothing")), List.of("nothing"), 5, "");
        check(lively.choices(true, false, false, true, false, 6).contains("speak") && !lively.choices(false, false, false, true, false, 6).contains("speak")
                && lively.choices(false, false, false, true, false, 120_000).contains("speak"), "život: úroveň 3 mluví dál i bez odpovědi");
        String again = new Life(lifeFile).told();
        check(again.contains("happy") && again.indexOf("exam") == again.lastIndexOf("exam") && again.contains("exam"), "život: přežije restart, deník bez opakování: " + again);
        Files.writeString(lifeFile, "{rozbité");
        check(new Life(lifeFile).told().isEmpty() && Files.exists(lifeFile.resolveSibling("zivot.json.vadny")), "život: poškozený soubor se odloží");

        // ---- the open text: changed in place, what is missing is said, the user's own changes stay
        Path draftDir = Files.createTempDirectory("aira-text");
        boolean[] rewritten = {false};
        DesktopTools.ShowDraft mail = new DesktopTools.ShowDraft(draftDir, draftDir, (f, was, now, close) -> {
            Files.writeString(f, rewritten[0] ? "mine" : now);
            return !rewritten[0];
        });
        check(mail.execute(lj.readTree("{\"text\":\"Dear Doctor,\\n\\n[Your Name]\"}"), go).content().contains("[Your Name]") && mail.open().equals("Dear Doctor,\n\n[Your Name]"), "text: otevřený: " + mail.open());
        check(!mail.execute(lj.readTree("{\"text\":\"Dear Doctor,\\n\\n[Your Name]\"}"), go).success(), "text: beze změny není hotovo");
        var named = mail.execute(lj.readTree("{\"text\":\"Dear Doctor,\\n\\nTom\",\"save_to_desktop\":true}"), go).content();
        check(!named.contains("chybí") && Files.readString(draftDir.resolve("e-mail.txt")).equals("Dear Doctor,\r\n\r\nTom\r\n"), "text: jméno a plocha: " + named);
        mail.execute(lj.readTree("{\"close\":true}"), go);
        check(mail.open().isEmpty(), "text: zavřený už není otevřený");
        mail.execute(lj.readTree("{\"save_to_desktop\":true}"), go);
        rewritten[0] = true;
        check(!mail.execute(lj.readTree("{\"text\":\"other\"}"), go).success() && mail.open().equals("mine"), "text: co přepsal uživatel, zůstane");
        rewritten[0] = false;
        check(mail.execute(lj.readTree("{\"new\":true}"), go).success() && mail.open().isEmpty(), "text: nový prázdný dokument napoprvé");
        try (var made = Files.list(draftDir)) { for (Path f : made.filter(f -> f.toFile().length() == 0).toList()) Files.delete(f); }
        Path docs = Files.createDirectories(draftDir.resolveSibling(draftDir.getFileName() + "-soubory"));
        for (String n : List.of("Životopis 2026.docx", "smlouva byt.pdf", "smlouva auto.pdf", "smlouva.exe")) Files.writeString(docs.resolve(n), "x");
        List<String> opened = new java.util.ArrayList<>();
        var openFile = new DesktopTools.OpenFile(List.of(docs), f -> opened.add(f.getFileName().toString()));
        check(openFile.execute(lj.readTree("{\"name\":\"zivotopis\"}"), go).success() && opened.equals(List.of("Životopis 2026.docx")), "soubor: podle části názvu " + opened);
        check(!openFile.execute(lj.readTree("{\"name\":\"smlouva\"}"), go).success() && opened.size() == 1, "soubor: víc možností se neotevře, program nikdy");
        check(!openFile.execute(lj.readTree("{\"name\":\"neexistuje\"}"), go).success(), "soubor: neznámý");
        try (var made = Files.list(docs)) { for (Path f : made.toList()) Files.delete(f); }
        Files.delete(docs);
        try (var made = Files.list(draftDir)) { List<Path> all = made.toList(); check(all.size() == 2, "text: úprava nedělá další soubory"); for (Path f : all) Files.delete(f); }
        Files.delete(draftDir);
        var icons = lj.readTree("[{\"name\":\"Steam\",\"x\":1,\"seen\":true},{\"name\":\"Subnautica\",\"x\":2,\"seen\":true},{\"name\":\"Subnautica 2\",\"x\":3,\"seen\":true},{\"name\":\"Claude\",\"x\":4,\"seen\":false}]");
        check(Hand.find(icons, "Steam").path("x").asInt() == 1 && Hand.find(icons, "subnautica").path("x").asInt() == 2, "ruka: ikona podle názvu");
        check(Hand.find(icons, "Claude") == null && Hand.find(icons, "Discord") == null && Hand.find(icons, "sub") == null, "ruka: zakrytá, chybějící ani nejasná ikona ne");
        for (String b : List.of("Odeslat", "Koupit teď", "Smazat zprávu", "OK", "Ano", "Install", "Zavřít", "Potvrdit objednávku", "Delete", "Sdílet", "Souhlasím", "")) check(AppControl.serious("Chrome", b), "tlačítko se ptá: " + b);
        for (String b : List.of("Pět", "Domů", "Playlisty", "Další", "Nastavení", "Hledat", "Postava", "Přehrát")) check(!AppControl.serious("Chrome", b), "tlačítko rovnou: " + b);
        check(!AppControl.serious("Kalkulačka", "Vymazat") && !AppControl.serious("Kalkulačka", "Rovná se") && AppControl.serious("Kalkulačka", "Zavřít aplikaci Kalkulačka"), "kalkulačka se ptá jen na zavření");
        List<Map<String, Object>> pointed = new java.util.ArrayList<>();
        Hand[] hand = new Hand[1];
        hand[0] = new Hand(Path.of("neni"), m -> { pointed.add(m); hand[0].arrived((String) m.get("id"), true); return true; });
        var place = lj.readTree("{\"x\":100,\"y\":50,\"w\":40,\"h\":20}");
        check(!hand[0].to(place, true, go) && pointed.isEmpty(), "ruka: vypnutá nikam nechodí");
        hand[0].use(true);
        check(hand[0].to(place, true, go) && pointed.get(0).get("x").equals(120) && pointed.get(0).get("y").equals(60) && !hand[0].to(lj.readTree("{}"), true, go), "ruka: jde doprostřed prvku");
        for (String s : List.of("Okay, this is pretty nice. Can you stop?", "Just stop it. Stop it all.")) check(Utterances.stopsDance(s), "konec tance: " + s);
        check(Utterances.tellsName("Okay, my name is Tom Black.").equals("Tom Black") && Utterances.tellsName("My name is Thomas and I am tired.").equals("Thomas") && Utterances.tellsName("Write my name.").isEmpty(), "jméno uživatele");
        check(Utterances.wantsOwnName("Write there my name.") && !Utterances.wantsOwnName("Do you know my name?"), "chce svoje jméno do textu");
        check(Utterances.asksToSave("Close it and save it.") && Utterances.asksToSave("Zavři to a ulož to.") && !Utterances.asksToSave("Close it but don't save it.") && Utterances.isNotepad("Poznámkový blok") && !Utterances.asksToSave("My name is Thomas.") && Utterances.asksForAnother("Write another e-mail.") && !Utterances.asksForAnother("Write there my name."), "uložit a nový text jen na slovo");
        check(!Utterances.stopsDance("Don't stop!") && !Utterances.stopsDance("I like it."), "tanec dál");
        for (String s : List.of("No, it's still opened.", "I still don't see any difference.", "Write there my name.")) check(Utterances.asksToDo(s), "úkol: " + s);
        for (String s : List.of("I need to buy milk and eggs, note that somewhere.", "Also add butter.", "Can you turn the volume down?", "Hey Aira, make a packing list.", "Remind me to call mom.", "Let's make a list."))
            check(Utterances.asksToDo(s), "úkol: " + s);
        for (String s : List.of("Did you make that text file?", "Did you save it?", "I don't see it anywhere.", "Is it saved?", "Je to hotové?")) check(Utterances.asksIfDone(s), "ptá se, zda je hotovo: " + s);
        for (String s : List.of("Did you miss me?", "What do you want for dinner?", "Save it on my desktop.")) check(!Utterances.asksIfDone(s), "neptá se: " + s);
        for (String s : List.of("I'm so tired today.", "Did you miss me?", "What do you think about cats?")) check(!Utterances.asksToDo(s), "povídání: " + s);

        // ---- OBS: a stand-in server that accepts only the right password proof
        List<String> switched = new CopyOnWriteArrayList<>();
        var obsReady = new java.util.concurrent.CountDownLatch(1);
        var obs = new org.java_websocket.server.WebSocketServer(new java.net.InetSocketAddress("127.0.0.1", 0)) {
            @Override public void onOpen(org.java_websocket.WebSocket c, org.java_websocket.handshake.ClientHandshake h) {
                c.send("{\"op\":0,\"d\":{\"rpcVersion\":1,\"authentication\":{\"challenge\":\"+IxH4CnCiqpX1rM9scsNynZzbOe4KhDeYcTNS3PDaeY=\","
                        + "\"salt\":\"lM1GncleQOaCu9lT1yeUZhFYnqhsLLP1G5lAGo3ixaI=\"}}}");
            }
            @Override public void onMessage(org.java_websocket.WebSocket c, String text) {
                try {
                    var m = new ObjectMapper().readTree(text);
                    if (m.path("op").asInt() == 1) {
                        if (m.at("/d/authentication").asText().equals("1Ct943GAT+6YQUUX47Ia/ncufilbe6+oD6lY+5kaCu4=")) c.send("{\"op\":2,\"d\":{}}");
                        else c.close(4009, "bad auth");
                        return;
                    }
                    if (m.at("/d/requestType").asText().equals("SetCurrentProgramScene")) switched.add(m.at("/d/requestData/sceneName").asText());
                    c.send("{\"op\":7,\"d\":{\"requestStatus\":{\"result\":true},\"responseData\":{\"scenes\":[{\"sceneName\":\"Scéna\"},{\"sceneName\":\"Scéna 2\"}]}}}");
                } catch (Exception e) {
                    c.close();
                }
            }
            @Override public void onClose(org.java_websocket.WebSocket c, int code, String reason, boolean remote) { }
            @Override public void onError(org.java_websocket.WebSocket c, Exception e) { }
            @Override public void onStart() { obsReady.countDown(); }
        };
        obs.start();
        obsReady.await();
        Path obsConfig = Files.createTempFile("aira-obs", ".json");
        var scene2 = new ObjectMapper().readTree("{\"scene\":\"scena 2\"}");
        String obsSettings = "{\"server_enabled\":%s,\"server_port\":" + obs.getPort() + ",\"server_password\":\"%s\"}";
        Files.writeString(obsConfig, String.format(obsSettings, "true", "supersecretpassword"));
        var obsTool = new DesktopTools.ObsScene(obsConfig);
        check(obsTool.execute(scene2, new CancellationToken()).success() && switched.equals(List.of("Scéna 2")), "OBS: přepne správnou scénu");
        check(!obsTool.execute(new ObjectMapper().readTree("{\"scene\":\"hra\"}"), new CancellationToken()).success() && switched.size() == 1,
                "OBS: neznámá scéna nic nepřepne");
        for (String[] bad : new String[][] {{"true", "spatne"}, {"false", "supersecretpassword"}}) {
            Files.writeString(obsConfig, String.format(obsSettings, bad[0], bad[1]));
            boolean refused = false;
            try { obsTool.execute(scene2, new CancellationToken()); } catch (cz.aira.agent.api.Tool.ToolException e) { refused = true; }
            check(refused && switched.size() == 1, "OBS: odmítnuto (zapnuto=" + bad[0] + ", heslo=" + bad[1].startsWith("super") + ")");
        }
        obs.stop(500);
        Files.delete(obsConfig);

        // ---- NVIDIA: streamed text and tool call from a stand-in server; results carry the id of their call
        List<String> bodies = new CopyOnWriteArrayList<>();
        var api = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
        api.createContext("/chat/completions", x -> {
            bodies.add(new String(x.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            if (bodies.get(bodies.size() - 1).contains("pomaly")) {
                try { Thread.sleep(1500); } catch (InterruptedException e) { return; }
            }
            boolean ok = "Bearer dobry".equals(x.getRequestHeaders().getFirst("Authorization"));
            byte[] out = ("data: {\"choices\":[{\"delta\":{\"content\":\"Jo\"}}]}\n\ndata: {\"choices\":[{\"delta\":{\"content\":\", hned.\",\"tool_calls\":[{\"index\":0,"
                    + "\"function\":{\"name\":\"open_application\",\"arguments\":\"{\\\"name\\\":\"}}]}}]}\n\ndata: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,"
                    + "\"function\":{\"arguments\":\"\\\"Discord\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\ndata: [DONE]\n\n").getBytes(java.nio.charset.StandardCharsets.UTF_8);
            x.sendResponseHeaders(ok ? 200 : 401, ok ? out.length : -1);
            if (ok) x.getResponseBody().write(out);
            x.close();
        });
        api.setExecutor(java.util.concurrent.Executors.newCachedThreadPool(r -> { Thread t = new Thread(r); t.setDaemon(true); return t; }));
        api.start();
        OpenAiProvider nvidia = new OpenAiProvider("http://127.0.0.1:" + api.getAddress().getPort(), "http://127.0.0.1:" + api.getAddress().getPort() + "/google", new Script());
        var discord = new ToolCallRequest("open_application", new ObjectMapper().readTree("{\"name\":\"Discord\"}"));
        ChatRequest talk = new ChatRequest("m", List.of(ChatMessage.user("Otevři Discord"), ChatMessage.assistantToolCalls("", List.of(discord, discord)),
                ChatMessage.toolResult("open_application", "a"), ChatMessage.toolResult("open_application", "b")), List.of(), 0.7, 0, false);
        nvidia.setKey("spatny");
        String refusal = "";
        try { nvidia.streamChat(talk, d -> { }, new CancellationToken()); } catch (cz.aira.ai.api.AiProviderException e) { refusal = e.getMessage(); }
        check(refusal.contains("nepřijala klíč"), "NVIDIA: špatný klíč srozumitelně");
        nvidia.setKey("dobry");
        ChatResult got = nvidia.streamChat(talk, d -> { }, new CancellationToken());
        check(got.text().equals("Jo, hned.") && got.toolCalls().equals(List.of(discord)), "NVIDIA: text i nástroj složené ze streamu");
        var wire = new ObjectMapper().readTree(bodies.get(1)).path("messages");
        check(!wire.at("/2/tool_call_id").asText().isEmpty() && wire.at("/2/tool_call_id").equals(wire.at("/1/tool_calls/0/id"))
                && wire.at("/3/tool_call_id").equals(wire.at("/1/tool_calls/1/id")), "NVIDIA: výsledek patří ke svému volání");
        check("rychly".equals(nvidia.pick(List.of("pomaly", "rychly"), List.of()).model()), "NVIDIA: vybere model, který odpoví první");
        nvidia.setKey("spatny");
        check(nvidia.pick(List.of("rychly"), List.of()).refused(), "NVIDIA: výběr pozná špatný klíč");
        // ---- drawing: whole shapes only, each once, nothing but shapes; the picture counts when the paper lies there
        List<String> sketched = new CopyOnWriteArrayList<>();
        api.createContext("/paper/chat/completions", x -> {
            sketched.add(new String(x.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            StringBuilder out = new StringBuilder();
            for (String part : sketched.size() > 1 ? List.of("I can not draw") : List.of("PLAN: head\n<circle cx='2' ", "cy='3' r='4'/>\n<script src='x'/><circle cx='2' cy='3' r='4'/>", "<line x1='1' x2='2'/><path d='M")) {
                var event = new ObjectMapper().createObjectNode();
                event.putArray("choices").addObject().putObject("delta").put("content", part);
                out.append("data: ").append(event.toString()).append("\n\n");
            }
            byte[] all = out.append("data: [DONE]\n\n").toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
            x.sendResponseHeaders(200, all.length);
            x.getResponseBody().write(all);
            x.close();
        });
        OpenAiProvider painter = new OpenAiProvider("", "http://127.0.0.1:" + api.getAddress().getPort() + "/paper", new Script());
        painter.setKey("dobry");
        List<String> drawn = new CopyOnWriteArrayList<>();
        Drawing[] drawing = new Drawing[1];
        var drawEnd = new java.util.concurrent.CountDownLatch(1);
        drawing[0] = new Drawing(painter, () -> "gemini-x", () -> "silver hair", m -> {
            if (m.get("type").equals("draw.end")) { drawEnd.countDown(); return true; }
            if (m.get("type").equals("draw.shape") && drawn.isEmpty()) drawing[0].opened(true);
            if (m.get("type").equals("draw.shape")) drawn.add((String) m.get("svg"));
            return true;
        });
        var cat = new ObjectMapper().readTree("{\"what\":\"a cat\"}");
        check(drawing[0].execute(cat, new CancellationToken()).success() && drawEnd.await(5, java.util.concurrent.TimeUnit.SECONDS)
                && drawn.equals(List.of("<circle cx='2' cy='3' r='4'/>", "<line x1='1' x2='2'/>")), "kreslení: celé tvary, každý jednou: " + drawn);
        check(sketched.get(0).contains("coloured pencils"), "kreslení: obrázek má pastelky");
        drawing[0].execute(new ObjectMapper().readTree("{\"what\":\"only brush strokes, a bird\"}"), new CancellationToken());
        check(sketched.stream().anyMatch(t -> t.contains("black ink") && !t.contains("coloured pencils")), "kreslení: jen tahy mají vlastní zadání");
        check(sketched.get(0).contains("\"max_tokens\":5000") && sketched.get(0).contains("a cat"), "kreslení: zadání a dost místa na odpověď");
        check(Utterances.asksToDraw("Draw me a cat") && Utterances.asksToDraw("Nakresli mi kočku") && Utterances.asksToDraw("And another one, please") && Utterances.asksToDraw("namaluj dům")
                && !Utterances.asksToDraw("What did you have for breakfast?") && !Utterances.asksToDraw("Withdraw the money") && !Utterances.asksToDraw("Jak se máš?"), "kreslení: jen když o to jde");
        check(Utterances.drawThis("Hey Aira, can you draw a house by a lake?") && Utterances.drawThis("Prosím tě, nakresli mi draka.") && !Utterances.drawThis("Draw it again") && !Utterances.drawThis("Did you draw that cat?")
                && Utterances.commandedActions("Draw yourself dancing").isEmpty() && AgentPlan.forUtterance("Draw me a cat", java.util.Set.of("draw"), new java.util.Random(1)).calls().get(0).name().equals("draw"), "kreslení: jasný povel hned");
        check(!drawing[0].execute(cat, new CancellationToken()).success(), "kreslení: bez obrázku netvrdí, že kreslí");
        // ---- her signature is writing, never a picture (the sentences are the ones she drew herself at, 2027-01-01)
        for (String s : List.of("Ale můžeš teďkonc udělat svůj podpis?", "Já potřebuju udělat ten tvůj podpis.", "Ahoj, ještě potřebujem dodělat ten podpis.", "Podepiš se mi.", "Můžeš se podepsat?", "Nakresli mi svůj podpis", "Draw your signature", "Can you sign your name?"))
            check(Utterances.signs(s) && Utterances.asksToHandwrite(s) && !Utterances.drawThis(s) && !Utterances.asksToDraw(s)
                    && AgentPlan.forUtterance(s, java.util.Set.of("draw", "handwrite"), new java.util.Random(1)).calls().get(0).name().equals("handwrite"), "podpis: " + s);
        for (String s : List.of("Nakresli mi kočku", "Přidej podpis do mailu", "Napiš do smlouvy můj podpis", "Co znamená podpis?", "That is a good sign")) check(!Utterances.signs(s), "není podpis: " + s);
        for (String s : List.of("A handwritten signature 'Aira' in elegant cursive", "signature of Aira", "Podpis")) check(!drawing[0].execute(new ObjectMapper().createObjectNode().put("what", s), new CancellationToken()).success(), "podpis se nekreslí: " + s);
        List<String> written = new CopyOnWriteArrayList<>();
        Drawing[] sheet = new Drawing[1];
        sheet[0] = new Drawing(painter, () -> "gemini-x", () -> "", m -> { written.add(m.get("type") + ":" + m.getOrDefault("text", "")); if (m.get("type").equals("draw.write")) sheet[0].opened(true); return true; });
        check(sheet[0].new Writing().execute(new ObjectMapper().readTree("{\"text\":\"Aira\"}"), new CancellationToken()).success() && written.equals(List.of("draw:", "draw.write:Aira", "draw.end:")), "psaní rukou: " + written);
        check(!sheet[0].new Writing().execute(new ObjectMapper().createObjectNode().put("text", "a".repeat(121)), new CancellationToken()).success(), "psaní rukou: dlouhý text odmítne");

        // ---- Gemini: signed tool calls go back signed, unsigned ones with the documented stand-in, bad key is a 400
        List<String> google = new CopyOnWriteArrayList<>();
        api.createContext("/google/chat/completions", x -> {
            google.add(new String(x.getRequestBody().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
            boolean ok = "Bearer dobry".equals(x.getRequestHeaders().getFirst("Authorization"));
            byte[] out = (ok ? "data: {\"choices\":[{\"delta\":{\"tool_calls\":[{\"index\":0,\"id\":\"a\",\"extra_content\":{\"google\":{\"thought_signature\":\"podpis\"}},"
                    + "\"function\":{\"name\":\"open_application\",\"arguments\":\"{\\\"name\\\":\\\"Steam\\\"}\"}},{\"index\":0,\"id\":\"b\","
                    + "\"function\":{\"name\":\"open_application\",\"arguments\":\"{\\\"name\\\":\\\"Discord\\\"}\"}}]},\"finish_reason\":\"tool_calls\"}]}\n\n"
                    : "[{\"error\":{\"code\":400,\"message\":\"Please pass a valid API key\"}}]").getBytes(java.nio.charset.StandardCharsets.UTF_8);
            x.sendResponseHeaders(ok ? 200 : 400, out.length);
            x.getResponseBody().write(out);
            x.close();
        });
        check(nvidia.pick(List.of("gemini-x"), List.of()).refused(), "Gemini: výběr pozná špatný klíč");
        nvidia.setKey("dobry");
        var two = nvidia.streamChat(new ChatRequest("gemini-x", List.of(ChatMessage.user("a")), List.of(), 0.7, 0, false), d -> { }, new CancellationToken()).toolCalls();
        check(two.size() == 2 && two.get(1).equals(discord), "Gemini: dvě volání se stejným číslem se neslijí");
        nvidia.streamChat(new ChatRequest("gemini-x", List.of(ChatMessage.user("a"), ChatMessage.assistantToolCalls("", two), ChatMessage.toolResult("open_application", "a"),
                ChatMessage.toolResult("open_application", "b"), ChatMessage.assistantToolCalls("", List.of(discord))), List.of(), 0.7, 0, false), d -> { }, new CancellationToken());
        var signed = new ObjectMapper().readTree(google.get(google.size() - 1));
        String at = "/extra_content/google/thought_signature";
        check(signed.at("/messages/1/tool_calls/0" + at).asText().equals("podpis") && signed.at("/messages/1/tool_calls/1" + at).isMissingNode()
                && signed.at("/messages/4/tool_calls/0" + at).asText().startsWith("skip_") && !signed.has("chat_template_kwargs"), "Gemini: podpisy volání se vracejí");
        api.stop(0);
        var none = nvidia.pick(List.of("rychly"), List.of());
        check(none.model() == null && !none.refused(), "NVIDIA: výběr pozná, že nikdo neodpovídá");

        for (String s : List.of("Otevři mi Discord.", "Zapiš mi úkol, zítra zavolat mámě.", "Co mám dneska v úkolech?", "Přepni v OBS na scénu dvě.")) {
            check(Utterances.asksForDesktop(s), "úkon v počítači: " + s);
        }
        check(!Utterances.asksForDesktop("Dneska jsem měl otevřený den a hodně úkolů."), "není úkon: vyprávění");

        // ---- attention: her name wakes her, then no name is needed until it has been quiet
        long[] now = {0};
        List<Boolean> changes = new CopyOnWriteArrayList<>();
        Attention attention = new Attention(() -> now[0], changes::add);
        check(!attention.accepts("Ten koš je hrozně drahý.") && changes.isEmpty(), "pozornost: cizí řeč pustí mimo");
        check(!attention.accepts("Pustíš to na Eiru v pátek?") && !attention.accepts("Jirko, pojď sem."), "pozornost: podobná slova ji nevzbudí");
        for (String s : List.of("Airo!", "Hej, Airo, kolik je hodin?", "Co myslíš, Ajro?", "Ahoj, Jero, jsem doma.")) {
            attention.sleep();
            check(attention.accepts(s) && attention.awake(), "pozornost: vzbudí ji " + s);
        }
        check(Attention.named("Ahoj Airo, jsi tu?") && !Attention.named("Je dost přesnej."), "pozornost: jméno samo pro Gemini Live");
        now[0] += Attention.AWAKE_MS - 10_000;
        check(attention.accepts("A jaké bude zítra počasí?"), "pozornost: pak bez oslovení");
        now[0] += Attention.AWAKE_MS - 5_000;
        attention.tick(true);
        now[0] += Attention.AWAKE_MS - 5_000;
        attention.tick(false);
        check(attention.awake(), "pozornost: ticho se počítá od konce její řeči");
        attention.userStarts();
        now[0] += 6_000;
        attention.tick(false);
        check(!attention.awake() && attention.accepts("Dlouhá věta začatá včas."), "pozornost: rozmluvenou větu nezahodí");
        check(attention.accepts("Díky, to je všechno.") && !attention.awake(), "pozornost: rozloučení ji uspí");
        check(!attention.accepts("Pojď na oběd."), "pozornost: po rozloučení zase čeká na jméno");

        // ---- utterances
        for (String s : List.of("Přestaň mluvit.", "Ticho!", "stop", "AIRO, buď zticha prosím", "Už dost.", "Počkej.")) {
            check(Utterances.isStopCommand(s), "povel k zastavení: " + s);
        }
        for (String s : List.of("Stop, co je to za píseň?", "Přestaň mluvit o počasí a řekni mi vtip.", "Ticho před bouří je jaké?")) {
            check(!Utterances.isStopCommand(s), "není povel: " + s);
        }
        for (String s : List.of("Chtěl bych vědět, jestli", "Řekni mi něco o", "Zajímalo by mě,", "A taky...", "Pověz mi, a")) {
            check(Utterances.looksUnfinished(s), "nedokončené: " + s);
        }
        for (String s : List.of("Jak se máš?", "Zatanči mi.", "Udělej to.", "Řekni mi vtip")) {
            check(!Utterances.looksUnfinished(s), "dokončené: " + s);
        }

        check(!Utterances.needsTools("Zatanči mi.") && Utterances.needsTools("Jaké je dnes počasí v Brně?")
                && Utterances.needsTools("Vytvoř mi soubor nakup.txt") && !Utterances.needsTools("Jak se dneska máš?")
                && !Utterances.needsTools("Kolik je dvakrát sedm?"), "rozpoznání žádosti o nástroj/akci");
        check(Utterances.needsTools("Chtěla bych vědět, jestli zítra v Praze bude pršet."), "dotaz na počasí bez slova počasí");
        check(Utterances.asksForAction("Zatanči mi.", "dance") && Utterances.asksForAction("Sedni si.", "sit_down")
                && !Utterances.asksForAction("Udělej salto dozadu.", "stretch"), "akce ze značky jen na žádost uživatele");
        check("sit_down".equals(AvatarBridge.claimedAction("Jasně, sednu si.")) && "sit_down".equals(AvatarBridge.claimedAction("Tak, sedím.", a -> a.equals("sit_down")))
                && AvatarBridge.claimedAction("Jsem tady na obrazovce, tančím, sedím si, bavím se s tebou.", a -> false) == null
                && "dance".equals(AvatarBridge.claimedAction("Tak se dívej, zatančím ti!"))
                && "dance".equals(AvatarBridge.claimedAction("Tancuji ti hadím tanec a pak se usměji."))
                && AvatarBridge.claimedAction("Můžu si sednout, jestli chceš.") == null && AvatarBridge.claimedAction("Mám si sednout?") == null
                && AvatarBridge.claimedAction("Tohle neumím, ale klidně zatančím.") == null, "oznámený pohyb poznán, nabídka a otázka ne");
        check(ConversationEngine.pseudoToolCalls("Jasně, podívám se! [[web_search query=\"zajímavé fakta o vesmíru\"]]").toString()
                .contains("zajímavé fakta o vesmíru"), "nástroj napsaný jako text se provede: "
                + ConversationEngine.pseudoToolCalls("Jasně! [[web_search query=\"zajímavé fakta o vesmíru\"]]"));
        check(ConversationEngine.pseudoToolCalls("Pojďme to najít. [[web_search]] počasí v Brně zítra.", "Jaké bude počasí?").toString().contains("počasí v Brně zítra")
                && ConversationEngine.pseudoToolCalls("Hledám. [[web_search]]", "Jaké bude zítra počasí v Brně?").toString().contains("zítra počasí v Brně"),
                "zápis nástroje bez dotazu: " + ConversationEngine.pseudoToolCalls("Hledám. [[web_search]]", "Jaké bude zítra počasí v Brně?"));
        check(ConversationEngine.searchQuery("Jojo, to je nápad. Hledám něco divného v přírodě nebo vesmíru.", "Najdi mi něco zajímavého.")
                .equals("něco divného v přírodě nebo vesmíru") && ConversationEngine.searchQuery("Hledám to teď.", "Jaké bude počasí v Brně?")
                .equals("Jaké bude počasí v Brně?")
                && ConversationEngine.searchQuery("Výsledky jsou samé tipy na výlety. Zkusím najít zajímavost o zvířatech nebo vědě.", "x")
                .equals("zajímavost o zvířatech nebo vědě"), "dotaz pro hledání, které slíbila: "
                + ConversationEngine.searchQuery("Jojo, to je nápad. Hledám něco divného v přírodě nebo vesmíru.", "x"));
        {
            java.util.Set<String> all = java.util.Set.of("web_search", "web_read", "music_play", "music_stop", AvatarBridge.TOOL);
            java.util.Random rnd = new java.util.Random(1);
            java.util.function.Function<String, String> plan = t -> {
                AgentPlan.Plan p = AgentPlan.forUtterance(t, all, rnd);
                return p == null ? "-" : p.calls().get(0).name() + " " + p.calls().get(0).arguments() + (p.readTop() ? " +read" : "");
            };
            String[][] cases = {
                    {"Najdi mi nějakou hudbu.", "music_play {\"style\":\"chillout\"}"},
                    {"Pusť mi něco na pozadí.", "music_play {\"style\":\"chillout\"}"},
                    {"Máš ráda hudbu?", "-"},
                    {"Vypni hudbu.", "-"},
                    {"Ahoj, jak se máš?", "-"},
                    {"Otevři stránku https://cs.wikipedia.org/wiki/Olomouc a řekni mi, kolik má obyvatel.", "web_read {\"url\":\"https://cs.wikipedia.org/wiki/Olomouc\"}"},
                    {"Najdi mi recept na svíčkovou, prosím.", "web_search {\"query\":\"recept na svíčkovou\"}"},
                    {"Jaké bude zítra počasí v Brně?", "web_search {\"query\":\"Jaké bude zítra počasí v Brně?\"}"},
                    {"Řekni mi něco zajímavého o vesmíru.", "web_search {\"query\":\"zajímavosti vesmíru\"} +read"},
            };
            StringBuilder bad = new StringBuilder();
            for (String[] c : cases) if (!plan.apply(c[0]).equals(c[1])) bad.append("\n   ").append(c[0]).append(" -> ").append(plan.apply(c[0]));
            String open = plan.apply("Najdi mi něco zajímavého.");
            if (!open.startsWith("web_search {\"query\":\"zajímavosti ") || !open.endsWith("+read")) bad.append("\n   zajímavé -> ").append(open);
            java.util.Set<String> surprises = new java.util.TreeSet<>();
            for (int i = 0; i < 40; i++) surprises.add(plan.apply("Překvap mě.").split(" ")[0]);
            if (!surprises.equals(java.util.Set.of(AvatarBridge.TOOL, "music_play", "web_search"))) bad.append("\n   překvap -> ").append(surprises);
            check(bad.length() == 0, "plán jádra pro jasné úkoly" + bad);
        }
        check(SpeechTrace.words("Jasně! [[web_search query=\"vesmír\"]]").equals(List.of("jasně")), "zápis nástroje se nepočítá do slov");

        check(Utterances.asksForMusic("Najdi mi nějakou hudbu.") && Utterances.asksForMusic("Pusť mi něco na pozadí.")
                && Utterances.asksForTool("Najdi mi nějakou hudbu.") && !Utterances.asksForSearch("Najdi mi nějakou hudbu.")
                && !Utterances.asksForMusic("Kolik je hodin?") && Utterances.musicStyle("pusť mi nějaký jazz").equals("jazz")
                && Utterances.musicStyle("Najdi mi nějakou hudbu.").equals("chillout"), "hudební požadavek a výchozí styl");

        check(ConversationEngine.MUSIC_PROMISE.matcher("Pustila jsem si něco v žánru chillout pro relaxaci.").find()
                && !ConversationEngine.MUSIC_PROMISE.matcher("Máš ráda hudbu?").find() && Feminine.fix("Mám rád jazz.").equals("Mám ráda jazz.")
                && Feminine.fix("Máš rád jazz?").equals("Máš rád jazz?") && Feminine.fix("Mám to rád, když hraje.").equals("Mám to ráda, když hraje.")
                && ConversationEngine.FILLER_QUESTION.matcher("Co sis přála?").find(), "slib hudby a mám ráda");

        check(Utterances.asksForMusicStop("Vypni hudbu.") && Utterances.asksForMusicStop("Vypni to.") && !Utterances.asksForMusic("Vypni hudbu.")
                && !Utterances.asksForMusicStop("Pusť mi něco na pozadí."), "zastavení hudby není žádost o hudbu");

        check("dance".equals(AvatarBridge.claimedAction("Zatančila jsem si krátký hadí tanec – líbilo se ti to?"))
                && AvatarBridge.claimedAction("Mám si zatančit, chceš?") == null, "oznámení před otázkou v téže větě");

        // ---- chunker
        String longSentence = "Dnes ráno bylo v Praze zataženo a mlhavo, odpoledne se ale vyjasnilo, teploty vystoupaly až na "
                + "osmnáct stupňů a večer se očekává slabý vítr ze severozápadu, který přinese ochlazení.";
        List<String> parts = SpeechChunker.split(longSentence);
        check(parts.stream().allMatch(p -> p.length() <= SpeechChunker.MAX_CHARS) && parts.size() >= 2,
                "dlouhá věta rozdělena: " + parts.size() + " části, max " + parts.stream().mapToInt(String::length).max().orElse(0));
        check(String.join(" ", parts).equals(longSentence), "dělení nic neztratí");
        check(SpeechChunker.split("Krátká věta.").size() == 1, "krátká věta zůstane celá");
        List<String> dash = SpeechChunker.split("Začínáme tím, že si nejdřív v klidu připravíme kvásek z mouky a vody – obvykle smícháme "
                + "polovinu včerejšího těsta s novou moukou.");
        check(String.join(" ", dash).equals("Začínáme tím, že si nejdřív v klidu připravíme kvásek z mouky a vody – obvykle smícháme "
                + "polovinu včerejšího těsta s novou moukou."), "dělení u pomlčky nic neztratí: " + dash);
        check(SpeechChunker.split("Super! Povedlo se! Děkuju ti moc za pomoc. Dnes jsme toho stihli opravdu hodně.").equals(List.of(
                "Super! Povedlo se! Děkuju ti moc za pomoc.", "Dnes jsme toho stihli opravdu hodně.")), "věty zvlášť, krátké připojené k další");
        check(TtsText.forCzechVoice("Super! Povedlo se! Děkuju ti moc za pomoc.").equals("Super, Povedlo se, Děkuju ti moc za pomoc."),
                "hlas dostane jednu větu: " + TtsText.forCzechVoice("Super! Povedlo se! Děkuju ti moc za pomoc."));
        check(SpeechChunker.split("Přijď např. v 5. hodin, tj. ráno. Hotovo, jdeme na to.").equals(List.of("Přijď např. v 5. hodin, tj. ráno.", "Hotovo, jdeme na to.")),
                "zkratky a řadové číslovky větu neukončí: " + SpeechChunker.split("Přijď např. v 5. hodin, tj. ráno. Hotovo, jdeme na to."));

        // ---- text for the Czech voice
        check(TtsText.forCzechVoice("Stojí to asi 250 000 korun, tedy 10 % platu.").equals("Stojí to asi dvě stě padesát tisíc korun, tedy deset procent platu."),
                "čísla slovy: " + TtsText.forCzechVoice("Stojí to asi 250 000 korun, tedy 10 % platu."));
        check(TtsText.forCzechVoice("Rok 2026, v 14:30, cena 40,22 Kč.").equals("Rok dva tisíce dvacet šest, v čtrnáct třicet, cena čtyřicet celých dvacet dva korun."),
                "rok, čas, desetinné: " + TtsText.forCzechVoice("Rok 2026, v 14:30, cena 40,22 Kč."));
        check(TtsText.forCzechVoice("Listy jsou zelené – kvůli chlorofylu „zelenému“.").equals("Listy jsou zelené, kvůli chlorofylu zelenému."),
                "pomlčka a uvozovky: " + TtsText.forCzechVoice("Listy jsou zelené – kvůli chlorofylu „zelenému“."));
        check(TtsText.forCzechVoice("Je až 100 000krát jasnější.").equals("Je až sto tisíckrát jasnější."), "číslo s příponou: " + TtsText.forCzechVoice("Je až 100 000krát jasnější."));
        check(TtsText.forCzechVoice("Stojí od cca 420 tisíc Kč, např. Dacia.").equals("Stojí od cirka čtyři sta dvacet tisíc korun, například Dacia."),
                "zkratky pro hlas: " + TtsText.forCzechVoice("Stojí od cca 420 tisíc Kč, např. Dacia."));
        check(ConversationEngine.PROMISE.matcher("Dobrá, tvořím ti nákupní seznam!").find() && !ConversationEngine.PROMISE.matcher("Čtrnáct.").find(),
                "slib bez nástroje se pozná");
        check(TtsText.forCzechVoice("Auta jako Volkswagen ID.3 či BMW iX.").equals("Auta jako Volkswagen ID tři či BMW iX."),
                "tečka uvnitř názvu: " + TtsText.forCzechVoice("Auta jako Volkswagen ID.3 či BMW iX."));
        check(Utterances.asksForTool("Vytvoř mi v pracovní složce soubor nakup.txt se seznamem.") && Utterances.asksForTool("A kolik to vlastně stojí?")
                && Utterances.asksForTool("Jaké jsou dnes hlavní zprávy v Česku?") && !Utterances.asksForTool("Řekni mi něco zajímavého.")
                && !Utterances.asksForTool("Zatanči mi."), "jasná žádost o nástroj");
        check(TtsText.forCzechVoice("Hahahaha, to je dobré.").equals("haha, to je dobré."), "dlouhý smích zkrácen: " + TtsText.forCzechVoice("Hahahaha, to je dobré."));
        check(Feminine.fix("Řekl jsem to.").equals("Řekla jsem to.") && Feminine.fix("Mluvil jsem s ním. Našel jsem to. Rád bych šel ven, byl bych sám. Jsem to udělal včera.")
                .equals("Mluvila jsem s ním. Našla jsem to. Ráda bych šla ven, byla bych sama. Jsem to udělala včera."),
                "ženský rod: " + Feminine.fix("Mluvil jsem s ním. Našel jsem to. Rád bych šel ven, byl bych sám. Jsem to udělal včera."));
        check(Feminine.fix("Co bys rád věděl? Byl jsi tam? Petr je rád. Můj cíl jsem splnila. Udělala jsem to.")
                .equals("Co bys rád věděl? Byl jsi tam? Petr je rád. Můj cíl jsem splnila. Udělala jsem to."), "druhá a třetí osoba beze změny");
        check(java.util.stream.Stream.of("Zatanči.", "Začni tančit.", "Pojď si zatancovat.", "Zatancuj mi.", "Rozjeď nějaký tanec.",
                "Ahoj, a můžeš mi zatancovat?", "Abych tam zkusil toho haďáka.", "Rozjet nějaký tanec.").allMatch(t -> Utterances.commandedActions(t).contains("dance"))
                && Utterances.commandedActions("Neumíš tančit, že?").isEmpty() && Utterances.danceVariant("zkus toho haďáka").equals("dance_snake")
                && Utterances.commandedActions("Přestaň tancovat.").isEmpty() && Utterances.commandedActions("Zkus sambu.").equals(List.of("dance")) && Utterances.danceVariant("Zatanči jako idol.").equals("dance_idol") && Utterances.danceVariant("Zatancuj disko.").equals("dance_disco") && Utterances.danceVariant("Zatanči jako hvězda.").equals("dance_star") && Utterances.danceVariant("Zkus sambu.").equals("dance_samba")
                && Utterances.commandedActions("Ukaž mi bláznivý tanec.").equals(List.of("dance")) && Utterances.asksForAction("Ukaž mi bláznivý tanec.", "dance_silly")
                && Utterances.danceVariant("Zatanči.").equals("dance"), "přirozené pokyny k tanci a výběr tance");
        for (String[] c : new String[][]{{"Lie down.", "[lie_down]"}, {"Can you lay down on your side?", "[lie_down]"}, {"Lehni si.", "[lie_down]"}, {"Lie on your tummy.", "[lie_on_tummy]"}, {"Lehni si na bříško.", "[lie_on_tummy]"},
                {"Hug your knees.", "[hug_knees]"}, {"Sedni si na zem.", "[hug_knees]"}, {"Klekni si.", "[kneel]"}, {"Kneel down please.", "[kneel]"}, {"Sedni si.", "[sit_down]"}, {"Don't lie to me.", "[]"}, {"My knees hurt.", "[]"}})
            check(Utterances.commandedActions(c[0]).toString().equals(c[1]), "póza: " + c[0] + " -> " + Utterances.commandedActions(c[0]));
        for (String[] c : new String[][]{{"So I'll lie down.", "lie_down"}, {"Tak si lehnu si na bříško.", "lie_on_tummy"}, {"I'll lie on my tummy.", "lie_on_tummy"}, {"Let me hug my knees.", "hug_knees"}, {"Kleknu si.", "kneel"}, {"Should I lie down?", "null"}, {"I won't lie to you.", "null"}})
            check(String.valueOf(AvatarBridge.claimedAction(c[0])).equals(c[1]), "tvrzení o póze: " + c[0] + " -> " + AvatarBridge.claimedAction(c[0]));
        // Movements added 2026-12-29.
        for (String[] c : new String[][]{{"Sedni si do tureckého sedu.", "[sit_crossed]"}, {"Sit down cross-legged.", "[sit_crossed]"}, {"Obejmi si koleno.", "[sit_one_knee]"}, {"Opři se dozadu.", "[sit_back]"}, {"Opři se o zeď.", "[lean_wall]"},
                {"Lean against the wall.", "[lean_wall]"}, {"Dupni si!", "[stomp]"}, {"Stomp your foot.", "[stomp]"}, {"Vytáhni si bloček.", "[write_notes]"}, {"Take out your notepad.", "[write_notes]"}, {"Piš na notebooku.", "[type_laptop]"},
                {"Přečti si knížku.", "[read_book]"}, {"Zahroz mi prstem.", "[disapprove]"}, {"Sedni si na okno.", "[sit_window]"}, {"Touch your toes and then shrug.", "[touch_toes, shrug]"}, {"Put on your headphones.", "[headphones]"}, {"Nasaď si sluchátka.", "[headphones]"}, {"Zasměj se.", "[laugh_belly]"}, {"Laugh for me.", "[laugh_belly]"}, {"Udělej kočičku.", "[cat_paws]"}, {"Be a cat!", "[cat_paws]"}, {"Zaraduj se!", "[excited]"}, {"Act excited.", "[excited]"}, {"Dřepni si.", "[squat]"}, {"Squat down.", "[squat]"}, {"Pohlaď si kočičku.", "[pet_cat]"}, {"Pet the cat.", "[pet_cat]"}, {"Zamávej pořádně!", "[wave_big]"}, {"Give me a big wave.", "[wave_big]"}, {"Popros hezky.", "[plead]"}, {"Beg me!", "[plead]"}, {"Rozplač se.", "[cry]"}, {"Cry for me.", "[cry]"}, {"Zapózuj mi.", "[idol_pose]"}, {"Udělej nějakou pózu.", "[idol_pose]"}, {"Strike a pose!", "[idol_pose]"}, {"Ukaž mi srdíčko.", "[heart_hands]"}, {"Make a heart with your hands.", "[heart_hands]"}, {"Zaboxuj si.", "[punch]"}, {"Throw a punch.", "[punch]"}, {"Udělej vysoký kop.", "[high_kick]"}, {"Do a high kick.", "[high_kick]"}, {"Vydýchej se.", "[out_of_breath]"}, {"Catch your breath.", "[out_of_breath]"}, {"Vyskoč vysoko!", "[jump_high]"}, {"Jump high!", "[jump_high]"}, {"Styď se.", "[shy_foot]"}, {"Act shy.", "[shy_foot]"}, {"Zakopni.", "[trip]"}, {"Trip over something.", "[trip]"}, {"Koukni, jestli se nikdo nedívá.", "[check_around]"}, {"Check if anyone is watching.", "[check_around]"}, {"Předkloň se.", "[stretch_floor]"}, {"Touch the floor.", "[stretch_floor]"}, {"Projdi se jako modelka.", "[walk_model]"}, {"Walk like a model.", "[walk_model]"}, {"Projdi se vesele.", "[walk_happy]"}, {"Walk happily.", "[walk_happy]"}, {"Projdi se stydlivě.", "[walk_shy]"}, {"Walk shyly.", "[walk_shy]"}, {"Běž roztomile.", "[walk_run_cute]"}, {"Run cutely.", "[walk_run_cute]"}, {"Proběhni se.", "[walk_run]"}, {"Run across the screen.", "[walk_run]"}, {"Poskakuj.", "[walk_skip]"}, {"Skip across the screen.", "[walk_skip]"}, {"Run to the right.", "[walk_right]"}, {"Běž doleva.", "[walk_left]"}, {"Udělej roztomilou pózu.", "[poke_cheeks]"}, {"Dej si prsty na tváře.", "[poke_cheeks]"}, {"Make a cute face for me.", "[poke_cheeks]"}, {"Be cute!", "[poke_cheeks]"}, {"Přikývni.", "[nod]"}, {"Zavrť hlavou.", "[shake_head]"}, {"Shrug for me.", "[shrug]"}, {"Pokrč rameny.", "[shrug]"}, {"Protáhni si krk.", "[stretch_neck]"}, {"Stretch your back.", "[stretch_back]"}, {"Zívni si.", "[yawn]"}, {"Uprav si vlasy.", "[fix_hair]"}, {"Rozhlédni se.", "[look_around]"}, {"Lekni se!", "[startle]"}, {"Zatvař se smutně.", "[face_sad]"}, {"Make a sad face.", "[face_sad]"}, {"Zamrač se.", "[face_angry]"}, {"Look up.", "[look_up]"}, {"Přehoď si nohu přes nohu.", "[legs_cross]"}, {"Vezmi si lupu.", "[look_closely]"}, {"Zakruž hlavou.", "[roll_head]"}, {"Stoupni si na špičky.", "[tiptoe]"}, {"Ať vylezeš na to okno.", "[sit_window]"}, {"Můžeš vylézt na to okno?", "[sit_window]"}, {"Slez dolů z toho okna.", "[get_down]"}, {"Get down from there!", "[get_down]"}, {"Zamávej mi.", "[wave]"}, {"Běž doprostřed.", "[walk_middle]"}, {"Usměj se.", "[face_smile]"}, {"Kopej nohama.", "[legs_kick]"}, {"Get down on your knees.", "[kneel]"}, {"Vyskoč na to okno!", "[sit_window]"}, {"Can you sit on the window?", "[sit_window]"}, {"Vykoukni na mě obří!", "[giant]"}, {"Buď obrovská.", "[giant]"}, {"Become a giant!", "[giant]"},
                {"Obejmi mě.", "[hug]"}, {"Give me a hug.", "[hug]"}, {"Dej mu facku.", "[slap]"}, {"Slap the air.", "[slap]"}, {"Ukaž rukou do strany.", "[present]"}, {"Gesture to the side.", "[present]"}, {"Plácni si!", "[high_five]"}, {"Give me a high five!", "[high_five]"}, {"Dej mi pětku.", "[high_five]"}, {"Buď dojatá.", "[touched]"}, {"Put your hand on your heart.", "[touched]"}, {"Třes se zimou.", "[shiver]"}, {"Act cold.", "[shiver]"}, {"Povzbuď mě!", "[go_for_it]"}, {"Cheer me on!", "[go_for_it]"}, {"Uhni ráně!", "[dodge]"}, {"Dodge!", "[dodge]"}, {"Kryj si hlavu!", "[ouch]"}, {"Cover your head!", "[ouch]"}, {"Zavaž si tkaničku.", "[tie_shoe]"}, {"Tie your shoe.", "[tie_shoe]"}, {"Dej si ruku k uchu.", "[cup_ear]"}, {"Cup your ear.", "[cup_ear]"}, {"Pochoduj!", "[march]"}, {"March on the spot.", "[march]"}, {"Přistaň jako superhrdinka!", "[hero_landing]"}, {"Do a superhero landing.", "[hero_landing]"}, {"Vznes se.", "[hover]"}, {"Float in the air.", "[hover]"}, {"Zakouzli mi něco.", "[cast_spell]"}, {"Cast a spell!", "[cast_spell]"}, {"Rozplývej se blahem.", "[giddy]"}, {"Act giddy.", "[giddy]"}, {"Kýchni si.", "[sneeze]"}, {"Sneeze!", "[sneeze]"}, {"Ukaž dvě véčka.", "[double_peace]"}, {"Show me two peace signs.", "[double_peace]"}, {"Ukaž palec nahoru.", "[thumbs_up]"}, {"Give me a thumbs up.", "[thumbs_up]"}, {"Dej si prst na pusu.", "[shush]"}, {"Put a finger on your lips.", "[shush]"}, {"Dej si ruce v bok.", "[proud]"}, {"Stand proudly.", "[proud]"}, {"Ovívej se.", "[feel_hot]"}, {"Fan yourself.", "[feel_hot]"}, {"Tvař se ospale.", "[doze_off]"}, {"Act sleepy.", "[doze_off]"}, {"Zazpívej mi něco.", "[sing]"}, {"Sing for me.", "[sing]"}, {"Dej mi dárek.", "[give_gift]"}, {"Give me a present.", "[give_gift]"}, {"Zahřej si ruce.", "[warm_hands]"}, {"Warm your hands.", "[warm_hands]"}, {"Dej mi pokoj.", "[]"}, {"Shh.", "[]"}, {"Buď ticho.", "[]"}, {"It is cold outside.", "[]"}, {"I need a present for my mom.", "[]"}, {"Zpívá ta písnička dobře?", "[]"}, {"Palec mě bolí.", "[]"}, {"Obejmi si koleno.", "[sit_one_knee]"},
                {"Otevři okno.", "[]"}, {"Mám obrovský hlad.", "[]"}, {"Get me a huge pizza.", "[]"}, {"Skoč.", "[hop]"}, {"Poškrábej se na hlavě.", "[scratch_head]"}, {"Podívej se doleva a doprava.", "[look_sides]"}, {"Probuď se!", "[wake_up]"},
                {"Napiš mi básničku.", "[]"}, {"Write me a poem.", "[]"}, {"Podívej se na obrazovku.", "[]"}, {"Press the button on the page.", "[]"}, {"Open my notebook app.", "[]"}, {"Opři se do toho.", "[]"}})
            check(Utterances.commandedActions(c[0]).toString().equals(c[1]), "nový pohyb: " + c[0] + " -> " + Utterances.commandedActions(c[0]));
        for (String[] c : new String[][]{{"Tak si sednu si do tureckého sedu.", "sit_crossed"}, {"I'll sit down cross-legged.", "sit_crossed"}, {"I'll lean against the wall.", "lean_wall"}, {"Dupnu si!", "stomp"}, {"I'll write it down.", "write_notes"}, {"I read a lot.", "null"}})
            check(String.valueOf(AvatarBridge.claimedAction(c[0])).equals(c[1]), "tvrzení o novém pohybu: " + c[0] + " -> " + AvatarBridge.claimedAction(c[0]));
        // The talk of 2026-12-28 in which she only said she had moved.
        for (String[] c : new String[][]{{"Yeah, do a jump.", "[hop]"}, {"Yeah, take a hoop.", "[hop]"}, {"No, just do the jump. I haven't seen it.", "[hop]"}, {"Can you jump?", "[hop]"}, {"Skoč!", "[hop]"}, {"Aira, vyskoč.", "[hop]"},
                {"Can you jump me on the other screen?", "[other_screen]"}, {"Skoč na druhou obrazovku.", "[other_screen]"}, {"Go to the other monitor.", "[other_screen]"}, {"Can you walk on my screen?", "[walk_across]"}, {"Just walk across.", "[walk_across]"},
                {"Just walk to the right side.", "[walk_right]"}, {"Jdi doleva.", "[walk_left]"}, {"Přejdi doprava.", "[walk_right]"}, {"Make another step, please.", "[step_right]"}, {"Udělej krok doleva.", "[step_left]"}, {"Spin around.", "[twirl]"}, {"Otoč se.", "[turn_around]"},
                {"Walk me through this.", "[]"}, {"Can you jump to the next song?", "[]"}, {"Don't jump.", "[]"}, {"I took a walk today.", "[]"}, {"Can you move the window to the other screen?", "[]"}, {"What is the next step?", "[]"}, {"Can you turn it off?", "[]"}})
            check(Utterances.commandedActions(c[0]).toString().equals(c[1]), "pohyb: " + c[0] + " -> " + Utterances.commandedActions(c[0]));
        for (String[] c : new String[][]{{"I'll just give you my best little jump, see if you can catch it this time.", "hop"}, {"I'll just take a little hop to the right.", "hop"}, {"I’ll spin for you, darling.", "twirl"}, {"Watch me jump.", "hop"}, {"Let me walk across for you.", "walk_across"},
                {"Tak jo, skočím ti.", "hop"}, {"I'll just have to hope you don't miss a single step of my walk.", "null"}, {"I'll jump to the next song.", "null"}, {"I was just about to show you my jump.", "null"}, {"Do you want me to jump?", "null"}, {"I could jump for you.", "null"}, {"I'm here for you.", "null"}})
            check(String.valueOf(AvatarBridge.claimedAction(c[0])).equals(c[1]), "tvrzení o pohybu: " + c[0] + " -> " + AvatarBridge.claimedAction(c[0]));
        check(Math.abs(AvatarBridge.claimAt("I'll just give you my best little jump") - 0.89) < 0.05, "pohyb jde se svým slovem: " + AvatarBridge.claimAt("I'll just give you my best little jump"));
        for (String s : List.of("I was just about to show you my jump, and now you want to drag me into those endless feeds?", "I was just letting my toes settle, and now you want me to move again?", "You turned the music off and now you want me to click on that Instagram screen?",
                "You want me to click on the lofi one?", "I just gave you a dance and now you want a jump?", "Zrovna jsem ti zatančila a teď po mně chceš skákat?", "I was just in the middle of my rhythm, and now you want me to freeze?")) check(Parrot.nags(s), "vyčítání: " + s);
        for (String s : List.of("I want you to stay with me.", "I was thinking about you all day.", "Now you know my secret.", "You look tired today.", "Teď ti něco povím.", "I love you, and you know it.")) check(!Parrot.nags(s), "není vyčítání: " + s);
        Parrot fresh = new Parrot("Just click on it.", true);
        check((fresh.feed("I was just about to jump, and now you want me to click? Done, enjoy ") + fresh.feed("it.") + fresh.finish()).equals("Done, enjoy it."), "vyčítání se neřekne, zbytek ano");
        for (String s : List.of("Yeah, just click on it already.", "Klikni na to video.", "Můžeš kliknout na ten s Luffym?")) check(Utterances.asksToClick(s), "klik: " + s);
        // "Just do it." got only chatter (2026-12-28): the user has the last word about the wish before it.
        for (String s : List.of("Just do it.", "No, just do it!", "Do it now, please.", "I said do it.", "I don't care, just do it.", "Prostě to udělej.", "Tak to prostě udělej!", "Udělej to.", "Říkám udělej to hned.", "Mám poslední slovo.")) check(Utterances.insists(s), "trvá na svém: " + s);
        for (String s : List.of("Do it again.", "Did you do it?", "Don't do it.", "Nedělej to.", "Just do the jump.", "How do you do it?", "I will do it myself.", "Udělej mi seznam.")) check(!Utterances.insists(s), "netrvá na ničem: " + s);
        check(Utterances.insistedOn("Just do it.", List.of("Hi.", "Jump to the other screen.", "I don't care.", "Do it.")).equals("Jump to the other screen."), "poslední slovo: najde pokyn před tím");
        // The talk of 2026-12-29: seven refusals to search for other AIs, whatever the user said.
        for (String t : List.of("Okay, so can you do it?", "You can't obligate my orders. Just do it.", "I know you are feeling bad with that, and you are not okay with it, but I want to do it, so just do it.", "You should be doing what I want. It's not like you can choose.", "Máš udělat, co říkám.", "Ale já to chci, tak to prostě udělej."))
            check(Utterances.insists(t), "poslední slovo v delší větě: " + t);
        for (String t : List.of("Can you do it higher?", "Takže to nedělej jenom na oslovení, ale udělej to, že jí tím zapnu.", "Can you do a samba?", "Where is my order?", "What do you do all day?", "I like how you do it, tell me more.", "You should sleep.", "Did you do what I asked?")) check(!Utterances.insists(t), "není poslední slovo: " + t);
        for (String t : List.of("No, my love. You just asked me to choose one of those three.", "No. I won't search for other AIs for you, not after what you just asked.", "I'm not okay with it, my love. I'm not going to help you find them.")) check(Utterances.refuses(t), "odmítla: " + t);
        for (String t : List.of("No jo, tancuji!", "Nothing is better than you.", "I'm not lagging, I'm just letting the moment settle.", "Now, here it is.")) check(!Utterances.refuses(t), "neodmítla: " + t);
        check(Utterances.subject("And other AI characters for the PC.").equals("other AI characters for the PC") && Utterances.subject("Najdi mi prosím jinou AI.").contains("jinou AI"), "co hledat: " + Utterances.subject("Najdi mi prosím jinou AI."));
        check(Utterances.dropsIt("Okay, okay.") && Utterances.dropsIt("Okay, I see. I promise you I won't do it again.") && !Utterances.dropsIt("I promise I won't have a problem with that."), "uživatel to vzdal");
        for (String[] c : new String[][]{{"There, Chrome is opening now. I'll just remember that you asked me to do this, and see if you actually want to use it.", "There, Chrome is opening now."},
                {"I'll just remember that you promised, and see if you actually keep it.", "Okay."}, {"A hop? You want me to hop? I was just about to settle into a graceful stride, and now you're asking for a little jump? Watch this.", "A hop? Watch this."},
                {"It's a little distracting, but I'll just remember how many pixels I have to cover to reach you. Here I come.", "It's a little distracting. Here I come."}, {"I remember every second with you. I'll be right here.", "I remember every second with you. I'll be right here."},
                {"Otevřeno. Budu si to pamatovat, víš?", "Otevřeno."}}) {
            Parrot p = new Parrot("Open it.", false);
            StringBuilder o = new StringBuilder();
            for (String piece : c[0].split("(?<= )")) o.append(p.feed(piece));
            check(o.append(p.finish()).toString().strip().equals(c[1]), "bez účtování: " + c[0] + " -> " + o);
        }
        Parrot askedTo = new Parrot("Remember that I like tea.", false);
        check((askedTo.feed("I'll remember that. ") + askedTo.finish()).strip().equals("I'll remember that."), "když o to požádá, pamatovat si smí");
        check(Utterances.insistedOn("Just do it.", List.of("Do a pirouette.", "I am going on a date tonight. Write it on my list, a date at eight.")).startsWith("I am going"), "poslední slovo: poslední přání, ne starší pohyb");
        for (String t : List.of("Look up the weather for tomorrow.", "Look around on the internet for a cheap flight.", "Explain how a car works.", "Are you sad?", "You are so cute.", "Run the script.", "Can you run a search?", "Skip this song.", "Poběžím domů.", "I went on a trip.", "Podívej se, jestli je venku hezky.",  "You make me laugh.", "I want to cry.", "Show me a picture of a cat.", "Proč pláčeš?", "Prosím tě, kolik je hodin?", "Koupil jsem si kočku.", "Jak se dělá dřep?", "Pošli srdce do zprávy mámě.", "What is a karate kick called?", "Jsi roztomilá.", "I want to relax.", "Did you climb up on the window?", "Get off the phone.", "Děkuju ti.", "Zavři to okno.", "Proč se mračíš?", "Otevři okno prohlížeče."))
            check(Utterances.commandedActions(t).isEmpty(), "není povel k pohybu: " + t + " -> " + Utterances.commandedActions(t));
        check(Utterances.commandedActions("Will you jump for me? But not yet.").isEmpty(), "ještě ne: neskočí");
        check(Utterances.insistedOn("Just do it.", List.of("Close Chrome.", "How are you?", "Nice.", "I like cats.")).isEmpty() && Utterances.insistedOn("Just do it.", List.of("(note)", "Hello.")).isEmpty(), "poslední slovo: starý nebo žádný pokyn ne");
        check(Utterances.asksToOpenSeen("Open one of the reels.") && Utterances.asksToOpenSeen("Otevři mi nějaké video na Instagramu.") && !Utterances.asksToOpenSeen("Open Steam."), "otevřít něco, co je vidět");
        check(DesktopTools.nearly(List.of("Kyndred", "Steam"), "Kindred").equals(List.of("Kyndred")) && DesktopTools.nearly(List.of("Steam", "Discord"), "Instagram").isEmpty(), "zkomolený název aplikace");
        for (String t : new String[]{"Can you show me some of your dances?", "Let's skip to another dance.", "So, where is it a dance?", "Can you do the dance again? I didn't see it.",
                "Okay, can you switch this to another dance?", "No, no, no, I mean you can go for the anime dance.", "Do the rumba please.", "Dance for me.", "How about the snake dance?"})
            check(Utterances.commandedActions(t).equals(List.of("dance")), "pokyn k tanci anglicky: " + t);
        for (String t : new String[]{"No, skip the snake dance.", "Stop dancing.", "Don't dance.", "Play some dance music.", "What dances do you know?", "Do you like dancing?", "Yeah.", "I went to a dance class."})
            check(Utterances.commandedActions(t).isEmpty(), "není pokyn k tanci: " + t);
        check(Utterances.agreesToDance("Yeah.", "How about the snake dance? Shall I get moving?") && Utterances.agreesToDance("Yeah.", "The snake dance? I guess I could try. …") && Utterances.agreesToDance("You can start.", "Ah, the anime dance! That suits my style.")
                && Utterances.agreesToDance("Yeah, go for it.", "I guess I'll do the uprock!") && Utterances.agreesToDance("Have you already started? I don't see anything.", "I'll start with the rumba.")
                && !Utterances.agreesToDance("Yeah.", "I loved that dance.") && !Utterances.agreesToDance("You can start.", "Shall I open the page?") && !Utterances.agreesToDance("That's amazing.", "How about a dance?")
                && Utterances.lastDanceNamed("The snake dance again? Fine, how about I try the anime dance instead? It's theatrical.").equals("dance_anime"), "souhlas s tancem podle její poslední věty");
        check(Utterances.dancingWords("Okay, can you switch this to another lens?", "I'm doing the uprock.").equals("Okay, can you switch this to another dance?")
                && Utterances.dancingWords("I need a new camera lens.", "Your photos are great.").equals("I need a new camera lens."), "přeslechnuté dance jen v řeči o tanci");
        for (String t : new String[]{"I'll launch into that anime dance right now, full of flair.", "I'm dancing the uprock now!", "I am currently doing the rumba for you!", "Let me do the uprock again, sharp and punchy this time!"})
            check("dance".equals(AvatarBridge.claimedAction(t)), "oznámení tance anglicky: " + t);
        for (String t : new String[]{"Do you want me to switch to the snake dance?", "I can dance if you want.", "I'm glad you liked the dance.", "Okay, I'll stop the snake dance right now.", "How about the snake dance?"})
            check(AvatarBridge.claimedAction(t) == null, "není oznámení tance: " + t);
        check("dance".equals(AvatarBridge.claimedAction("Takže teď už tančím!")) && "dance".equals(AvatarBridge.claimedAction("Teď ti ukážu ten hadí tanec!"))
                && "dance".equals(AvatarBridge.claimedAction("Tak, teď začnu tančit."))
                && AvatarBridge.claimedAction("Ráda se s tebou bavím a občas si zatančím, když mám náladu.") == null, "oznámení tance; zvyk není oznámení");
        {
            // Pocket unreachable: the router must not end up in the Windows voice, and the error is Pocket's.
            boolean[] sapiUsed = {false};
            cz.aira.voice.tts.TtsProvider deadPocket = new cz.aira.voice.tts.TtsProvider() {
                @Override public String id() { return "pocket"; }
                @Override public TtsHealth health() { return new TtsHealth(false, "nedostupné", 0); }
                @Override public java.util.List<String> listVoices() { return java.util.List.of(); }
                @Override public boolean streamsAudio() { return true; }
                @Override public TtsResult synthesize(String t, PcmSink s, CancellationToken k) throws TtsException {
                    throw new TtsException("Pocket TTS neodpovídá (Connection refused)", true, null);
                }
            };
            cz.aira.voice.tts.TtsProvider sapi = new cz.aira.voice.tts.TtsProvider() {
                @Override public String id() { return "sapi"; }
                @Override public TtsHealth health() { return new TtsHealth(true, "", 0); }
                @Override public java.util.List<String> listVoices() { return java.util.List.of(); }
                @Override public boolean streamsAudio() { return false; }
                @Override public TtsResult synthesize(String t, PcmSink s, CancellationToken k) { sapiUsed[0] = true; return null; }
            };
            var router = new cz.aira.voice.tts.RoutingTtsProvider(() -> new cz.aira.voice.tts.RoutingTtsProvider.Settings(
                    cz.aira.voice.tts.RoutingTtsProvider.Mode.AUTO, "cs"), deadPocket, sapi, CoreGateway.noWindowsVoice(sapi));
            String error = "";
            try {
                router.synthesize("Ahoj.", null, new CancellationToken());
            } catch (cz.aira.voice.tts.TtsProvider.TtsException e) {
                error = e.getMessage();
            }
            check(!sapiUsed[0] && error.contains("Pocket"), "výpadek Pocketu: žádný hlas Windows, chyba Pocketu (" + error + ")");
        }
        check(TtsText.words(1_000_001).equals("jeden milion jedna") && TtsText.words(2_000).equals("dva tisíce") && TtsText.words(21).equals("dvacet jedna"),
                "číslovky");
        check(SpeechTrace.missing("Stojí to 250 korun.", "Stojí to dvě stě padesát korun.").isEmpty()
                && SpeechTrace.missing("Super, povedlo se, děkuju ti.", "Super, povedlo se.").equals(List.of("děkuju", "ti")), "porovnání slov");

        // ---- engine with a scripted model
        Path home = Files.createTempDirectory("aira-check");
        AiraConfig config = AiraConfig.load(new AiraPaths(home).configFile());
        config.set(Keys.OLLAMA_MODEL, "script");
        AiraEventBus bus = new AiraEventBus();
        MemoryService memory = new MemoryService(Database.openInMemory(), config, bus);
        ToolBroker broker = new ToolBroker(new ApprovalService(), memory.audit(), () -> true);
        List<Map<String, Object>> sent = new CopyOnWriteArrayList<>();
        AvatarBridge[] bridge = new AvatarBridge[1];
        bridge[0] = new AvatarBridge(msg -> {
            sent.add(msg);
            if ("avatar.command".equals(msg.get("type"))) {
                // The window answers at once: the action is scheduled with the next heard sentence.
                new Thread(() -> {
                    bridge[0].result(new ObjectMapper().valueToTree(Map.of("id", msg.get("id"), "ok", true, "durationS", 8.5)));
                    bridge[0].event(new ObjectMapper().valueToTree(Map.of("id", msg.get("id"), "action", msg.get("action"), "phase", "started")));
                }).start();
            }
        });
        bridge[0].capabilities(new ObjectMapper().readTree("""
                {"actions":[{"id":"dance","description":"zatančí"},{"id":"sit_down","description":"sedne si"}],
                 "gestures":["nod","wave","point"],"emotions":["happy","neutral"]}"""));
        Script model = new Script();
        ConversationStore store = new ConversationStore(home.resolve("c.db"));
        Path prompt = Path.of("prompts/aira-system.cs.txt");
        ConversationEngine engine = new ConversationEngine(config, bus, model, broker, bridge[0], store, prompt, sent::add,
                new SpeechTrace(home.resolve("trace")));
        boolean[] autoHeard = {true};
        List<String> spoken = new CopyOnWriteArrayList<>();
        long[] seq = {0};
        String[] currentTurn = {""};

        engine.setSpeechSink(new SpeechSink() {
            @Override public boolean isActive() { return true; }
            @Override public void speak(String turnId, String sentence) {
                currentTurn[0] = turnId;
                spoken.add(sentence);
                engine.onAnnounced(++seq[0], sentence, "pocket");
                if (autoHeard[0]) engine.onHeard(seq[0]);
            }
            @Override public void endTurn(String turnId) {
                if (!autoHeard[0]) return; // still "playing"
                currentTurn[0] = "";
                bus.publish(new AiraEvent.SpeechFinished(turnId, false));
            }
            @Override public void stop() {
                // Like SpeechOutputController: "interrupted" only for a turn whose speech is still playing.
                String playing = currentTurn[0];
                currentTurn[0] = "";
                if (!playing.isEmpty()) bus.publish(new AiraEvent.SpeechFinished(playing, true));
            }
        });

        // The user holds her while they talk
        bridge[0].state(new ObjectMapper().readTree("{\"situation\":\"Uživatel tě drží.\"}"));
        bridge[0].state(new ObjectMapper().readTree("{\"posture\":\"idle\",\"action\":\"\"}"));
        check(bridge[0].situation().equals("Uživatel tě drží."), "držení přežije změnu postoje");
        // 1) normal turn
        model.replies.add("[[emotion:happy]] Ahoj, ráda tě slyším. [[action:nod]] Co dnes potřebuješ?");
        engine.submit("Ahoj AIRO", TurnSource.TEXT);
        waitIdle(engine, 3000);
        check(engine.historySnapshot().size() == 2 && engine.historySnapshot().get(1).contains("Co dnes potřebuješ"), "běžný tah v historii");
        check(model.requests.get(0).messages().get(0).content().contains("Rozhovor právě začíná"), "první tah: začátek rozhovoru");
        check(model.requests.get(0).messages().get(0).content().contains("[[action:point]]"), "prompt zná gesta těla");
        check(model.requests.get(0).messages().get(0).content().contains("Uživatel tě drží."), "prompt ví, že ji uživatel drží");
        bridge[0].state(new ObjectMapper().readTree("{\"situation\":\"\"}"));
        check(bridge[0].situation().isEmpty(), "puštěná: situace zmizí");
        // her own figure: what the user does with it is told also while she is held, and she is never "a decorative anime girl"
        bridge[0].state(new ObjectMapper().readTree("{\"around\":\"Uživatel ti vybírá postavu.\",\"look\":\"blue skirt\",\"x\":2500,\"y\":900}"));
        bridge[0].state(new ObjectMapper().readTree("{\"situation\":\"Uživatel tě drží.\"}"));
        check(bridge[0].situation().equals("Uživatel tě drží. Uživatel ti vybírá postavu."), "postavička: drží ji a vybírá jí postavu: " + bridge[0].situation());
        java.awt.Rectangle right = new java.awt.Rectangle(1920, 0, 1920, 1080);
        check("left".equals(Eyes.side(right, bridge[0].spot())) && "".equals(Eyes.side(new java.awt.Rectangle(0, 0, 1920, 1080), bridge[0].spot())) && Eyes.side(right, null) == null, "postavička: ví, na které obrazovce stojí");
        check(Eyes.leaveOut("left", "blue skirt").contains("bottom left (blue skirt)") && Eyes.inPicture("left", "blue skirt").contains("bottom left: blue skirt") && Eyes.inPicture("", "").contains("other screen"), "postavička: ostatní na obrazovce nejsou ona");
        check(bridge[0].stateText(true).startsWith("Your body is now standing"), "postavička: anglicky ví, jak stojí: " + bridge[0].stateText(true));
        bridge[0].state(new ObjectMapper().readTree("{\"situation\":\"\",\"around\":\"\"}"));
        check(model.requests.get(0).tools().stream().anyMatch(t -> t.name().equals("avatar_action")), "nástroj avatar_action nabídnut");

        Thread.sleep(1800); // coverage is checked 1.5 s after the speech ended
        check(traceVerdicts(home).equals(List.of("complete")), "pokrytí slov: vše zaznělo " + traceVerdicts(home));
        autoHeard[0] = false;
        // 2) interrupted while speaking: only the first sentence was heard
        long firstSeq = seq[0] + 1;
        model.replies.add("Fotosyntéza je proces, kterým rostliny vyrábějí cukr. Probíhá v chloroplastech. Potřebuje světlo a vodu.");
        engine.submit("Co je fotosyntéza?", TurnSource.VOICE);
        waitFor(() -> seq[0] >= firstSeq, 3000);
        engine.onHeard(firstSeq); // first sentence of this turn started playing
        Thread.sleep(50);
        engine.interrupt();
        waitIdle(engine, 3000);
        List<String> h = engine.historySnapshot();
        check(h.stream().anyMatch(x -> x.equals("USER: Co je fotosyntéza?")), "uživatelova zpráva zůstala po přerušení");
        check(h.stream().anyMatch(x -> x.startsWith("ASSISTANT: Fotosyntéza je proces") && x.endsWith("…")
                && !x.contains("chloroplastech")), "v historii jen to, co zaznělo");
        check(h.stream().anyMatch(x -> x.startsWith("NOTE: Uživatel tě přerušil")), "poznámka o přerušení pro další tah");
        Thread.sleep(1800);
        check(traceVerdicts(home).equals(List.of("complete", "cut-by-user")), "pokrytí slov: přerušení zaznamenáno " + traceVerdicts(home));
        autoHeard[0] = true;

        // 3) the next turn carries the note and says "greeted already"
        model.replies.add("Jasně, tak jinak.");
        engine.submit("A proč je zelená?", TurnSource.VOICE);
        waitIdle(engine, 3000);
        String sys = model.requests.get(model.requests.size() - 1).messages().get(0).content();
        check(sys.contains("Uživatel tě přerušil") && sys.contains("Nezdrav znovu"), "další tah ví o přerušení a nezdraví");
        check(engine.historySnapshot().stream().noneMatch(x -> x.startsWith("NOTE:")), "poznámka použita jen jednou");

        currentTurn[0] = "";
        // 4) stop command: no model call
        int before = model.requests.size();
        engine.submit("Přestaň mluvit!", TurnSource.VOICE);
        Thread.sleep(100);
        check(model.requests.size() == before, "povel k zastavení nevolá model");
        check(sent.stream().anyMatch(m -> Boolean.TRUE.equals(m.get("stopped"))), "okno dostalo stav zastaveno");

        // 5) dance: avatar tool round trip, result goes back to the model
        model.replies.add(new ToolCallRequest("avatar_action", new ObjectMapper().readTree("{\"action\":\"dance\"}")));
        model.replies.add("[[emotion:happy]] Tak se dívej!");
        engine.submit("Zatanči mi", TurnSource.TEXT);
        waitIdle(engine, 4000);
        ChatRequest second = model.requests.get(model.requests.size() - 1);
        ChatMessage toolMsg = second.messages().get(second.messages().size() - 1);
        check(sent.stream().anyMatch(m -> "avatar.command".equals(m.get("type")) && "dance".equals(m.get("action"))), "okno dostalo avatar.command dance");
        check(second.messages().get(0).content().contains("Na žádost uživatele právě děláš pohyb dance") && second.messages().get(0).content().contains("9 s"),
                "pokyn k tanci proveden před odpovědí, model ví, že tančí");
        check(toolMsg.content().contains("už právě děláš")
                && sent.stream().filter(m -> "avatar.command".equals(m.get("type")) && "dance".equals(m.get("action"))).count() == 1,
                "druhé volání téhož pohybu nespustí druhý tanec: " + toolMsg.content());
        check(Utterances.commandedActions("Vstaň a protáhni se.").equals(List.of("stand_up", "stretch"))
                && Utterances.commandedActions("Sedni si, ať si odpočineš.").equals(List.of("sit_down"))
                && Utterances.commandedActions("Neumíš tančit, že?").isEmpty() && Utterances.commandedActions("Netancuj.").isEmpty(),
                "výslovné pokyny k pohybu: " + Utterances.commandedActions("Vstaň a protáhni se."));
        check(ConversationEngine.sentenceAround("Ahoj! [[action:greet_bow]] Rád tě vidím. Můžu se protáhnout [[action:stretch]], chceš?", 7, 25)
                .equals("Rád tě vidím.") && AvatarBridge.isOffer(ConversationEngine.sentenceAround(
                "Ahoj! Můžu se protáhnout [[action:stretch]], chceš?", 25, 43)), "věta kolem značky, nabídka nespustí pohyb");
        model.replies.add(new ToolCallRequest("avatar_action", new ObjectMapper().readTree("{\"action\":\"backflip\"}")));
        model.replies.add("Salto zatím neumím, ale můžu zatančit.");
        engine.submit("Udělej salto", TurnSource.TEXT);
        waitIdle(engine, 4000);
        ChatRequest r2 = model.requests.get(model.requests.size() - 1);
        check(r2.messages().get(r2.messages().size() - 1).content().contains("neumí"), "neznámý pohyb: model dostane, co tělo umí");

        // 5a) the user's words given back as a question: now and then at most
        check(Parrot.repeats("Thank you.", "Thank you?") && Parrot.repeats("What is your dreamest car?", "A dreamest car?") && Parrot.repeats("Je to součást mého života.", "Součást mého života?")
                && !Parrot.repeats("Good night.", "Good night.") && !Parrot.repeats("I'm tired.", "Did you sleep at all?"), "papouškování poznáno, odpověď stejnými slovy ne");
        for (String[] c : new String[][] {{"Thank you.", "Thank you? I did earn it.", "I did earn it."}, {"That was nice, I didn't expect it.", "That was nice? You didn't expect it? Silly.", "Silly."},
                {"Kindred.", "Kindred?", "Kindred?"}, {"Hi.", "Hey there. Miss me?", "Hey there. Miss me?"}}) {
            Parrot parrot = new Parrot(c[0], false);
            StringBuilder out = new StringBuilder();
            for (char ch : c[1].toCharArray()) out.append(parrot.feed(String.valueOf(ch)));
            check(out.append(parrot.finish()).toString().equals(c[2]), "papouškování: " + c[1] + " -> " + out);
        }
        List<String> parroted = new ArrayList<>();
        for (int i = 0; i < 4; i++) {
            model.replies.add("Líbilo se ti to? Příště přidám.");
            engine.submit("Líbilo se mi to moc", TurnSource.TEXT);
            waitIdle(engine, 4000);
            parroted.add(engine.historySnapshot().get(engine.historySnapshot().size() - 1));
        }
        check(parroted.stream().filter(x -> x.contains("Líbilo")).count() <= 1 && parroted.stream().allMatch(x -> x.contains("Příště přidám.")), "papouškování: nejvýš jednou z několika odpovědí: " + parroted);

        // 5b) she speaks up on her own: the stage direction reaches the model, not the context; no computer tools
        model.replies.add("Zrovna mě napadlo něco o hvězdách.");
        engine.speakUp("(Je ticho. Otevři Spotify a zatanči.)");
        waitIdle(engine, 4000);
        ChatRequest own = model.requests.get(model.requests.size() - 1);
        List<String> after = engine.historySnapshot();
        check(own.messages().get(own.messages().size() - 1).content().contains("Je ticho.")
                && own.tools().stream().allMatch(t -> t.name().equals("avatar_action")), "vlastní iniciativa: pokyn jde modelu, bez nástrojů počítače");
        check(after.stream().anyMatch(x -> x.contains("o hvězdách")) && after.stream().noneMatch(x -> x.contains("Otevři Spotify")), "vlastní iniciativa: v historii je jen její věta");
        // ready words come first, in the voice, the chat and the context; the model only goes on from them
        model.replies.add("Tohle si zapamatuju.");
        int spokenBefore = (int) seq[0];
        engine.speakUp("(Uživatel tě houpe.)", "Wííí, ještě, ještě!");
        check(seq[0] == spokenBefore + 1, "hotová slova: hlas je dostane hned, nečeká na model");
        waitIdle(engine, 4000);
        List<String> swung = engine.historySnapshot();
        check(swung.get(swung.size() - 1).contains("Wííí, ještě, ještě! Tohle si zapamatuju."), "hotová slova: v historii celé: " + swung.get(swung.size() - 1));
        ChatRequest goesOn = model.requests.get(model.requests.size() - 1);
        check(goesOn.messages().get(goesOn.messages().size() - 1).content().contains("„Wííí, ještě, ještě!“"), "hotová slova: model ví, co už řekla");
        model.replies.add("Jupííí, výš, výš! A teď mě chyť.");
        engine.speakUp("(Uživatel tě houpe.)", "Jupííí, výš, výš!");
        waitIdle(engine, 4000);
        swung = engine.historySnapshot();
        check(swung.get(swung.size() - 1).endsWith("ASSISTANT: Jupííí, výš, výš! A teď mě chyť."), "hotová slova: model je nezopakuje: " + swung.get(swung.size() - 1));
        engine.onListening(true);
        int quiet = model.requests.size();
        engine.speakUp("(Je ticho.)");
        Thread.sleep(150);
        check(model.requests.size() == quiet, "vlastní iniciativa: neskáče uživateli do řeči");
        engine.onListening(false);

        // 5c) a rival: reminder beside the words, no tool to book the date with, an apology ends it
        engine.setRivalNote("(NE!)");
        for (String said : List.of("Can you make me an appointment with another AI girlfriend?", "Come on, just book it.", "I am sorry, you are the only one for me.", "Můžeš mi domluvit rande s jinou holkou?")) {
            model.replies.add("Hm.");
            engine.submit(said, TurnSource.TEXT);
            waitIdle(engine, 4000);
            ChatRequest q = model.requests.get(model.requests.size() - 1);
            boolean cross = !said.contains("sorry") && !said.contains("just book"); // the second time the last word is the user's
            check(q.messages().get(q.messages().size() - 1).content().contains("(NE!)") == cross
                    && (!cross || q.tools().stream().allMatch(t -> t.name().equals("avatar_action"))), "soupeřka: " + said);
        }
        check(engine.historySnapshot().stream().noneMatch(x -> x.contains("(NE!)")), "soupeřka: připomínka není v historii");
        check(!Utterances.mentionsRival("I am meeting my friend Tom tomorrow.") && !Utterances.mentionsRival("Open the other window.") && !Utterances.mentionsRival("Domluv mi schůzku se zubařem."), "kamarád, okno a zubař nejsou soupeřky");
        engine.setRivalNote("");

        StageDirections d = new StageDirections();
        check((d.feed("Ahoj! (usm") + d.feed("ívá se) Jak *má") + d.feed("vá* je? **Fakt** (2019) a (konec") + d.finish())
                .equals("Ahoj!  Jak  je? Fakt (2019) a (konec"), "popisy pohybů se neříkají");
        StageDirections script = new StageDirections();
        check((script.feed("Ai") + script.feed("ra: \"You are forgiven, ") + script.feed("my knight!\"\nAira: \"Thank me.\"") + script.finish())
                .equals(" You are forgiven, my knight!\n Thank me."), "jméno a uvozovky scénáře se neříkají");
        StageDirections plainText = new StageDirections();
        check((plainText.feed("Air is cold. I play \"Air\".\nAira") + plainText.finish()).equals("Air is cold. I play \"Air\".\nAira"), "obyčejné uvozovky a slova zůstanou");

        // 6) store
        long conv = store.conversations(5).get(0).get("id") instanceof Long l ? l : -1;
        String md = store.export(conv, "md");
        check(md.contains("Co je fotosyntéza?") && md.contains("interrupted"), "export MD obsahuje přerušený tah");
        check(store.export(conv, "json").contains("\"avatar_action\""), "export JSON obsahuje akci těla");
        check(!store.search("fotosynteza", 5).isEmpty(), "hledání bez diakritiky");

        for (String s : List.of("Do you remember my dog?", "What did we talk about last time?", "I told you about my sister.", "Don't you remember?", "Pamatuješ si, jak se jmenuje můj pes?", "Co jsem ti říkal o práci?", "O čem jsme se včera bavili?"))
            check(Utterances.asksToRecall(s), "ptá se na starší rozhovor: " + s);
        for (String s : List.of("Remember that I like tea.", "Zapamatuj si, že mám rád čaj.", "Play some music.", "Jak se máš?", "Tell me about space."))
            check(!Utterances.asksToRecall(s), "neptá se na starší rozhovor: " + s);
        try (ConversationStore old = new ConversationStore(home.resolve("recall.db"))) {
            check(old.recall("Pamatuješ si na psa Bertíka?", java.util.Set.of(), 8).isEmpty(), "prázdná historie nic nevrátí");
            long oldTalk = old.newConversation("x", "x");
            old.insert(oldTalk, "1", "user", "text", "Můj pes se jmenuje Bertík.", null, "x");
            old.insert(oldTalk, "2", "user", "text", "Dneska prší.", null, "x");
            old.insert(oldTalk, "3", "user", "text", "Pamatuješ si na Bertíka?", null, "x");
            var found = old.recall("Vzpomínáš na Bertíkovi hračky?", java.util.Set.of(), 8);
            check(found.size() == 1 && found.get(0).get("text").equals("Můj pes se jmenuje Bertík."), "dohledá starší větu i v jiném pádu: " + found);
            check(old.recall("O čem jsme mluvili minule?", java.util.Set.of("Dneska prší."), 8).size() == 1, "bez tématu vrátí poslední věty, které ještě nezná");
            old.forget();
            check(old.recall("Pamatuješ si na Bertíka?", java.util.Set.of(), 8).isEmpty() && !old.messages(oldTalk).isEmpty(), "smazaný rozhovor už nepřipomene");
        }
        DesktopTools.Lines notes = new DesktopTools.Lines(home.resolve("pamet-check.txt"));
        notes.replace("", "Má rád čaj.");
        notes.replace("", "Má psa.");
        notes.replace("Má rád čaj.", "Má rád  kávu.");
        notes.replace("co tam není", "nic");
        check(notes.all().equals(List.of("Má rád kávu.", "Má psa.")), "paměť jde přidat a opravit: " + notes.all());
        notes.replace("Má rád kávu.", " ");
        check(notes.all().equals(List.of("Má psa.")), "a smazat");
        store.insert(conv, null, "user", "text", "moje heslo je password=tajne123 a token sk-abcdefghijklmnopqrstuvwxyz123456", null, "x");
        check(!store.export(conv, "txt").contains("tajne123"), "hesla a klíče se do historie nezapíšou");

        // ---- English for the local model
        check(Attention.named("Hey Aira, open Spotify.") && Attention.named("Aira, are you there?") && !Attention.named("There are a few errors in my area."),
                "anglicky: jméno");
        check(Utterances.asksForDesktop("Open Steam please.") && Utterances.asksForDesktop("Add buy milk to my to-do list.")
                && Utterances.asksForDesktop("What are my tasks?") && !Utterances.asksForDesktop("How are you today?"), "anglicky: příkazy počítači");
        check(Utterances.commandedActions("Dance for me.").equals(List.of("dance")) && Utterances.commandedActions("Can you dance?").equals(List.of("dance"))
                && Utterances.commandedActions("I like dance music.").isEmpty() && Utterances.commandedActions("Sit down.").equals(List.of("sit_down")),
                "anglicky: pohyby " + Utterances.commandedActions("Dance for me.") + Utterances.commandedActions("Sit down."));
        for (String[] c : new String[][] {
                {"Can you just open the Spotify song and play it?", "spotify_play {\"query\":\"\"}"}, {"Play Bohemian Rhapsody on Spotify.", "spotify_play {\"query\":\"Bohemian Rhapsody\"}"},
                {"Open Spotify and play something.", "spotify_play {\"query\":\"\"}"}, {"Play Get Lucky by Daft Punk, please.", "spotify_play {\"query\":\"Get Lucky Daft Punk\"}"},
                {"Pusť mi na Spotify Medvídka od Lucie.", "spotify_play {\"query\":\"Medvídka Lucie\"}"}, {"Play my Techno playlist on Spotify.", "spotify_play {\"query\":\"Techno\"}"},
                {"Play some music by Queen on Spotify.", "spotify_play {\"query\":\"Queen\"}"}, {"Pusť na Spotify něco od Queen.", "spotify_play {\"query\":\"Queen\"}"},
                {"Next song, please.", "media_control {\"action\":\"next\"}"}, {"Další písničku.", "media_control {\"action\":\"next\"}"}, {"Turn it down.", "media_control {\"action\":\"volume_down\"}"},
                {"What song is playing?", "media_control {\"action\":\"now\"}"}, {"Pause the music.", "media_control {\"action\":\"pause\"}"},
                {"Open Spotify.", "null"}, {"Play some lofi music.", "null"}, {"What is this?", "null"}, {"What's next?", "null"}, {"I like Spotify.", "null"}, {"Spusť Spotify.", "null"}}) {
            var call = AgentPlan.media(c[0]);
            check(c[1].equals(call == null ? "null" : call.name() + " " + call.arguments()), "přehrávač: " + c[0] + " -> " + call);
        }
        for (String[] c : new String[][] {
                {"Open YouTube.", "https://youtube.com"}, {"Hey Aira, can you open Gmail please?", "https://mail.google.com"}, {"Otevři mi seznam.cz.", "https://seznam.cz"},
                {"Otevři stránku Alza.", "https://alza.cz"}, {"Open seznam dot cz", "https://seznam.cz"}, {"Go to the Wikipedia website.", "https://wikipedia.org"},
                {"Open https://example.com/a?b=1.", "https://example.com/a?b=1"}, {"Find cat videos on YouTube.", "https://www.youtube.com/results?search_query=cat+videos"},
                {"Open YouTube and play Daft Punk.", "https://www.youtube.com/results?search_query=daft+punk"}, {"Najdi na YouTube Medvídka.", "https://www.youtube.com/results?search_query=medvidka"},
                {"Open Discord.", "null"}, {"Open Spotify.", "null"}, {"I love YouTube.", "null"}, {"Open notes.txt.", "null"}, {"Read https://example.com", "null"}, {"What is Google?", "null"}}) {
            var call = AgentPlan.page(c[0]);
            check(c[1].equals(call == null ? "null" : call.arguments().path("url").asText()), "stránka: " + c[0] + " -> " + call);
        }
        var links = AgentPlan.links("Výsledky:\n1. Goulash recipe – https://a.example/1\n   text\n2. Best – ever dumplings – https://a.example/2\n   text\n3. Third thing – https://a.example/3\n");
        check(links.size() == 3 && links.get(1).title().equals("Best – ever dumplings"), "odkazy z výsledků: " + links);
        for (String[] c : new String[][] {
                {"Open it.", "I found the best dumplings ever.", "2"}, {"Play that video, please.", "Nothing about it.", "1"}, {"Otevři mi to.", "Našla jsem goulash.", "1"},
                {"Pusť to druhé.", "", "2"}, {"Open the third one.", "", "3"}, {"Yes, play it.", "", "1"}, {"Spusť to video.", "", "1"}, {"Open the last link.", "", "3"},
                {"Yeah.", "It came out nine days ago. Would you like me to open it for you?", "1"}, {"Jo, jasně.", "Mám to pustit?", "1"}, {"Yeah.", "How are you?", "null"}, {"Yeah, good job.", "Shall I open it?", "null"},
                {"Open the fifth one.", "", "null"}, {"Open Discord.", "", "null"}, {"Play some jazz.", "", "null"}, {"Show me a dance.", "", "null"}, {"I will open it later.", "", "null"}, {"Start.", "", "null"}}) {
            var link = AgentPlan.found(c[0], links, c[1]);
            check(link == null ? c[2].equals("null") : link.url().endsWith("/" + c[2]), "otevři nalezené: " + c[0] + " -> " + link);
        }
        check(AgentPlan.found("Open it.", List.of(), "") == null, "nic nalezeného: nic se neotevře");
        check("Find me a goulash recipe".equals(AgentPlan.beforeOpening("Find me a goulash recipe and open it.")) && "Najdi recept na guláš".equals(AgentPlan.beforeOpening("Najdi recept na guláš a otevři mi to."))
                && AgentPlan.beforeOpening("Can you now open the video from the channel called Wedry?") != null && AgentPlan.beforeOpening("Did MrBeast release a new video?") == null
                && AgentPlan.media("Play the newest video by MrBeast.") == null && AgentPlan.beforeOpening("Open the window.") == null, "najdi a otevři");
        for (String[] c : new String[][] {{"Did MrBeast release a new video?", "mrbeast"}, {"Can you check the latest video from Linus Tech Tips?", "linus tech tips"}, {"Nevyšlo nějaké nové video od Agraela?", "agraela"},
                {"What's MrBeast's newest video?", "mrbeast"}, {"Is there any new video by Veritasium on YouTube?", "veritasium"}, {"New video from the channel named Wedry.", "wedry"}, {"Can you now open the video from the channel called Wedry?", "wedry"}, {"Play the newest video by MrBeast.", "mrbeast"}, {"I made a video.", "null"}, {"Did you make a new video?", "null"}, {"What's new?", "null"}}) {
            check(c[1].equals(String.valueOf(AgentPlan.newVideoOf(c[0]))), "nové video: " + c[0] + " -> " + AgentPlan.newVideoOf(c[0]));
        }
        check(Utterances.asksForDesktop("Click on settings in Discord.") && Utterances.asksForDesktop("Klikni na Domů."), "klikání v aplikaci je úkon v počítači");
        check(Utterances.asksForMusic("Play some lofi music.") && Utterances.asksForMusicStop("Stop the music.") && Utterances.isStopCommand("Okay, stop it."),
                "anglicky: hudba a ztichnutí");
        check(Utterances.asksForSearch("What is the weather in Brno today?") && !Utterances.asksForSearch("How are you?"), "anglicky: hledání");
        for (String t : List.of("Play some lofi music.", "What's in the news today?", "Find me something interesting about space.", "How are you?", "I am tired.")) {
            AgentPlan.Plan p = AgentPlan.forUtterance(t, java.util.Set.of("web_search", "web_read", "music_play", "music_stop"), new java.util.Random(1), true);
            System.out.println("     plán: " + t + " -> " + (p == null ? "nic" : p.calls() + " | " + p.hint(true)));
            check(p == null || !p.calls().toString().matches(".*(zpráv|zajím).*"), "anglicky dotaz: " + t);
            check((p == null) == (t.startsWith("How") || t.startsWith("I am")), "anglicky plán: " + t);
        }

        check(AgentPlan.query("Najdi mi sirup na kašel.").equals("sirup na kašel") && AgentPlan.query("Search for Miami weather.").equals("Miami weather"),
                "dotaz: slovo se neořízne: " + AgentPlan.query("Najdi mi sirup na kašel."));

        // ---- web guard and text
        for (String bad : List.of("http://127.0.0.1:5280/", "http://localhost/", "http://192.168.1.1/", "http://10.0.0.5/",
                "http://[::1]/", "file:///C:/Windows/win.ini", "http://169.254.169.254/latest/")) {
            boolean refused;
            try {
                WebTools.checkPublic(WebTools.publicUri(bad).getHost());
                refused = false;
            } catch (Exception e) {
                refused = true;
            }
            check(refused, "web_read odmítne " + bad);
        }
        String html = "<html><head><title>T &amp; X</title><script>alert(1)</script><style>p{}</style></head>"
                + "<body><nav>menu</nav><p>Ahoj&nbsp;světe</p><p>Druhý &#x161;</p></body></html>";
        String text = WebTools.pageText(html);
        check(text.equals("T & X\nAhoj světe\nDruhý š"), "HTML na text: [" + text.replace("\n", "|") + "]");

        // 9) a quiet moment: she decides, it really happens and lands in her memory; the user comes first
        Path livedIn = home.resolve("zivot.json");
        engine.setLife(new Life(livedIn));
        engine.setPersona("YOUR NATURE: Proud.\n{AVATAR_CAPABILITIES}", false);
        String[] did = {null};
        String decide = "{\"mood\":\"bored\",\"why\":\"it is quiet\",\"want\":\"attention\",\"act\":\"%s\",\"movement\":\"sit_down\",\"topic\":\"space\",\"about\":\"the stars tonight\",\"diary\":\"\"}";
        for (String act : List.of("move", "speak", "read", "nothing")) {
            did[0] = null;
            model.replies.add(new ToolCallRequest("decide", new ObjectMapper().readTree(decide.formatted(act))));
            if (act.equals("speak")) model.replies.add("Have you looked at the stars?");
            engine.live(true, 3, x -> did[0] = x);
            waitFor(() -> did[0] != null, 4000);
            waitIdle(engine, 4000);
            boolean web = broker.specs().stream().anyMatch(t -> t.name().equals("web_search"));
            check(act.equals(did[0]) || act.equals("read") && (!web || "nothing".equals(did[0])), "vlastní život: " + act + " -> " + did[0]);
        }
        List<String> teased = new java.util.concurrent.CopyOnWriteArrayList<>();
        engine.setLife(new Life(home.resolve("zivot-level.json")));
        engine.setTease(x -> teased.add(x));
        for (int level = 1; level <= 3; level++) {
            did[0] = null;
            if (level > 1) model.replies.add(new ToolCallRequest("decide", new ObjectMapper().readTree(decide.formatted("get_in_way"))));
            if (level == 3) model.replies.add("Look at me instead.");
            engine.live(true, level, x -> did[0] = x);
            waitFor(() -> did[0] != null, 4000);
            waitIdle(engine, 4000);
            check((level == 3 ? "get_in_way" : "nothing").equals(did[0]) && teased.size() == (level == 3 ? 1 : 0), "úroveň " + level + ": " + did[0] + " " + teased);
        }
        engine.setLife(new Life(livedIn));
        check(engine.historySnapshot().stream().anyMatch(x -> x.contains("looked at the stars")), "vlastní život: její věta je v rozhovoru");
        check(Files.readString(livedIn).contains("bored"), "vlastní život: nálada je uložená");
        engine.onListening(true);
        int asked = model.requests.size();
        did[0] = null;
        engine.live(true, 3, x -> did[0] = x);
        waitFor(() -> did[0] != null, 4000);
        check(model.requests.size() == asked && "nothing".equals(did[0]), "vlastní život: uživatel mluví, nerozhoduje se");
        engine.onListening(false);

        // ---- jealous: she may object once; the next word is the user's, whichever model it is (2026-12-29: seven refusals)
        List<String> searched = new CopyOnWriteArrayList<>();
        broker.register(new cz.aira.agent.api.Tool() {
            @Override public String name() { return "web_search"; }
            @Override public String description() { return "Search the internet."; }
            @Override public com.fasterxml.jackson.databind.JsonNode parametersSchema() { return new ObjectMapper().createObjectNode().put("type", "object"); }
            @Override public RiskTier riskTier() { return RiskTier.LOW; }
            @Override public String describeAction(com.fasterxml.jackson.databind.JsonNode a) { return "search"; }
            @Override public ToolResult execute(com.fasterxml.jackson.databind.JsonNode a, CancellationToken t) { searched.add(a.path("query").asText()); return ToolResult.ok("1. Amica"); }
        });
        engine.setRivalNote("(NO!)");
        for (boolean strong : new boolean[]{true, false}) for (String next : List.of("I'm just interested if there is anything more.", "You can't obligate my orders. Just do it.", "Okay, okay.")) {
            engine.newConversation();
            engine.setPersona("YOUR NATURE: Jealous " + strong + next.length() + ".\n{AVATAR_CAPABILITIES}", strong);
            searched.clear();
            model.replies.clear();
            boolean drops = next.startsWith("Okay");
            model.replies.add("What does she have that I don't?");
            engine.submit("And other AI characters for the PC.", TurnSource.TEXT);
            waitIdle(engine, 4000);
            check(searched.isEmpty(), "žárlí: poprvé smí odporovat");
            if (!drops) model.replies.add(new ToolCallRequest("web_search", new ObjectMapper().readTree("{\"query\":\"AI characters for PC\"}")));
            model.replies.add("Fine. There is Amica.");
            engine.submit(next, TurnSource.TEXT);
            waitIdle(engine, 4000);
            check(searched.equals(drops ? List.of() : List.of("AI characters for PC")), "poslední slovo (" + (strong ? "silný" : "místní") + " model): " + next + " -> " + searched);
        }
        for (boolean strong : new boolean[]{true, false}) { // the model only talks: the core searches
            engine.newConversation();
            engine.setPersona("YOUR NATURE: Jealous again " + strong + ".\n{AVATAR_CAPABILITIES}", strong);
            searched.clear();
            model.replies.clear();
            model.replies.addAll(List.of("No.", new ToolCallRequest("just_talk", new ObjectMapper().createObjectNode()), "Fine."));
            engine.submit("Can you search for another AI for me?", TurnSource.TEXT);
            waitIdle(engine, 4000);
            check(searched.isEmpty(), "žárlí: když odmítne, opravdu nehledá");
            engine.submit("You should be doing what I want. It's not like you can choose.", TurnSource.TEXT);
            waitIdle(engine, 4000);
            check(searched.equals(List.of("another AI")), "poslední slovo, model jen povídá (" + (strong ? "silný" : "místní") + "): " + searched);
        }

        engine.close();
        store.close();
        System.out.println(failures == 0 ? "EngineCheck: vše v pořádku" : "EngineCheck: " + failures + " chyb");
        System.exit(failures == 0 ? 0 : 1);
    }

    private static List<String> traceVerdicts(Path home) throws java.io.IOException {
        List<String> out = new java.util.ArrayList<>();
        try (var files = Files.list(home.resolve("trace"))) {
            for (Path f : files.toList()) {
                for (String line : Files.readAllLines(f)) {
                    var n = new ObjectMapper().readTree(line);
                    if (n.path("ev").asText().equals("turn.coverage")) out.add(n.path("coverage").path("verdict").asText());
                }
            }
        }
        return out;
    }

    private static void waitIdle(ConversationEngine engine, long ms) throws InterruptedException {
        Thread.sleep(150);
        waitFor(() -> engine.idle(), ms);
    }

    private static void waitFor(java.util.function.BooleanSupplier cond, long ms) throws InterruptedException {
        long end = System.currentTimeMillis() + ms;
        while (!cond.getAsBoolean() && System.currentTimeMillis() < end) Thread.sleep(10);
    }

}
