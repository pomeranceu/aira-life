// Which body animation is used in which situation. Selection is by situation and context (timers,
// what happened before), never random. Each list is used in order (round-robin) so variants rotate.
//
// Clip names: "Original_*" = the game's own clips baked into the VRM, "Mixamo: *" = FBX retargeted at
// runtime, "" = the relaxed procedural pose.

export const STATES = ['idle', 'listening', 'thinking', 'speaking', 'relaxed', 'sitting'];
export const EMOTIONS = ['neutral', 'happy', 'sad', 'angry', 'disgust', 'confused', 'surprised', 'relaxed', 'thinking'];

/** Base loop per state. `fadeIn` is the cross-fade into this state's clip. */
export const BASE = {
  // Stable neutral stance ('' = the procedural "Neutral" pose); all small motion comes from the
  // procedural layer. The Mixamo "Female Standing Pose" is a turned fashion pose, unusable as neutral.
  idle: { clips: [''], fadeIn: 0.8 },
  listening: { clips: [''], fadeIn: 0.6 },
  // Upper body of Mixamo "Thinking" (hand to chin), head/torso damped; the full clip turns and crosses legs.
  thinking: { clips: ['Thinking (upper body)'], fadeIn: 0.7 },
  speaking: { clips: [''], fadeIn: 0.6 },
  // The game's own idle: hand on hip, weight on one leg.
  relaxed: { clips: ['Original_Idle'], fadeIn: 1.0 },
  // Enter once and hold the last frame; leave through `exit`.
  sitting: { enter: 'Mixamo: Sitting down', exit: 'Mixamo: Sit To Stand', fadeIn: 0.6 },
};

/** One-shot gestures: played once over the base, then the base comes back. */
export const ONE_SHOTS = {
  greeting: { clips: ['Mixamo: Standing Greeting', 'Original_Greeting'], fadeIn: 0.4, fadeOut: 0.6 },
  thanks: { clips: ['Mixamo: Thankful'], fadeIn: 0.4, fadeOut: 0.6 },
  // Long idle only, with a cooldown: small self-care moves that keep a long-running display alive.
  // "Look Around" was removed after the 10-minute live run: deep bend, head turned up to 62 deg, legs
  // crossing and the tie flying off — too much for a character that is on screen all day.
  idleAction: { clips: ['Mixamo: Neck Stretching', 'Mixamo: Arm Stretching'],
    fadeIn: 0.7, fadeOut: 0.9 },
  // Only on an explicit request (e.g. "zatancuj si"), never automatically.
  dance: { clips: ['Mixamo: Rumba Dancing', 'Mixamo: Snake Hip Hop Dance', 'Mixamo: Breakdance Uprock Var 2'],
    fadeIn: 0.5, fadeOut: 0.8 },
};

/** Emotion reactions: face expression + posture (procedural) + optional gesture. */
export const REACTIONS = {
  happy: { expression: 'happy', gesture: null },
  sad: { expression: 'sad', gesture: null },
  angry: { expression: 'angry', gesture: null },
  disgust: { expression: 'disgust', gesture: null },
  confused: { expression: 'confused', gesture: null },
  surprised: { expression: 'surprised', gesture: null },
  relaxed: { expression: 'relaxed', gesture: null },
  thinking: { expression: 'thinking', gesture: null },
  neutral: { expression: null, gesture: null },
};

/** Clips kept in the catalog for later stages, not chosen automatically in P1. */
export const RESERVED = ['Mixamo: Walking', 'Mixamo: Female Start Walking', 'Mixamo: Female Stop Walking',
  'Mixamo: Laying Idle', 'Mixamo: Situp To Idle', 'Mixamo: Stand To Freehang', 'Mixamo: Waving',
  'Mixamo: Standing Greeting (1)', 'Mixamo: Female Standing Pose', 'Mixamo: Look Around'];

/** Timing rules for idle behaviour (seconds). */
export const IDLE_RULES = { firstActionAfter: 25, cooldown: 40 };
