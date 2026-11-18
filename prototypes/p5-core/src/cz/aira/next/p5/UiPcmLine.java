package cz.aira.next.p5;

import cz.aira.voice.audio.AudioOutputService.PcmLine;
import cz.aira.voice.tts.TtsProvider.PcmFormat;

/**
 * AIRA's audio output "device" is the character window: plugged into the unchanged
 * {@code AudioOutputService} through its {@code PcmLine} interface. The window plays the PCM with WebAudio
 * (and analyses it for the lips) and acknowledges how many bytes it has played; this line keeps the
 * core's playback thread in step with that, so everything that depends on "AIRA is speaking" (barge-in gate,
 * speech started/finished events) follows the sound that is really heard.
 * <ul>
 *   <li>write: sends the PCM, but never more than {@link #LEAD_MS} ahead of what the window played;</li>
 *   <li>drain: waits until the window has played everything sent;</li>
 *   <li>flush: tells the window to go silent now (Stop, barge-in) and forgets the counters.</li>
 * </ul>
 */
public final class UiPcmLine implements PcmLine {
    static final int LEAD_MS = 500;
    private static final long DRAIN_SLACK_MS = 3000;

    /** Shared by all lines (one character window): bytes sent and bytes the window reported as played. */
    public static final class Counter {
        private final Object lock = new Object();
        private long sent;
        private long played;
        private long generation;

        public void played(long generationOfWindow, long bytes) {
            synchronized (lock) {
                if (generationOfWindow != generation) return; // ack from before a flush
                played = Math.max(played, bytes);
                lock.notifyAll();
            }
        }

        long newGeneration() {
            synchronized (lock) {
                generation++;
                sent = 0;
                played = 0;
                lock.notifyAll();
                return generation;
            }
        }
    }

    public interface Window {
        void pcm(long generation, byte[] data, int offset, int length);
        void flush(long generation);
    }

    private final Counter counter;
    private final Window window;
    private int bytesPerSecond = 48_000;

    public UiPcmLine(Counter counter, Window window) {
        this.counter = counter;
        this.window = window;
    }

    @Override public void open(PcmFormat format) { bytesPerSecond = format.sampleRate() * format.bytesPerFrame(); }

    @Override public void write(byte[] data, int offset, int length) {
        long lead = (long) bytesPerSecond * LEAD_MS / 1000;
        long generation;
        synchronized (counter.lock) {
            generation = counter.generation;
            try {
                while (counter.generation == generation && counter.sent - counter.played > lead) counter.lock.wait(50);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return;
            }
            if (counter.generation != generation) return; // flushed while waiting
            counter.sent += length;
        }
        window.pcm(generation, data, offset, length);
    }

    @Override public void flush() {
        window.flush(counter.newGeneration());
    }

    @Override public void drain() {
        synchronized (counter.lock) {
            long generation = counter.generation;
            long limit = System.currentTimeMillis() + counter.sent * 1000L / Math.max(1, bytesPerSecond) + DRAIN_SLACK_MS;
            try {
                while (counter.generation == generation && counter.played < counter.sent && System.currentTimeMillis() < limit) {
                    counter.lock.wait(20);
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            }
        }
    }

    @Override public void close() { }
}
