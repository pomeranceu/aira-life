// Animation catalog (P2). The data lives in catalog.json (id, source, layer, mask, loop, tags, weight,
// cooldown); this module loads it, resolves sources to clips and picks variants. Selection is by tag and
// context, never random: candidates that are usable here and not cooling down are taken in weighted
// round-robin order (least used relative to weight first), so variants rotate and nothing repeats in a row.
// The catalog is checked by tools/validate_catalog.py (schema, bones, files).

export const STATES = ['idle', 'listening', 'thinking', 'speaking', 'relaxed', 'sitting', 'lying', 'tummy', 'hugging', 'kneeling',
  'crossed', 'oneknee', 'elbows', 'leanback', 'wall'];
/** Lasting poses near the floor or against a wall: no full-body gestures (authored standing), and the camera comes down to her. */
export const LOW_STATES = ['lying', 'tummy', 'hugging', 'kneeling', 'crossed', 'oneknee', 'elbows', 'leanback', 'wall'];
export const EMOTIONS = ['neutral', 'happy', 'sad', 'angry', 'disgust', 'confused', 'surprised', 'relaxed', 'thinking'];

/** Emotion reactions: face expression + posture (procedural); `tag` = optional gesture tag. */
export const REACTIONS = {
  happy: { expression: 'happy' },
  sad: { expression: 'sad', tag: 'emotion:sad' },
  angry: { expression: 'angry', tag: 'emotion:angry' },
  disgust: { expression: 'disgust' },
  confused: { expression: 'confused', tag: 'emotion:confused' },
  surprised: { expression: 'surprised', tag: 'emotion:surprised' },
  relaxed: { expression: 'relaxed' },
  thinking: { expression: 'thinking' },
  neutral: { expression: null },
};

/** Timing rules (seconds). Deterministic cycles instead of random intervals. */
export const RULES = {
  idleActionAfter: 30, idleActionCooldown: 55, // a scene now and then; in between only weight, sway and glances (flow.js)
  idleVariantEvery: [38, 55, 46], // where she has her arms while idle
  backchannelEvery: [30, 42, 36], // small nods while listening
  sentenceGap: 7, // minimum time between two sentence gestures while speaking
};

/** What she does with nothing to do: a few movements that belong together and run into each other, [id, how].
 * `-over` = a recorded one, laid over her own legs, so that her weight and steps go on under it. */
export const SCENES = [
  [['yawn'], ['stretch-up'], ['roll-head', { scale: 0.7 }]],
  [['look-up'], ['look-behind', { scale: 0.7 }], ['lean-in']],
  [['doze-off'], ['stretch-up']],
  [['look-at-hands'], ['fix-hair'], ['sway', { scale: 0.8 }]],
  [['stretch-sides'], ['stretch-back'], ['look-up', { scale: 0.6 }]],
  [['tie-shoe'], ['look-up', { scale: 0.6 }]],
  [['look-around-over'], ['sway', { scale: 0.7 }]],
  [['sway'], ['fix-hair'], ['look-up', { scale: 0.7 }]],
  [['sneeze'], ['look-sides', { scale: 0.8 }]],
  [['tiptoe'], ['look-behind', { scale: 0.6 }], ['sway', { scale: 0.7 }]],
  [['stretch-arms-over'], ['roll-head', { scale: 0.6 }]],
  [['look-up', { scale: 0.6 }], ['giddy'], ['sway', { scale: 0.7 }]],
  [['look-behind', { scale: 0.8 }], ['turn-around'], ['fix-hair']],
  [['stretch-back'], ['roll-head', { scale: 0.7 }], ['look-at-hands']],
  [['shiver'], ['warm-hands']],
  [['touch-toes'], ['stretch-up'], ['fix-hair']],
  [['stretch-neck-over'], ['look-up', { scale: 0.6 }]],
  [['look-at-hands'], ['cast-spell'], ['hover']],
  [['sway', { scale: 0.8 }], ['twirl'], ['lean-in']],
  [['look-sides', { scale: 0.8 }], ['impatient']],
  [['march'], ['fix-hair']],
  [['tap-fingers'], ['look-up', { scale: 0.7 }]],
  [['feel-hot'], ['roll-head', { scale: 0.6 }]],
];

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
