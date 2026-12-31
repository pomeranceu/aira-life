package cz.aira.next.p5;

import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;

import cz.aira.core.logging.Redactor;

/**
 * Complete conversations in SQLite, for reading back and improving AIRA: every user message and reply in
 * full, where it came from, model and prompt version, timing, whether it was interrupted / stopped / failed,
 * tools used with their results, avatar actions and emotions, and how the reply was cut for speech.
 * Credentials are masked ({@link Redactor}) before anything is written; microphone audio is never stored.
 * Full-text search (FTS5, accent-insensitive) and export to TXT, Markdown and JSON.
 */
public final class ConversationStore implements AutoCloseable {
    private static final ObjectMapper JSON = new ObjectMapper();
    private final Connection db;

    public ConversationStore(Path file) throws SQLException {
        try {
            Files.createDirectories(file.toAbsolutePath().getParent());
        } catch (java.io.IOException e) {
            throw new SQLException("Složku pro konverzace nelze vytvořit: " + e.getMessage(), e);
        }
        db = DriverManager.getConnection("jdbc:sqlite:" + file.toAbsolutePath());
        try (Statement s = db.createStatement()) {
            s.execute("PRAGMA journal_mode=WAL");
            s.execute("""
                CREATE TABLE IF NOT EXISTS conversation(
                  id INTEGER PRIMARY KEY, started_at TEXT NOT NULL, prompt_version TEXT, model TEXT)""");
            s.execute("""
                CREATE TABLE IF NOT EXISTS message(
                  id INTEGER PRIMARY KEY, conversation_id INTEGER NOT NULL REFERENCES conversation(id),
                  turn_id TEXT, ts TEXT NOT NULL, role TEXT NOT NULL, source TEXT, text TEXT NOT NULL,
                  spoken_text TEXT, model TEXT, prompt_version TEXT, first_token_ms INTEGER, total_ms INTEGER,
                  status TEXT, error TEXT, tts_engine TEXT, speech_parts TEXT, tool_calls TEXT, avatar_events TEXT)""");
            s.execute("CREATE INDEX IF NOT EXISTS message_conv ON message(conversation_id, id)");
            try {
                s.execute("ALTER TABLE message ADD COLUMN speech_check TEXT"); // did every word reach the speaker
            } catch (SQLException alreadyThere) { /* column exists */ }
            s.execute("""
                CREATE VIRTUAL TABLE IF NOT EXISTS message_fts USING fts5(
                  text, content='message', content_rowid='id', tokenize='unicode61 remove_diacritics 2')""");
            s.execute("""
                CREATE TRIGGER IF NOT EXISTS message_ai AFTER INSERT ON message BEGIN
                  INSERT INTO message_fts(rowid, text) VALUES (new.id, new.text); END""");
            s.execute("""
                CREATE TRIGGER IF NOT EXISTS message_au AFTER UPDATE OF text ON message BEGIN
                  INSERT INTO message_fts(message_fts, rowid, text) VALUES ('delete', old.id, old.text);
                  INSERT INTO message_fts(rowid, text) VALUES (new.id, new.text); END""");
        }
    }

    public synchronized long newConversation(String promptVersion, String model) throws SQLException {
        try (PreparedStatement p = db.prepareStatement(
                "INSERT INTO conversation(started_at, prompt_version, model) VALUES (?,?,?)", Statement.RETURN_GENERATED_KEYS)) {
            p.setString(1, Instant.now().toString());
            p.setString(2, promptVersion);
            p.setString(3, model);
            p.executeUpdate();
            try (ResultSet k = p.getGeneratedKeys()) { k.next(); return k.getLong(1); }
        }
    }

    /** One message; role user / assistant / system (notes such as "stopped"). Returns its id. */
    public synchronized long insert(long conversationId, String turnId, String role, String source, String text,
                                    String model, String promptVersion) throws SQLException {
        try (PreparedStatement p = db.prepareStatement("""
                INSERT INTO message(conversation_id, turn_id, ts, role, source, text, model, prompt_version, status)
                VALUES (?,?,?,?,?,?,?,?,?)""", Statement.RETURN_GENERATED_KEYS)) {
            p.setLong(1, conversationId);
            p.setString(2, turnId);
            p.setString(3, Instant.now().toString());
            p.setString(4, role);
            p.setString(5, source);
            p.setString(6, Redactor.redact(text == null ? "" : text));
            p.setString(7, model);
            p.setString(8, promptVersion);
            p.setString(9, role.equals("assistant") ? "generating" : "complete");
            p.executeUpdate();
            try (ResultSet k = p.getGeneratedKeys()) { k.next(); return k.getLong(1); }
        }
    }

    /** Final state of an assistant message (text, what was really spoken, timing, status, tools, avatar). */
    public synchronized void finishAssistant(long messageId, String text, String spokenText, Long firstTokenMs, long totalMs,
                                             String status, String error, String ttsEngine, List<String> speechParts,
                                             List<Map<String, Object>> toolCalls, List<Map<String, Object>> avatarEvents,
                                             Map<String, Object> speechCheck)
            throws SQLException {
        try (PreparedStatement p = db.prepareStatement("""
                UPDATE message SET text=?, spoken_text=?, first_token_ms=?, total_ms=?, status=?, error=?, tts_engine=?,
                  speech_parts=?, tool_calls=?, avatar_events=?, speech_check=? WHERE id=?""")) {
            p.setString(1, Redactor.redact(text == null ? "" : text));
            p.setString(2, spokenText == null ? null : Redactor.redact(spokenText));
            if (firstTokenMs == null || firstTokenMs < 0) p.setNull(3, java.sql.Types.INTEGER); else p.setLong(3, firstTokenMs);
            p.setLong(4, totalMs);
            p.setString(5, status);
            p.setString(6, error);
            p.setString(7, ttsEngine);
            p.setString(8, json(speechParts));
            p.setString(9, Redactor.redact(json(toolCalls)));
            p.setString(10, json(avatarEvents));
            p.setString(11, json(speechCheck));
            p.setLong(12, messageId);
            p.executeUpdate();
        }
    }

    private static String json(Object value) {
        try {
            return value == null ? null : JSON.writeValueAsString(value);
        } catch (Exception e) {
            return null;
        }
    }

    public synchronized List<Map<String, Object>> conversations(int limit) throws SQLException {
        List<Map<String, Object>> out = new ArrayList<>();
        try (PreparedStatement p = db.prepareStatement("""
                SELECT c.id, c.started_at, c.prompt_version, c.model, COUNT(m.id) AS n,
                  (SELECT text FROM message WHERE conversation_id=c.id AND role='user' ORDER BY id LIMIT 1) AS first
                FROM conversation c LEFT JOIN message m ON m.conversation_id=c.id
                GROUP BY c.id ORDER BY c.id DESC LIMIT ?""")) {
            p.setInt(1, limit);
            try (ResultSet r = p.executeQuery()) {
                while (r.next()) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("id", r.getLong("id"));
                    row.put("startedAt", r.getString("started_at"));
                    row.put("promptVersion", r.getString("prompt_version"));
                    row.put("model", r.getString("model"));
                    row.put("messages", r.getInt("n"));
                    row.put("first", r.getString("first"));
                    out.add(row);
                }
            }
        }
        return out;
    }

    /** Full-text search over all messages (accent-insensitive). */
    public synchronized List<Map<String, Object>> search(String query, int limit) throws SQLException {
        List<Map<String, Object>> out = new ArrayList<>();
        String q = query.replaceAll("[\"*():^-]", " ").trim();
        if (q.isEmpty()) return out;
        StringBuilder match = new StringBuilder();
        for (String word : q.split("\\s+")) match.append('"').append(word).append("\"* ");
        try (PreparedStatement p = db.prepareStatement("""
                SELECT m.id, m.conversation_id, m.ts, m.role, m.text FROM message_fts f JOIN message m ON m.id=f.rowid
                WHERE message_fts MATCH ? ORDER BY m.id DESC LIMIT ?""")) {
            p.setString(1, match.toString().trim());
            p.setInt(2, limit);
            try (ResultSet r = p.executeQuery()) {
                while (r.next()) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    row.put("id", r.getLong(1));
                    row.put("conversationId", r.getLong(2));
                    row.put("ts", r.getString(3));
                    row.put("role", r.getString(4));
                    row.put("text", r.getString(5));
                    out.add(row);
                }
            }
        }
        return out;
    }

    private static final java.util.Set<String> COMMON = java.util.Set.of("what", "when", "where", "which", "about", "told", "tell", "said", "talk", "talked", "remember", "recall", "still", "last", "time", "that", "this",
            "with", "from", "have", "your", "were", "been", "they", "them", "then", "there", "other", "would", "could", "know", "aira", "pamatujes", "nepamatujes", "vzpominas", "nevzpominas", "vzpomenes", "minule", "rikal", "rikala", "rekl",
            "rekla", "povidal", "povidala", "jsem", "jsme", "mluvili", "bavili", "resili", "povidali", "kdyz", "jeste", "ktery", "ktera", "ktere", "neco", "jak", "jako", "proc", "tady", "bylo", "byla", "byli", "prosim", "treba", "tebe", "tobe");

    /** Lines of earlier talks about what {@code question} asks, oldest first; words match by their beginning (Czech endings). Nothing the user had forgotten. */
    public synchronized List<Map<String, Object>> recall(String question, java.util.Set<String> known, int limit) throws SQLException {
        StringBuilder match = new StringBuilder();
        for (String word : Utterances.normalize(question).split(" ")) if (word.length() > 3 && !COMMON.contains(word))
            match.append(match.isEmpty() ? "" : " OR ").append('"').append(word, 0, Math.max(4, word.length() - 3)).append("\"*");
        List<Map<String, Object>> out = new ArrayList<>();
        try (PreparedStatement p = db.prepareStatement("SELECT m.id, m.ts, m.role, m.text FROM message m "
                + (match.isEmpty() ? "WHERE m.role='user'" : "JOIN message_fts f ON m.id=f.rowid WHERE message_fts MATCH ? AND m.role IN ('user','assistant')")
                + " AND m.id > (SELECT user_version FROM pragma_user_version) ORDER BY " + (match.isEmpty() ? "" : "bm25(message_fts), ") + "m.id DESC LIMIT 60")) {
            if (!match.isEmpty()) p.setString(1, match.toString());
            try (ResultSet r = p.executeQuery()) {
                while (r.next() && out.size() < limit) {
                    String text = r.getString("text").strip();
                    if (text.isEmpty() || known.contains(text) || text.startsWith("(") || Utterances.asksToRecall(text)) continue;
                    out.add(Map.of("id", r.getLong("id"), "ts", r.getString("ts"), "role", r.getString("role"), "text", text));
                }
            }
        }
        out.sort(java.util.Comparator.comparingLong(row -> (Long) row.get("id")));
        return out;
    }

    /** She recalls nothing said before now; the stored talks stay for reading back. */
    public synchronized void forget() throws SQLException {
        try (Statement s = db.createStatement()) {
            long last;
            try (ResultSet r = s.executeQuery("SELECT COALESCE(MAX(id), 0) FROM message")) { r.next(); last = r.getLong(1); }
            s.execute("PRAGMA user_version = " + last);
        }
    }

    public synchronized List<Map<String, Object>> messages(long conversationId) throws SQLException {
        List<Map<String, Object>> out = new ArrayList<>();
        try (PreparedStatement p = db.prepareStatement("SELECT * FROM message WHERE conversation_id=? ORDER BY id")) {
            p.setLong(1, conversationId);
            try (ResultSet r = p.executeQuery()) {
                int cols = r.getMetaData().getColumnCount();
                while (r.next()) {
                    Map<String, Object> row = new LinkedHashMap<>();
                    for (int i = 1; i <= cols; i++) row.put(r.getMetaData().getColumnLabel(i), r.getObject(i));
                    out.add(row);
                }
            }
        }
        return out;
    }

    /** Export of one conversation: format txt, md or json. */
    public String export(long conversationId, String format) throws SQLException {
        List<Map<String, Object>> rows = messages(conversationId);
        if ("json".equals(format)) {
            ArrayNode arr = JSON.createArrayNode();
            for (Map<String, Object> row : rows) {
                ObjectNode n = JSON.valueToTree(row);
                for (String f : new String[] {"speech_parts", "tool_calls", "avatar_events", "speech_check"}) {
                    Object v = row.get(f);
                    if (v instanceof String s) {
                        try { n.set(f, JSON.readTree(s)); } catch (Exception ignored) { /* keep as text */ }
                    }
                }
                arr.add(n);
            }
            ObjectNode root = JSON.createObjectNode();
            root.put("conversationId", conversationId);
            root.set("messages", arr);
            return root.toPrettyString();
        }
        boolean md = "md".equals(format);
        StringBuilder out = new StringBuilder(md ? "# Konverzace " + conversationId + "\n\n" : "Konverzace " + conversationId + "\n\n");
        for (Map<String, Object> row : rows) {
            String who = switch (String.valueOf(row.get("role"))) {
                case "user" -> "Uživatel";
                case "assistant" -> "AIRA";
                default -> "Systém";
            };
            String status = String.valueOf(row.get("status"));
            String meta = row.get("ts") + (row.get("source") != null ? " · " + row.get("source") : "")
                    + (!"complete".equals(status) && !"null".equals(status) ? " · " + status : "")
                    + (row.get("total_ms") != null ? " · " + row.get("total_ms") + " ms" : "");
            if (md) out.append("**").append(who).append("** _(").append(meta).append(")_\n\n").append(row.get("text")).append("\n\n");
            else out.append(who).append(" (").append(meta).append("): ").append(row.get("text")).append("\n");
            if (row.get("tool_calls") != null && !"[]".equals(row.get("tool_calls"))) {
                out.append(md ? "> nástroje: `" : "  nástroje: ").append(row.get("tool_calls")).append(md ? "`\n\n" : "\n");
            }
        }
        return out.toString();
    }

    @Override public synchronized void close() throws SQLException { db.close(); }
}
