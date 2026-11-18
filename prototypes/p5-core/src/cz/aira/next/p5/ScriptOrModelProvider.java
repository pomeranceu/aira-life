package cz.aira.next.p5;

import java.util.List;
import java.util.function.Consumer;

import cz.aira.ai.api.AiProviderException;
import cz.aira.ai.api.AiTypes.ChatDelta;
import cz.aira.ai.api.AiTypes.ChatMessage;
import cz.aira.ai.api.AiTypes.ChatRequest;
import cz.aira.ai.api.AiTypes.ChatResult;
import cz.aira.ai.api.AiTypes.ModelInfo;
import cz.aira.ai.api.AiTypes.ProviderHealth;
import cz.aira.ai.api.AiTypes.Role;
import cz.aira.ai.api.StreamingChatProvider;
import cz.aira.core.cancellation.CancellationToken;

/**
 * Test aid for repeatable measurements: a user message {@code SCRIPT:<reply>} is answered with exactly
 * {@code <reply>}, streamed in small chunks at about the pace of the local model (the rest of the path -
 * parser, segmenter, TTS, character window - is the real one). Any other message goes to the model.
 */
public final class ScriptOrModelProvider implements StreamingChatProvider {
    private static final String PREFIX = "SCRIPT:";
    private static final int CHUNK_CHARS = 4;
    private static final int CHUNK_MILLIS = 35; // ~30 tokens/s, measured qwen3.5:9b speed is similar

    private final StreamingChatProvider model;

    public ScriptOrModelProvider(StreamingChatProvider model) { this.model = model; }

    @Override public String id() { return model.id(); }
    @Override public ProviderHealth health() { return model.health(); }
    @Override public List<ModelInfo> listModels() throws AiProviderException { return model.listModels(); }
    @Override public boolean supportsTools(String name) { return model.supportsTools(name); }

    @Override public ChatResult streamChat(ChatRequest request, Consumer<ChatDelta> onDelta, CancellationToken token)
            throws AiProviderException {
        List<ChatMessage> messages = request.messages();
        ChatMessage last = messages.get(messages.size() - 1);
        if (last.role() != Role.USER || !last.content().startsWith(PREFIX)) return model.streamChat(request, onDelta, token);
        String reply = last.content().substring(PREFIX.length()).strip();
        long t0 = System.nanoTime();
        try {
            Thread.sleep(400); // the model's time to first token
            for (int i = 0; i < reply.length(); i += CHUNK_CHARS) {
                if (token.isCancelled()) return new ChatResult(reply.substring(0, i), List.of(), true, 400, millis(t0), 0);
                onDelta.accept(ChatDelta.text(reply.substring(i, Math.min(reply.length(), i + CHUNK_CHARS))));
                Thread.sleep(CHUNK_MILLIS);
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return new ChatResult("", List.of(), true, 400, millis(t0), 0);
        }
        return new ChatResult(reply, List.of(), false, 400, millis(t0), reply.length() / CHUNK_CHARS);
    }

    private static long millis(long t0) { return (System.nanoTime() - t0) / 1_000_000; }
}
