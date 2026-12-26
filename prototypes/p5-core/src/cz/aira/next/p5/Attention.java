package cz.aira.next.p5;

import java.util.function.Consumer;
import java.util.function.LongSupplier;
import java.util.regex.Pattern;

/**
 * Decides which voice utterances are meant for AIRA. Asleep, she lets everything pass by unless she hears her name (or the
 * window reports three claps); then she listens without the name until it is quiet for a while or the user says goodbye.
 */
final class Attention {
    static final long AWAKE_MS = 180_000; // 30 s fell asleep in the middle of a talk (live use 2026-12-26)
    // Forms Whisper writes for a called "Airo": Aira, Airo, Ajro, Hairo, Airu, Jero, Airobo.
    private static final Pattern NAME = Pattern.compile("\\b(h?a[iy]+r[aou]\\w{0,4}|h?ajr[aou]|jero|e?ira|ayra|eyra)\\b");
    private static final Pattern GOODBYE = Pattern.compile(
            "(tak |jo |dobre |diky |dekuju |airo |aira |zatim )*(to je (vse|vsechno)|uz nic|nic uz|muzes (jit )?spat|bez spat|dobrou noc|uz te nepotrebuju|spi)( diky| dekuju| airo| aira| zatim)*"
                    + "|(ok |okay |thanks |thank you |well )*(that s all|that is all|that will be all|nothing else|good night|go to sleep|bye|goodbye)( aira| thanks| thank you| for now)*");

    private final LongSupplier clock;
    private final Consumer<Boolean> onChange;
    private boolean awake;
    private boolean startedAwake;
    private long until;

    /** @param clock milliseconds; {@code onChange} hears true when she wakes up and false when she falls asleep */
    Attention(LongSupplier clock, Consumer<Boolean> onChange) {
        this.clock = clock;
        this.onChange = onChange;
    }

    synchronized boolean awake() { return awake; }

    synchronized void wake() {
        until = clock.getAsLong() + AWAKE_MS;
        set(true);
    }

    synchronized void sleep() {
        startedAwake = false;
        set(false);
    }

    /** The user started to talk: what they are saying still counts if she falls asleep before its transcript arrives. */
    synchronized void userStarts() { startedAwake = awake; }

    static boolean named(String text) { return NAME.matcher(Utterances.normalize(text)).find(); }

    /** True when this utterance is for her. */
    synchronized boolean accepts(String text) {
        String n = Utterances.normalize(text);
        if (!awake && !startedAwake && !named(text)) return false;
        if (GOODBYE.matcher(n).matches()) sleep(); // she still answers this one
        else wake();
        return true;
    }

    /** Called about once a second; the quiet time counts from the end of her own speech. */
    synchronized void tick(boolean speaking) {
        if (!awake) return;
        if (speaking) until = clock.getAsLong() + AWAKE_MS;
        else if (clock.getAsLong() >= until) set(false);
    }

    private void set(boolean value) {
        if (awake == value) return;
        awake = value;
        onChange.accept(value);
    }
}
