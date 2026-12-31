package cz.aira.next.p5;

import java.io.IOException;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.text.Normalizer;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.agent.api.Tool;
import cz.aira.agent.tools.BuiltInTools;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Control of the user's computer by voice. All tools are LOW risk (no click needed, still audited): they only
 * open things or change AIRA's own files (tasks, lists, memory). Nothing here closes programs (only her own Notepad windows), deletes other files, sends or passes arguments to a program.
 */
final class DesktopTools {
    private static final ObjectMapper JSON = new ObjectMapper();

    private DesktopTools() { }

    /** Opens what is in the Start menu (programs, Store apps, Steam games). */
    static final class OpenApp extends Simple {
        private final Hand hand;
        private Map<String, String> apps; // name -> AppID

        OpenApp(Hand hand) {
            super("open_application", "Otevře aplikaci nebo hru nainstalovanou v počítači uživatele. Když název nesedí přesně, "
                    + "vrátí podobné názvy; pak zavolej znovu s přesným názvem.", "name", "Název aplikace nebo hry, např. Discord.");
            this.hand = hand;
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            Map<String, String> all = apps();
            List<String> found = match(all.keySet(), text(a, "name"));
            if (found.isEmpty()) found = nearly(all.keySet(), text(a, "name"));
            if (found.isEmpty()) {
                String site = SITES.get(String.join("", words(text(a, "name"))));
                if (site == null) return new ToolResult(false, "Taková aplikace v nabídce Start není.");
                openUri(URI.create(site));
                return ToolResult.ok("Aplikace to není, otevřela se stránka " + site + " v prohlížeči.");
            }
            if (found.size() > 1) {
                return new ToolResult(false, "Nic se neotevřelo, odpovídá víc aplikací: " + String.join(", ", found.subList(0, Math.min(8, found.size()))));
            }
            String id = all.get(found.get(0));
            hand.toIcon(found.get(0), true, token);
            if (token != null && token.isCancelled()) throw new ToolException("Přerušeno, nic se neotevřelo.");
            if (id.startsWith("steam://")) openUri(URI.create(id));
            else new ProcessBuilder("explorer.exe", "shell:AppsFolder\\" + id).start();
            return ToolResult.ok("Spouští se: " + found.get(0));
        }

        private synchronized Map<String, String> apps() throws IOException {
            if (apps != null) return apps;
            Process p = new ProcessBuilder("powershell.exe", "-NoProfile", "-NonInteractive", "-Command",
                    "[Console]::OutputEncoding=[Text.Encoding]::UTF8; ConvertTo-Json -Compress @(Get-StartApps)").start();
            p.getOutputStream().close();
            Map<String, String> out = new LinkedHashMap<>();
            for (JsonNode n : JSON.readTree(new String(p.getInputStream().readAllBytes(), StandardCharsets.UTF_8))) {
                String name = n.path("Name").asText();
                String id = n.path("AppID").asText();
                String both = (name + " " + id).toLowerCase(Locale.ROOT);
                if (both.contains("unins") || both.contains("odinst") || id.startsWith("http")) continue;
                out.putIfAbsent(name, id);
            }
            if (out.isEmpty()) throw new IOException("seznam aplikací se nenačetl");
            return apps = out;
        }
    }

    interface Opener { void open(Path file) throws IOException; }

    static void openWith(Path file) throws IOException { java.awt.Desktop.getDesktop().open(file.toFile()); }

    /** Opens the user's own document by its name in the program Windows has for it. Only kinds that cannot run anything. */
    static final class OpenFile extends Simple {
        private static final java.util.regex.Pattern DOCUMENT = java.util.regex.Pattern.compile("(?i).+\\.(txt|md|pdf|docx?|odt|rtf|xlsx?|csv|ods|pptx?|odp|png|jpe?g|gif|webp|bmp|mp3|wav|flac|ogg|m4a|mp4|mkv|avi|mov|webm)");
        private static final int DEPTH = 5;
        private final List<Path> folders;
        private final Opener opener;

        OpenFile(List<Path> folders, Opener opener) {
            super("open_file", "Otevře existující soubor uživatele (dokument, text, obrázek, hudbu, video) z plochy, Dokumentů nebo Stažených podle názvu. "
                    + "Pro nový prázdný dokument použij show_draft.", "name", "Název souboru nebo slova z něj, klidně bez přípony.");
            this.folders = folders;
            this.opener = opener;
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String wanted = text(a, "name");
            Map<String, Path> files = new LinkedHashMap<>();
            for (Path folder : folders) if (Files.isDirectory(folder)) Files.walkFileTree(folder, java.util.Set.of(), DEPTH, new java.nio.file.SimpleFileVisitor<>() {
                @Override public java.nio.file.FileVisitResult visitFile(Path f, java.nio.file.attribute.BasicFileAttributes at) {
                    if (DOCUMENT.matcher(f.getFileName().toString()).matches()) files.putIfAbsent(f.getFileName().toString(), f);
                    return token != null && token.isCancelled() ? java.nio.file.FileVisitResult.TERMINATE : java.nio.file.FileVisitResult.CONTINUE;
                }
                @Override public java.nio.file.FileVisitResult visitFileFailed(Path f, IOException e) { return java.nio.file.FileVisitResult.CONTINUE; }
            });
            List<String> found = files.keySet().stream().filter(f -> words(f.replaceFirst("\\.\\w+$", "")).equals(words(wanted))).toList();
            if (found.size() != 1) found = match(files.keySet(), wanted);
            if (found.isEmpty()) return new ToolResult(false, "Takový soubor na ploše, v Dokumentech ani ve Stažených není.");
            if (found.size() > 1) return new ToolResult(false, "Nic se neotevřelo, odpovídá víc souborů: " + String.join(", ", found.subList(0, Math.min(8, found.size()))) + ". Zeptej se, který.");
            opener.open(files.get(found.get(0)));
            return ToolResult.ok("Otevírá se soubor " + found.get(0) + ".");
        }
    }

    /** Exact name, otherwise every name that has a word starting with each word of the query. */
    static List<String> match(Iterable<String> names, String query) {
        List<String> wanted = words(query);
        List<String> found = new ArrayList<>();
        for (String name : names) {
            List<String> have = words(name);
            if (have.equals(wanted)) return List.of(name);
            if (!wanted.isEmpty() && wanted.stream().allMatch(w -> have.stream().anyMatch(h -> h.startsWith(w)))) found.add(name);
        }
        return found;
    }

    /** "Open Instagram": there is no such application, there is the site. */
    private static final Map<String, String> SITES = Map.ofEntries(Map.entry("instagram", "https://www.instagram.com/"), Map.entry("youtube", "https://www.youtube.com/"), Map.entry("facebook", "https://www.facebook.com/"),
            Map.entry("twitch", "https://www.twitch.tv/"), Map.entry("tiktok", "https://www.tiktok.com/"), Map.entry("netflix", "https://www.netflix.com/"), Map.entry("reddit", "https://www.reddit.com/"),
            Map.entry("twitter", "https://x.com/"), Map.entry("whatsapp", "https://web.whatsapp.com/"), Map.entry("messenger", "https://www.messenger.com/"), Map.entry("gmail", "https://mail.google.com/"), Map.entry("pinterest", "https://www.pinterest.com/"));

    /** The transcript wrote "Kindred" for Kyndred: names of the same words with one letter different. */
    static List<String> nearly(Iterable<String> names, String query) {
        String wanted = String.join(" ", words(query));
        List<String> found = new ArrayList<>();
        if (wanted.length() < 5) return found;
        for (String name : names) {
            String have = String.join(" ", words(name));
            int from = 0;
            while (from < Math.min(have.length(), wanted.length()) && have.charAt(from) == wanted.charAt(from)) from++;
            int a = have.length(), b = wanted.length();
            while (a > from && b > from && have.charAt(a - 1) == wanted.charAt(b - 1)) { a--; b--; }
            if (a - from <= 1 && b - from <= 1) found.add(name);
        }
        return found;
    }

    private static List<String> words(String s) {
        String plain = Normalizer.normalize(s, Normalizer.Form.NFD).replaceAll("\\p{M}", "").toLowerCase(Locale.ROOT);
        return Arrays.stream(plain.split("[^\\p{L}\\p{N}]+")).filter(w -> !w.isEmpty()).toList();
    }

    /** AIRA's own open_url (same address checks), without the click: opening a page by voice is the point here. */
    static Tool openUrl() {
        Tool inner = new BuiltInTools.OpenUrl(DesktopTools::openUri);
        return new Tool() {
            @Override public String name() { return inner.name(); }
            @Override public String description() { return "Otevře webovou stránku v prohlížeči uživatele."; }
            @Override public JsonNode parametersSchema() { return inner.parametersSchema(); }
            @Override public RiskTier riskTier() { return RiskTier.LOW; }
            @Override public String describeAction(JsonNode a) throws ToolException { return inner.describeAction(a); }
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws ToolException, IOException { return inner.execute(a, t); }
        };
    }

    /** Shows a changed text in Notepad, or closes its window. False: the user has rewritten it there meanwhile; their version is then in {@code file}. */
    interface DraftView { boolean show(Path file, String before, String after, boolean close) throws IOException; }

    /** One text (e-mail, message, note) in Notepad that the user and she go on editing. It never sends anything. */
    static final class ShowDraft extends Simple {
        private static final long OPEN_MS = 15 * 60_000;
        private static final java.util.regex.Pattern BLANK = java.util.regex.Pattern.compile("\\[[^\\[\\]\\n]{2,60}\\]");
        private final Path folder;
        private final Path desktop;
        private final DraftView view;
        private final Map<Path, String> saved = new java.util.HashMap<>();
        private Path current;
        private volatile long usedAt;

        ShowDraft(Path folder, Path desktop, DraftView view) {
            super("show_draft", "Píše a upravuje souvislý text (e-mail, zprávu, dopis, poznámku) v Poznámkovém bloku; umí ho i uložit na plochu a zavřít. Nic neodesílá. Ne pro seznamy položek. "
                    + "Nový prázdný textový dokument = jen new=true, bez textu. Úprava otevřeného textu (doplnit jméno, změnit větu, zkrátit) = pošli znovu celý text i se změnou.", null, null);
            this.folder = folder;
            this.desktop = desktop;
            this.view = view;
            property("text", "string", "Celý nový text. Vynech, když se má text jen uložit nebo zavřít. Co uživatel neřekl, nevymýšlej; chybějící údaj napiš do hranatých závorek, např. [Your Name].");
            property("new", "boolean", "true = začít další, jiný text a ten otevřený nechat být.");
            property("save_to_desktop", "boolean", "true = uložit text jako soubor na plochu uživatele.");
            property("close", "boolean", "true = zavřít okno s textem.");
        }

        long usedAt() { return usedAt; }

        /** The text the user is working with now, or "". */
        synchronized String open() {
            if (current == null || System.currentTimeMillis() - usedAt > OPEN_MS) return "";
            try {
                String t = plain(Files.readString(current));
                return t.length() > 3000 ? "" : t; // shortcut: a longer text is not edited by voice, raise with a model that reads faster
            } catch (IOException e) {
                return "";
            }
        }

        @Override public String describeAction(JsonNode a) { return name(); }

        @Override public synchronized ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String wanted = plain(a.path("text").asText("").replace("\\n", "\n"));
            boolean save = a.path("save_to_desktop").asBoolean();
            boolean close = a.path("close").asBoolean();
            boolean blank = a.path("new").asBoolean() && wanted.isEmpty() && !save && !close;
            boolean fresh = current == null || blank || a.path("new").asBoolean() && !wanted.isEmpty() || open().isEmpty() && !wanted.isEmpty();
            if (!blank && wanted.isEmpty() && (current == null || !save && !close)) throw new ToolException("Chybí text, nic se nenapsalo.");
            if (fresh) current = folder.resolve("koncept-" + LocalDateTime.now().format(DateTimeFormatter.ofPattern("yyyy-MM-dd-HHmmss-SSS")) + ".txt");
            String before = fresh ? "" : plain(Files.readString(current));
            String after = wanted.isEmpty() ? before : wanted;
            usedAt = System.currentTimeMillis();
            if (!fresh && !wanted.isEmpty() && after.equals(before) && !save && !close)
                return ToolResult.failed("Text zůstal úplně stejný, nic se nezměnilo." + blanks(before));
            if (fresh) Files.writeString(current, windows(after), StandardCharsets.UTF_8);
            if (!view.show(current, before, after, close)) {
                if (!wanted.isEmpty()) return ToolResult.failed("Uživatel text mezitím sám přepsal, nechala jsem jeho verzi a nic nezměnila. Ať úpravu řekne znovu.");
                after = plain(Files.readString(current));
            }
            if (blank) return ToolResult.ok("Prázdný textový dokument je otevřený.");
            String done = wanted.isEmpty() ? "" : fresh ? "Text je napsaný na obrazovce. " : "Text na obrazovce je změněný. ";
            if (save) done += "Uloženo na plochu jako „" + toDesktop(desktop, "e-mail", after, saved).getFileName() + "“. ";
            if (close) {
                done += "Okno s textem je zavřené. ";
                usedAt = 0; // "close it" then means what is still open
            }
            return ToolResult.ok(done + "Nic se neodeslalo." + (close ? "" : blanks(after)));
        }

        private static String blanks(String text) {
            List<String> left = BLANK.matcher(text).results().map(java.util.regex.MatchResult::group).distinct().toList();
            return left.isEmpty() ? "" : " Ještě chybí: " + String.join(", ", left) + ". Zeptej se uživatele, co tam patří.";
        }
    }

    static String plain(String text) { return text.lines().map(String::stripTrailing).collect(java.util.stream.Collectors.joining("\n")).strip(); }

    private static String windows(String text) { return text.replace("\n", "\r\n"); }

    /** Never overwrites a file she did not write herself (or that was changed since): takes the next free name. */
    private static Path toDesktop(Path desktop, String name, String text, Map<Path, String> saved) throws IOException {
        for (int i = 1; ; i++) {
            Path target = desktop.resolve(name + (i == 1 ? "" : " (" + i + ")") + ".txt");
            if (Files.exists(target)) {
                String there = plain(new String(Files.readAllBytes(target), StandardCharsets.UTF_8));
                if (!there.equals(plain(text)) && !there.equals(saved.get(target))) continue;
            }
            Files.writeString(target, windows(plain(text)) + "\r\n", StandardCharsets.UTF_8);
            saved.put(target, plain(text));
            return target;
        }
    }

    /** One item per line in a text file the user can read and edit. */
    static final class Lines {
        private final Path file;

        Lines(Path file) { this.file = file; }

        synchronized List<String> all() throws IOException {
            return Files.exists(file) ? Files.readAllLines(file, StandardCharsets.UTF_8).stream().filter(s -> !s.isBlank()).toList() : List.of();
        }

        synchronized void add(String item) throws IOException {
            List<String> items = new ArrayList<>(all());
            items.add(item.replaceAll("\\s+", " "));
            Files.write(file, items, StandardCharsets.UTF_8);
        }

        /** Changes the item {@code old} (blank = adds one) to {@code item} (blank = removes it). */
        synchronized void replace(String old, String item) throws IOException {
            List<String> items = new ArrayList<>(all());
            String now = item.replaceAll("\\s+", " ").strip();
            int at = old.isBlank() ? -1 : items.indexOf(old);
            if (at < 0 && !old.isBlank()) return; // changed meanwhile
            if (at >= 0) items.remove(at);
            if (!now.isEmpty() && !items.contains(now)) items.add(at < 0 ? items.size() : at, now.substring(0, Math.min(300, now.length())));
            Files.write(file, items, StandardCharsets.UTF_8);
        }

        /** Removes the single item matching {@code query}; otherwise nothing changes. Returns the matches. */
        synchronized List<String> remove(String query) throws IOException {
            List<String> found = match(all(), query);
            if (found.size() == 1) {
                List<String> items = new ArrayList<>(all());
                items.remove(found.get(0));
                Files.write(file, items, StandardCharsets.UTF_8);
            }
            return found;
        }
    }

    static List<Tool> tasks(Lines tasks) {
        return List.of(new Simple("task_add", "Přidá úkol do seznamu úkolů uživatele.", "text", "Úkol, případně s termínem.") {
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws ToolException, IOException {
                tasks.add(text(a, "text"));
                return ToolResult.ok("Úkol je zapsaný.");
            }
        }, new Simple("task_list", "Vypíše úkoly uživatele.", null, null) {
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws IOException {
                return ToolResult.ok(tasks.all().isEmpty() ? "Žádné úkoly." : String.join("\n", tasks.all()));
            }
        }, new Simple("task_done", "Odškrtne hotový úkol ze seznamu.", "text", "Slova z úkolu, podle kterých se pozná.") {
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws ToolException, IOException {
                List<String> found = tasks.remove(text(a, "text"));
                if (found.size() == 1) return ToolResult.ok("Hotovo: " + found.get(0));
                return new ToolResult(false, found.isEmpty() ? "Takový úkol v seznamu není." : "Odpovídá víc úkolů: " + String.join("; ", found));
            }
        });
    }

    /** Shows a changed list on the screen, or closes its window; lines the user typed there are saved to {@code file} first. */
    interface ListView { java.util.concurrent.Future<?> show(Path file, List<String> before, List<String> after, boolean open, boolean close); }

    /** Named lists (shopping, packing for a trip…), one text file each, shown live in Notepad. */
    static final class Lists extends Simple {
        private static final long OPEN_MS = 5 * 60_000;
        private final Path folder;
        private final ListView view;
        private String current = "";
        private volatile long usedAt;

        private final Path desktop;
        private final Map<Path, String> saved = new java.util.HashMap<>(); // what she wrote to the desktop herself

        Lists(Path folder, Path desktop, ListView view) {
            super("list_edit", "Pracuje s pojmenovaným seznamem uživatele (nákupní seznam, věci na výlet, cokoli): založí ho, přidá nebo smaže položky a ukáže ho "
                    + "v Poznámkovém bloku. Výměna položky = remove staré a zároveň add nové. Bez add a remove seznam jen ukáže.", "list", "Krátký název seznamu, např. shopping list. Položky do názvu nikdy nepatří, ty patří do add.");
            this.folder = folder;
            this.desktop = desktop;
            this.view = view;
            array("add", "Položky, které přidat, každá zvlášť.");
            array("remove", "Položky, které smazat.");
            property("clear", "boolean", "true = smazat všechny položky.");
            property("save_to_desktop", "boolean", "true = uložit tento seznam jako soubor na plochu uživatele (ne create_text_file).");
            property("close", "boolean", "true = zavřít okno se seznamem; seznam zůstane uložený.");
        }

        long usedAt() { return usedAt; }

        /** The list the user is working with now, for the model ("shopping list": milk; eggs), or "". */
        synchronized String open() {
            if (current.isEmpty() || System.currentTimeMillis() - usedAt > OPEN_MS) return "";
            try {
                List<String> others = names().stream().filter(n -> !n.equals(current)).toList();
                return "\"" + current + "\": " + String.join("; ", read(folder.resolve(current + ".txt"))) + (others.isEmpty() ? "" : " (other lists: " + String.join(", ", others) + ")");
            } catch (IOException e) {
                return "";
            }
        }

        private static List<String> read(Path file) throws IOException {
            return new ArrayList<>(new Lines(file).all().stream().map(String::strip).toList());
        }

        private String named(String wanted) throws IOException {
            String clean = wanted.replaceAll("[^\\p{L}\\p{N} _-]", " ").replaceAll("\\s+", " ").strip();
            if (clean.length() > 60) clean = clean.substring(0, 60).strip();
            List<String> found = match(names(), clean);
            return found.size() == 1 ? found.get(0) : clean;
        }

        private List<String> names() throws IOException {
            Files.createDirectories(folder);
            try (var files = Files.list(folder)) {
                return files.map(f -> f.getFileName().toString()).filter(f -> f.endsWith(".txt")).map(f -> f.substring(0, f.length() - 4)).sorted().toList();
            }
        }

        private static List<String> strings(JsonNode a, String field) {
            List<String> out = new ArrayList<>();
            JsonNode v = a.path(field);
            if (v.isTextual()) out.add(v.asText()); // small models send one item without the array
            else v.forEach(x -> out.add(x.asText()));
            return out.stream().map(x -> x.replaceAll("\\s+", " ").strip()).filter(x -> !x.isEmpty()).toList();
        }

        @Override public synchronized ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String name = named(text(a, "list"));
            if (name.isEmpty()) throw new ToolException("Seznam nemá název.");
            boolean save = a.path("save_to_desktop").asBoolean();
            boolean close = a.path("close").asBoolean();
            // Saving and closing is about the list on the screen: the model sometimes makes a name up ("tea") and an empty list was saved.
            if ((save || close) && strings(a, "add").isEmpty() && !Files.exists(folder.resolve(name + ".txt"))) {
                if (current.isEmpty()) throw new ToolException("Seznam „" + name + "“ není, nic se neuložilo ani nezavřelo. Existují: " + String.join(", ", names()));
                name = current;
            }
            Path file = folder.resolve(name + ".txt");
            List<String> before = read(file);
            List<String> items = new ArrayList<>(before);
            List<String> removed = new ArrayList<>();
            List<String> added = new ArrayList<>();
            List<String> problems = new ArrayList<>();
            if (a.path("clear").asBoolean()) {
                removed.addAll(items);
                items.clear();
            }
            for (String query : a.path("clear").asBoolean() ? List.<String>of() : strings(a, "remove")) {
                List<String> found = match(items, query);
                if (found.isEmpty() && query.endsWith("s")) found = match(items, query.substring(0, query.length() - 1));
                if (found.size() == 1) {
                    items.remove(found.get(0));
                    removed.add(found.get(0));
                } else problems.add(found.isEmpty() ? "„" + query + "“ v seznamu není" : "„" + query + "“ může být víc věcí: " + String.join(", ", found));
            }
            for (String item : strings(a, "add")) {
                if (items.stream().anyMatch(item::equalsIgnoreCase)) problems.add("„" + item + "“ už v seznamu je");
                else {
                    items.add(item);
                    added.add(item);
                }
            }
            if (!Files.exists(file) || !items.equals(before)) Files.write(file, items, StandardCharsets.UTF_8);
            current = name;
            usedAt = System.currentTimeMillis();
            var shown = view.show(file, before, items, !save && !close, close);
            String done = "";
            if (save || close) {
                try { // the window first: what the user typed there belongs to the saved list
                    shown.get(12, java.util.concurrent.TimeUnit.SECONDS);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new ToolException("Přerušeno, na plochu se nic neuložilo.");
                } catch (java.util.concurrent.ExecutionException | java.util.concurrent.TimeoutException e) {
                    throw new ToolException("Okno se seznamem neodpovědělo, na plochu se nic neuložilo.");
                }
                items = read(file);
                if (save && items.isEmpty()) problems.add("seznam je prázdný, na plochu se NEULOŽIL");
                else if (save) done += "Uloženo na plochu jako „" + toDesktop(desktop, name, String.join("\n", items), saved).getFileName() + "“. ";
                if (close) {
                    done += "Okno se seznamem je zavřené. ";
                    usedAt = 0;
                }
            }
            boolean failed = done.isEmpty() && added.isEmpty() && removed.isEmpty() && problems.stream().anyMatch(p -> !p.endsWith("už v seznamu je"));
            return new ToolResult(!failed, done + (added.isEmpty() ? "" : "Přidáno: " + String.join(", ", added) + ". ") + (removed.isEmpty() ? "" : "Smazáno: " + String.join(", ", removed) + ". ")
                    + (problems.isEmpty() ? "" : "Pozor: " + String.join("; ", problems) + ". ")
                    + "Seznam „" + name + "“" + (save || close ? "" : " je otevřený v Poznámkovém bloku") + (items.isEmpty() ? " a je PRÁZDNÝ, žádná položka v něm není." : ", teď v něm je: " + String.join(", ", items) + "."));
        }
    }

    /** Writes the change into the open Notepad window, or opens one. In the background: the voice does not wait for it. */
    static ListView notepad(Path script) {
        var worker = java.util.concurrent.Executors.newSingleThreadExecutor(r -> {
            Thread t = new Thread(r, "aira-notepad");
            t.setDaemon(true);
            return t;
        });
        return (file, before, after, open, close) -> worker.submit(() -> {
            try {
                run(script, Map.of("file", file.toString(), "before", before, "after", after, "open", open, "close", close));
            } catch (IOException | InterruptedException e) {
                java.util.logging.Logger.getLogger("aira.p5").warning("Seznam se neukázal v Poznámkovém bloku: " + e.getMessage());
                throw e;
            }
            return null;
        });
    }

    /** Exit code of the script: 0 = done, 3 = the user has changed the text in the window. */
    private static int run(Path script, Map<String, ?> request) throws IOException, InterruptedException {
        Process p = new ProcessBuilder("powershell.exe", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script.toString())
                .redirectErrorStream(true).redirectOutput(ProcessBuilder.Redirect.DISCARD).start();
        try (var in = p.getOutputStream()) {
            in.write(JSON.writeValueAsBytes(request));
        }
        if (!p.waitFor(10, java.util.concurrent.TimeUnit.SECONDS)) {
            p.destroyForcibly();
            throw new IOException("okno neodpovídá");
        }
        if (p.exitValue() != 0 && p.exitValue() != 3) throw new IOException("kód " + p.exitValue());
        return p.exitValue();
    }

    static DraftView notepadDraft(Path script) {
        return (file, before, after, close) -> {
            try {
                return run(script, Map.of("file", file.toString(), "was", windows(before), "text", windows(after), "open", !close, "close", close)) == 0;
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IOException("přerušeno");
            }
        };
    }

    static Tool remember(Lines memory) {
        return new Simple("remember", "Trvale si zapamatuje jednu věc o uživateli, když o to požádá nebo řekne něco důležitého o sobě. "
                + "Nikdy hesla ani klíče.", "fact", "Jedna krátká věta.") {
            @Override public ToolResult execute(JsonNode a, CancellationToken t) throws ToolException, IOException {
                memory.add(text(a, "fact"));
                return ToolResult.ok("Zapamatováno.");
            }
        };
    }

    /**
     * Switches the scene in OBS over its built-in WebSocket server (protocol v5). Address and password come from
     * OBS's own config on this computer; the server is off by default and only the user turns it on.
     */
    static final class ObsScene extends Simple {
        private final Path config;

        ObsScene(Path config) {
            super("obs_scene", "Přepne scénu v OBS Studiu. Když název nesedí, vrátí seznam scén.", "scene", "Název scény.");
            this.config = config;
        }

        @Override public ToolResult execute(JsonNode a, CancellationToken token) throws ToolException, IOException {
            String wanted = text(a, "scene");
            JsonNode settings = Files.exists(config) ? JSON.readTree(Files.readString(config)) : JSON.createObjectNode();
            if (!settings.path("server_enabled").asBoolean()) {
                throw new ToolException("OBS nedovoluje ovládání. Uživatel ho musí jednou zapnout v OBS: nabídka Nástroje, nastavení WebSocket serveru.");
            }
            var messages = new java.util.concurrent.LinkedBlockingQueue<String>();
            var listener = new java.net.http.WebSocket.Listener() {
                private final StringBuilder part = new StringBuilder();
                @Override public java.util.concurrent.CompletionStage<?> onText(java.net.http.WebSocket ws, CharSequence data, boolean last) {
                    part.append(data);
                    if (last) {
                        messages.add(part.toString());
                        part.setLength(0);
                    }
                    ws.request(1);
                    return null;
                }
            };
            java.net.http.WebSocket ws;
            try {
                ws = java.net.http.HttpClient.newHttpClient().newWebSocketBuilder().connectTimeout(java.time.Duration.ofSeconds(3))
                        .buildAsync(URI.create("ws://127.0.0.1:" + settings.path("server_port").asInt(4455)), listener).join();
            } catch (java.util.concurrent.CompletionException e) {
                throw new ToolException("OBS neběží nebo neodpovídá.");
            }
            try {
                JsonNode challenge = receive(messages, 0).path("authentication");
                ObjectNode identify = JSON.createObjectNode().put("rpcVersion", 1).put("eventSubscriptions", 0);
                if (!challenge.isMissingNode()) {
                    identify.put("authentication", sha256(sha256(settings.path("server_password").asText() + challenge.path("salt").asText())
                            + challenge.path("challenge").asText()));
                }
                send(ws, 1, identify);
                receive(messages, 2);
                List<String> scenes = new ArrayList<>();
                request(ws, messages, "GetSceneList", JSON.createObjectNode()).path("scenes").forEach(s -> scenes.add(s.path("sceneName").asText()));
                List<String> found = match(scenes, wanted);
                if (found.size() != 1) return new ToolResult(false, "Nic se nepřepnulo. Scény v OBS: " + String.join(", ", scenes));
                request(ws, messages, "SetCurrentProgramScene", JSON.createObjectNode().put("sceneName", found.get(0)));
                return ToolResult.ok("V OBS je scéna: " + found.get(0));
            } finally {
                ws.abort();
            }
        }

        private static JsonNode request(java.net.http.WebSocket ws, java.util.concurrent.BlockingQueue<String> messages, String type,
                ObjectNode data) throws ToolException, IOException {
            ObjectNode d = JSON.createObjectNode().put("requestType", type).put("requestId", type);
            d.set("requestData", data);
            send(ws, 6, d);
            JsonNode response = receive(messages, 7);
            if (!response.path("requestStatus").path("result").asBoolean()) throw new ToolException("OBS požadavek odmítlo.");
            return response.path("responseData");
        }

        private static void send(java.net.http.WebSocket ws, int op, ObjectNode data) {
            ObjectNode m = JSON.createObjectNode().put("op", op);
            m.set("d", data);
            ws.sendText(m.toString(), true).join();
        }

        /** The next message; OBS closes the connection without one when the password is wrong. */
        private static JsonNode receive(java.util.concurrent.BlockingQueue<String> messages, int op) throws ToolException, IOException {
            String text;
            try {
                text = messages.poll(3, java.util.concurrent.TimeUnit.SECONDS);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new ToolException("Přerušeno.");
            }
            JsonNode m = text == null ? null : JSON.readTree(text);
            if (m == null || m.path("op").asInt(-1) != op) throw new ToolException("OBS neodpovědělo, jak má (zkontroluj heslo WebSocket serveru).");
            return m.path("d");
        }

        private static String sha256(String s) {
            try {
                return java.util.Base64.getEncoder().encodeToString(java.security.MessageDigest.getInstance("SHA-256")
                        .digest(s.getBytes(StandardCharsets.UTF_8)));
            } catch (java.security.NoSuchAlgorithmException e) {
                throw new IllegalStateException(e);
            }
        }
    }

    static void openUri(URI uri) throws IOException {
        new ProcessBuilder("rundll32", "url.dll,FileProtocolHandler", uri.toString()).start();
    }

    /** A LOW-risk tool with at most one required text argument. */
    abstract static class Simple implements Tool {
        private final String name;
        private final String description;
        private final String field;
        private final ObjectNode schema = JSON.createObjectNode();

        Simple(String name, String description, String field, String fieldDescription) {
            this.name = name;
            this.description = description;
            this.field = field;
            schema.put("type", "object");
            ObjectNode properties = schema.putObject("properties");
            if (field != null) {
                properties.putObject(field).put("type", "string").put("description", fieldDescription);
                schema.putArray("required").add(field);
            }
        }

        final void property(String field, String type, String text) {
            ((ObjectNode) schema.get("properties")).putObject(field).put("type", type).put("description", text);
        }

        final void array(String field, String text) {
            property(field, "array", text);
            ((ObjectNode) schema.get("properties").get(field)).putObject("items").put("type", "string");
        }

        @Override public String name() { return name; }
        @Override public String description() { return description; }
        @Override public JsonNode parametersSchema() { return schema; }
        @Override public RiskTier riskTier() { return RiskTier.LOW; }
        @Override public String describeAction(JsonNode a) throws ToolException { return field == null ? name : name + ": " + text(a, field); }

        static String text(JsonNode a, String field) throws ToolException {
            String v = a == null ? "" : a.path(field).asText("").trim();
            if (v.isEmpty()) throw new ToolException("Chybí argument „" + field + "“.");
            return v;
        }
    }
}
