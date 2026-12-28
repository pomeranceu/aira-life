// Animation catalog (P2). The data lives in catalog.json (id, source, layer, mask, loop, tags, weight,
// cooldown); this module loads it, resolves sources to clips and picks variants. Selection is by tag and
// context, never random: candidates that are usable here and not cooling down are taken in weighted
// round-robin order (least used relative to weight first), so variants rotate and nothing repeats in a row.
// The catalog is checked by tools/validate_catalog.py (schema, bones, files).

export const STATES = ['idle', 'listening', 'thinking', 'speaking', 'relaxed', 'sitting', 'lying', 'tummy', 'hugging', 'kneeling'];
/** Poses near the floor: no full-body gestures (authored standing), and the camera comes down to her. */
export const LOW_STATES = ['lying', 'tummy', 'hugging', 'kneeling'];
export const EMOTIONS = ['neutral', 'happy', 'sad', 'angry', 'disgust', 'confused', 'surprised', 'relaxed', 'thinking'];

/** Emotion reactions: face expression + posture (procedural); `tag` = optional gesture tag. */
export const REACTIONS = {
  happy: { expression: 'happy' },
  sad: { expression: 'sad' },
  angry: { expression: 'angry' },
  disgust: { expression: 'disgust' },
  confused: { expression: 'confused' },
  surprised: { expression: 'surprised' },
  relaxed: { expression: 'relaxed' },
  thinking: { expression: 'thinking' },
  neutral: { expression: null },
};

/** Timing rules (seconds). Deterministic cycles instead of random intervals. */
export const RULES = {
  idleActionAfter: 40, idleActionCooldown: 70, // a little thing now and then (the user, 2026-12-28: more often was annoying)
  idleVariantEvery: [130, 170, 150], // stance changes while idle
  backchannelEvery: [30, 42, 36], // small nods while listening
  sentenceGap: 7, // minimum time between two sentence gestures while speaking
};

/** Old P1 gesture names -> tags. */
export const GESTURE_ALIASES = { greeting: 'action:greet', thanks: 'action:thanks', idleAction: 'idle:action',
  dance: 'action:dance', wave: 'action:wave' };

export class Catalog {
  constructor(data) {
    this.data = data;
    this.entries = data.animations;
    this.uses = new Map();
    this.lastUsed = new Map();
    for (const e of this.entries) e.maskSpec = data.masks[e.mask] ?? null;
  }

  static async load(url = './src/catalog.json') {
    return new Catalog(await (await fetch(url)).json());
  }

  get(id) { return this.entries.find((e) => e.id === id); }

  byTag(tag) { return this.entries.filter((e) => e.tags.includes(tag)); }

  get tags() { return [...new Set(this.entries.flatMap((e) => e.tags))].sort(); }

  /**
   * Adds files found in the VRMA folder that the catalog does not mention: each becomes an upper-body
   * gesture tagged `action:<file name>` and `custom`, so a dropped-in file works without code changes.
   */
  addFolderFiles(files) {
    const known = new Set(this.entries.map((e) => e.source));
    for (const file of files) {
      if (known.has(`vrma:${file}`)) continue;
      const name = file.replace(/\.vrma$/i, '').toLowerCase().replace(/[^a-z0-9]+/g, '-');
      this.entries.push({ id: `vrma-${name}`, source: `vrma:${file}`, layer: 'gesture', mask: 'upperBody',
        maskSpec: this.data.masks.upperBody, loop: false, weight: 1, cooldown: 5, fadeIn: 0.4, fadeOut: 0.6,
        tags: [`action:${name}`, 'custom'], auto: true });
    }
  }

  /** Variant for `tag` usable here and not cooling down (or null). Marks it used. */
  pick(tag, now, usable = () => true, { ignoreCooldown = false } = {}) {
    const ready = this.byTag(tag).filter((e) => e.clip !== undefined && usable(e)
      && (ignoreCooldown || now - (this.lastUsed.get(e.id) ?? -Infinity) >= (e.cooldown ?? 0)));
    if (!ready.length) return null;
    const score = (e) => (this.uses.get(e.id) ?? 0) / (e.weight ?? 1);
    const best = ready.reduce((a, b) => (score(b) < score(a) ? b : a));
    this.uses.set(best.id, (this.uses.get(best.id) ?? 0) + 1);
    this.lastUsed.set(best.id, now);
    return best;
  }
}
