// P5: the character window as a client of AIRA's core (prototypes/p5-core), ?core=<port>&token=<token>.
//
// The core streams each reply sentence by sentence: speech.begin (text, cues, voice) -> binary PCM in playback
// order -> speech.end (bytes). This module plays the PCM on WebAudio's clock and drives the character FROM
// THAT CLOCK: a sentence's gestures, emotion and sentence-type gesture are fired when that sentence is
// actually heard, the mouth comes from wLipSync (P3) on the same audio, and the state follows what is
// heard (speaking from the first audible sample, idle a moment after the last one). It acknowledges played
// bytes, so the core's notion of "AIRA is speaking" (barge-in gate) follows the real sound. speech.flush
// (Stop, barge-in, new question) silences everything at once.
import { voiceContext } from './speech.js';
import { parseCues } from './cues.js';
import { NO_SEAT } from './walk.js';
import { EMOTIONS, REACTIONS } from './catalog.js';

// Co-speech gestures the model may put into a sentence ([[action:x]]) -> catalog tags. The first block is
// advertised to the core (avatar.capabilities); the rest are AIRA's older names, still understood.
const GESTURE_TAG = { nod: 'action:nod', shake: 'action:shake', tilt: 'action:tilt', shrug: 'action:shrug',
  explain: 'action:explain', wave: 'action:wave', thanks: 'action:thanks', celebrate: 'action:celebrate',
  greet: 'action:greet' };
const ACTION_TAG = { ...GESTURE_TAG, greeting: 'action:greet', think: 'action:tilt', look: 'action:tilt',
  stretch: 'action:stretch' };
// Longer actions the model starts with the avatar_action tool (core: AvatarBridge). entry = one catalog
// animation, tag = the catalog picks a variant, posture = a lasting position, walk = walk.js (`gait` = how she goes), prop = props.js, face = only her face for a while,
// legs = on the edge of a window. The settings show them all as buttons (settings.js).
const KNEES_UP = ['oneknee', 'elbows', 'leanback']; // a long gown stands up over the knees, in front of her face and hands
export const BODY_ACTIONS = {
  dance: { tag: 'action:dance', description: 'zatančí, vybere jeden ze svých tanců' },
  dance_rumba: { entry: 'dance-rumba', description: 'tanec rumba' },
  dance_snake: { entry: 'dance-snake', description: 'hadí tanec' },
  dance_uprock: { entry: 'dance-uprock', description: 'hip-hopový tanec uprock' },
  dance_samba: { entry: 'dance-samba', description: 'samba' },
  dance_anime: { entry: 'dance-anime', description: 'anime tanec' },
  dance_silly: { entry: 'dance-silly', description: 'bláznivý tanec' },
  dance_soul: { entry: 'dance-soul', description: 'soulový tanec s otočkou' },
  dance_idol: { entry: 'dance-idol', description: 'tanec jako japonský idol, končí srdíčkem z rukou' },
  dance_disco: { entry: 'dance-disco', description: 'disko, prst ke stropu a k boku' },
  dance_star: { entry: 'dance-star', description: 'tanec popové hvězdy, úkroky a ruka vysoko, končí srdíčkem' },
  stretch: { tag: 'action:stretch', description: 'protáhne se' },
  bow: { entry: 'thanks-bow', description: 'ukloní se' },
  greet_bow: { entry: 'greeting-wave-bow', description: 'zamává a ukloní se na pozdrav' },
  celebrate: { tag: 'action:celebrate', description: 'zajásá s rukama nahoře' },
  curtsy: { entry: 'curtsy', description: 'udělá pukrle' },
  twirl: { entry: 'twirl', description: 'udělá piruetu, zatočí se na špičce' },
  hop: { entry: 'hop', description: 'radostně poskočí' },
  fix_hair: { entry: 'fix-hair', description: 'upraví si vlasy' },
  pout: { entry: 'pout', description: 'založí ruce a uraženě se odvrátí' },
  touch_toes: { entry: 'touch-toes', description: 'předkloní se a dotkne se špiček' },
  yawn: { entry: 'yawn', description: 'zívne s rukou před pusou' },
  look_behind: { entry: 'look-behind', description: 'ohlédne se za sebe' },
  lean_in: { entry: 'lean-in', description: 'zvědavě se nakloní k uživateli' },
  look_at_hands: { entry: 'look-at-hands', description: 'prohlédne si ruce a nehty' },
  turn_around: { entry: 'turn-around', description: 'otočí se zády, ohlédne se a vrátí se' },
  sway: { entry: 'sway', description: 'pohupuje se ze strany na stranu s rukama za zády' },
  tiptoe: { entry: 'tiptoe', description: 'zhoupne se na špičky' },
  look_around: { entry: 'look-around', description: 'rozhlédne se kolem' },
  impatient: { entry: 'impatient', description: 'založí ruce, bubnuje prsty a podupává netrpělivostí' },
  tap_fingers: { entry: 'tap-fingers', description: 'opře si tvář o ruku a ťuká prsty' },
  fidget_feet: { entry: 'fidget-feet', description: 'vrtí nohama' },
  look_sides: { entry: 'look-sides', description: 'podívá se na jednu a na druhou stranu' },
  disapprove: { entry: 'disapprove', description: 'zavrtí hlavou a zahrozí prstem' },
  beckon: { entry: 'beckon', description: 'přivolá uživatele rukou k sobě' },
  wake_up: { entry: 'wake-up', description: 'promne si oči a protáhne se jako po probuzení' },
  stomp: { entry: 'stomp', description: 'vztekle si dupne' },
  dizzy: { entry: 'dizzy', description: 'zamotá se jí hlava' },
  push_button: { entry: 'push-button', description: 'zmáčkne prstem tlačítko před sebou' },
  scratch_head: { entry: 'scratch-head', description: 'zmateně se poškrábe na hlavě' },
  startle: { entry: 'startle', description: 'lekne se a dá si ruce před pusu' },
  slump: { entry: 'slump', description: 'smutně svěsí hlavu a ramena' },
  fist_pump: { entry: 'fist-pump', description: 'vítězně zatne pěst' },
  poke_cheeks: { entry: 'poke-cheeks', description: 'roztomilá póza: nakloní hlavu, dá si prsty na tváře a zčervená' },
  laugh_belly: { entry: 'laugh-belly', description: 'rozesměje se, až se ohne a drží se za břicho' },
  cat_paws: { entry: 'cat-paws', description: 'udělá kočičku: zvedne packy a pohupuje boky' },
  excited: { entry: 'excited', description: 'nadšením se třese s pěstmi u hrudi' },
  squat: { entry: 'squat', description: 'dřepne si a obejme si kolena' },
  pet_cat: { entry: 'pet-cat', description: 'dřepne si a hladí kočku na zemi' },
  wave_big: { entry: 'wave-big', description: 'zamává celou rukou vysoko nad hlavou' },
  plead: { entry: 'plead', description: 'prosí se sepnutýma rukama' },
  cry: { entry: 'cry', description: 'rozpláče se a utírá si slzy' },
  idol_pose: { entry: 'idol-pose', description: 'vystřihne tři pózy jako idol, nakonec véčko u oka' },
  heart_hands: { entry: 'heart-hands', description: 'ukáže z rukou srdíčko a zvedne nožku' },
  punch: { entry: 'punch', description: 'postaví se do střehu a dá dvě rány pěstí' },
  high_kick: { entry: 'high-kick', description: 'vysoko kopne jako bojovnice' },
  out_of_breath: { entry: 'out-of-breath', description: 'zadýchaně se opře o kolena a otře si čelo' },
  jump_high: { entry: 'jump-high', description: 'vyskočí vysoko s rukama od sebe' },
  shy_foot: { entry: 'shy-foot', description: 'stydlivě kreslí špičkou po zemi s rukama za zády' },
  trip: { entry: 'trip', description: 'zakopne, srovná krok a rozhlédne se, jestli to někdo neviděl' },
  check_around: { entry: 'check-around', description: 'nervózně kouká na obě strany, jestli se někdo nedívá' },
  stretch_floor: { entry: 'stretch-floor', description: 'rozkročí se, předkloní se až na zem a pak se zakloní' },
  hug: { entry: 'hug', description: 'otevře náruč a obejme' },
  slap: { entry: 'slap', description: 'dá facku do vzduchu' },
  present: { entry: 'present', description: 's rukou na srdci ukáže stranou, jako když něco představuje' },
  high_five: { entry: 'high-five', description: 'nastaví dlaň a s výskokem si plácne' },
  touched: { entry: 'touched', description: 'dojatě si dá ruce před pusu a pak na srdce' },
  shiver: { entry: 'shiver', description: 'třese se zimou a obejme se' },
  go_for_it: { entry: 'go-for-it', description: 'povzbudí uživatele: dvakrát zatne pěsti a jednu vystřelí nahoru' },
  dodge: { entry: 'dodge', description: 've střehu uhne na jednu a na druhou stranu' },
  ouch: { entry: 'ouch', description: 'schová si hlavu do dlaní a přikrčí se, jako by ji něco bouchlo' },
  tie_shoe: { entry: 'tie-shoe', description: 'poklekne a zaváže si botu' },
  cup_ear: { entry: 'cup-ear', description: 'dá si ruku k uchu a nastaví ho, aby lépe slyšela' },
  march: { entry: 'march', description: 'pochoduje na místě' },
  hero_landing: { entry: 'hero-landing', description: 'vyskočí a dopadne na koleno s pěstí na zemi jako superhrdinka' },
  hover: { entry: 'hover', description: 'vznese se, sedne si do vzduchu a klátí nohama' },
  cast_spell: { entry: 'cast-spell', description: 'nakreslí ve vzduchu kruh a sešle kouzlo' },
  giddy: { entry: 'giddy', description: 'blahem se rozplývá: ruce za sebe, nožka nahoru, obličej k nebi' },
  sneeze: { entry: 'sneeze', description: 'nadechuje se a kýchne, až jí nožka vyletí' },
  double_peace: { entry: 'double-peace', description: 'rozkročí se a ukáže dvě véčka u očí' },
  thumbs_up: { entry: 'thumbs-up', description: 'ukáže palec nahoru' },
  shush: { entry: 'shush', description: 'dá si prst na rty a tajnůstkářsky se nakloní' },
  proud: { entry: 'proud', description: 'postaví se hrdě s rukama v bok' },
  feel_hot: { entry: 'feel-hot', description: 'otře si čelo a ovívá se rukama, jako by jí bylo vedro' },
  doze_off: { entry: 'doze-off', description: 'klimbá vestoje, hlava jí padá a pak se škubnutím probere' },
  sing: { entry: 'sing', description: 'pohyby zpěvačky: ruka na srdci, natahuje se k publiku, pěst k nebi' },
  give_gift: { entry: 'give-gift', description: 'stydlivě něco schovává za zády a pak to oběma rukama podá' },
  warm_hands: { entry: 'warm-hands', description: 'dýchá si do studených rukou a mne je' },
  facepalm: { entry: 'facepalm', description: 'plácne se do čela' },
  stretch_up: { entry: 'stretch-up', description: 'protáhne se nahoru' },
  stretch_sides: { entry: 'stretch-sides', description: 'protáhne se do stran' },
  stretch_back: { entry: 'stretch-back', description: 'protáhne si záda' },
  stretch_arms: { entry: 'stretch-arms', description: 'protáhne si paže' },
  stretch_neck: { entry: 'stretch-neck', description: 'protáhne si krk' },
  roll_head: { entry: 'roll-head', description: 'zakrouží hlavou' },
  look_up: { entry: 'look-up', description: 'podívá se nahoru' },
  wave: { entry: 'wave', description: 'zamává' },
  thank: { entry: 'thanks-hand', description: 'poděkuje rukou' },
  nod: { entry: 'nod', description: 'přikývne' },
  shake_head: { entry: 'shake', description: 'zavrtí hlavou' },
  tilt_head: { entry: 'tilt-question', description: 'nakloní hlavu na stranu' },
  shrug: { entry: 'shrug', description: 'pokrčí rameny' },
  explain: { entry: 'explain-both', description: 'rozhodí rukama, jako když něco vysvětluje' },
  fall_flat: { walk: 'flat', description: 'plácne sebou na břicho a zase vstane' },
  face_smile: { face: 'happy', description: 'usměje se' },
  face_giggle: { face: 'giggle', description: 'tiše se chichotá a červená se' },
  face_blush: { face: 'blush', description: 'začervená se' },
  face_sad: { face: 'sad', description: 'zatváří se smutně' },
  face_angry: { face: 'angry', description: 'zamračí se' },
  face_surprised: { face: 'surprised', description: 'zatváří se překvapeně' },
  face_confused: { face: 'confused', description: 'zatváří se zmateně' },
  face_thinking: { face: 'thinking', description: 'zatváří se zamyšleně' },
  look_far: { prop: 'peer', description: 'vyhlíží do dálky' },
  headphones: { prop: 'phones', seconds: 2.5, description: 'nasadí si sluchátka' },
  write_notes: { prop: 'write', description: 'vytáhne bloček a tužku a píše' },
  type_laptop: { prop: 'type', description: 'píše na notebooku' },
  read_book: { prop: 'read', description: 'čte si v knížce' },
  look_closely: { prop: 'search', description: 'prohlíží si něco lupou' },
  walk_right: { walk: 'right', description: 'dojde k pravému okraji obrazovky' },
  walk_left: { walk: 'left', description: 'dojde k levému okraji obrazovky' },
  walk_across: { walk: 'across', description: 'přejde přes obrazovku na druhou stranu' },
  walk_middle: { walk: 'middle', description: 'dojde doprostřed obrazovky' },
  walk_model: { walk: 'across', gait: 'walk-model', description: 'projde se jako modelka s rukou v bok' },
  walk_happy: { walk: 'across', gait: 'walk-happy', description: 'přejde vesele a mává rukama ze strany na stranu' },
  walk_shy: { walk: 'across', gait: 'walk-shy', description: 'přejde stydlivě s rukama u hrudi' },
  walk_run_cute: { walk: 'across', gait: 'walk-run-cute', description: 'přeběhne obrazovku roztomile s pěstmi u ramen' },
  walk_run: { walk: 'across', gait: 'walk-run', description: 'přeběhne obrazovku' },
  walk_skip: { walk: 'across', gait: 'walk-skip', description: 'přejde obrazovku poskakováním' },
  step_right: { walk: 'step-right', description: 'udělá pár kroků doprava' },
  step_left: { walk: 'step-left', description: 'udělá pár kroků doleva' },
  sit_window: { walk: 'window', description: 'vyleze po otevřeném okně nahoru a sedne si na jeho horní okraj' },
  get_down: { walk: 'down', description: 'sleze z okna: vytáhne deštník a snese se na zem' },
  legs_cross: { legs: 'crossed', description: 'na okně si přehodí nohu přes nohu' },
  legs_swing: { legs: 'swinging', description: 'na okně nechá nohy volně viset' },
  legs_kick: { legs: 'kicking', description: 'na okně kope nohama' },
  giant: { walk: 'giant', description: 'na chvíli vykoukne zespodu obrazovky jako obr' },
  other_screen: { walk: 'screen', description: 'přeskočí na druhý monitor' },
  sit_down: { posture: 'sitting', description: 'sedne si a zůstane sedět' },
  lie_down: { posture: 'lying', description: 'lehne si na bok a schoulí se' },
  lie_on_tummy: { posture: 'tummy', description: 'lehne si na bříško a opře se o lokty' },
  hug_knees: { posture: 'hugging', description: 'sedne si na zem a obejme si kolena' },
  kneel: { posture: 'kneeling', description: 'klekne si' },
  sit_crossed: { posture: 'crossed', description: 'sedne si na zem do tureckého sedu' },
  sit_one_knee: { posture: 'oneknee', description: 'sedne si na zem a obejme si jedno koleno' },
  sit_elbows: { posture: 'elbows', description: 'sedne si na zem, lokty na kolena a hlavu do dlaní' },
  sit_back: { posture: 'leanback', description: 'sedne si na zem a opře se dozadu o ruce' },
  lean_wall: { posture: 'wall', description: 'opře se zády o zeď se založenýma rukama' },
  stand_up: { posture: null, description: 'vstane nebo přestane tančit, vrátí se do běžného postoje' },
  relax: { posture: 'relaxed', description: 'uvolněný postoj s rukou v bok' },
};
/** Two frames later, or after 200 ms: a covered window draws no frames and the core waited 6 s for the answer (2026-12-26). */
function twoFrames(fn) {
  let done = false;
  const once = () => { if (!done) { done = true; fn(); } };
  requestAnimationFrame(() => requestAnimationFrame(once));
  setTimeout(once, 200);
}
const letters = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const AHEAD = 0.25; // s: the body gets going before the word that names it
const FACE_FOR = 7; // s
const ACTION_FALLBACK_MS = 1200; // an action waits for the next heard sentence at most this long
const STATE_KEEPS_POSTURE = ['speaking', 'thinking', 'listening', 'idle'];
const SCHEDULE_AHEAD = 0.08; // s of buffer before the first chunk of a burst plays (network jitter)
const THINK_AFTER = 0.25; // s: the thinking pose only when the answer does not start sounding sooner
const IDLE_AFTER = 0.7; // s after the last audible sample before the body leaves "speaking"
const CHARS_PER_SECOND = 14; // duration estimate of a sentence whose length is not known yet

const CONNECT_TIMEOUT_MS = 5000; // the core must answer the WebSocket within this
const RETRY_MS = 3000; // next attempt after a failed or lost connection

export class CoreLink {
  constructor({ url, director, speech, life, onStatus = () => {} }) {
    this.url = url;
    this.director = director;
    this.speech = speech;
    this.life = life;
    this.onStatus = onStatus;
    this.log = [];
    this.words = []; // what she is saying now, sentence by sentence (spoken())
    this.gen = null; // generation of the core's audio stream; taken from the first frame after (re)connecting
    this.sentences = []; // announced, not finished playing
    this.pending = []; // speech messages and PCM received while the browser keeps audio locked (in order)
    this.sources = [];
    this.timers = new Set();
    this.timeline = []; // [graphTime, energy] of scheduled audio, for the RMS fallback and measurements
    this.scheduleAhead = SCHEDULE_AHEAD;
    this.nextTime = 0;
    this.scheduledBytes = 0;
    this.byteMarks = []; // [heardEndTime, cumulativeBytes]
    this.speakingSince = null;
    this.ws = null;
    this.connected = false;
    this.ackTimer = setInterval(() => this.ack(), 40);
  }

  /** Never blocks and never waits for audio: connection and audio unlock run on their own. */
  start() {
    this.speech.ctx ??= voiceContext();
    this.watchAudio();
    if (this.speech.mode === 'wlipsync') {
      this.speech.lipsFor('pocket', 'cs').catch((err) => this.mark('error', { message: `lip-sync: ${err.message}` }));
    }
    this.connect();
  }

  status(text, kind) {
    this.statusText = text;
    this.mark('status', { text, kind });
    this.onStatus(text, kind);
  }

  /** Shows the overall state: connection first, then whether the voice is waiting for a click. */
  showState() {
    if (!this.connected) return;
    if (this.audioOn) this.status('Připojeno k jádru AIRY', 'ok');
    else this.status('Připojeno · klikni do stránky nebo stiskni klávesu – zapne se hlas AIRY', 'warn');
  }

  connect() {
    clearTimeout(this.retryTimer);
    this.status('Připojuji k jádru AIRY…', 'info');
    const ws = new WebSocket(this.url);
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    const timeout = setTimeout(() => { if (ws.readyState !== 1) ws.close(); }, CONNECT_TIMEOUT_MS);
    ws.onopen = () => {
      clearTimeout(timeout);
      this.connected = true;
      this.gen = null;
      this.mark('connected', { outputLatencyMs: Math.round((this.ctx.outputLatency || 0) * 1000),
        audioDelayMs: Math.round(this.speech.audioDelay * 1000) });
      this.send({ type: 'avatar.capabilities', ...this.capabilities() });
      this.sendState();
      this.showState();
    };
    ws.onmessage = (e) => (typeof e.data === 'string' ? this.onJson(JSON.parse(e.data)) : this.onBinary(e.data));
    ws.onclose = (e) => {
      clearTimeout(timeout);
      if (this.ws !== ws) return;
      const wasConnected = this.connected;
      this.connected = false;
      if (wasConnected) this.onFlush({ gen: null, reason: 'disconnected' }); // the core stopped the turn too
      const port = new URL(this.url).port;
      const why = e.code === 4401 ? 'odmítlo token' : wasConnected ? 'spojení se přerušilo' : 'neodpovídá';
      this.mark('disconnected', { code: e.code, wasConnected });
      this.status(`Jádro AIRY (port ${port}) ${why} – další pokus za ${RETRY_MS / 1000} s. Postava běží samostatně.`, 'error');
      if (e.code !== 4401) this.retryTimer = setTimeout(() => this.connect(), RETRY_MS);
    };
  }

  get audioOn() { return this.ctx?.state === 'running'; }

  /**
   * Browsers start audio only after a user gesture. Until then nothing is played and nothing is lost:
   * speech messages and PCM wait in `pending` in their order; the first click or key starts the audio and
   * plays the queue. Listeners are capture-phase on the window, so any click on the page counts.
   */
  watchAudio() {
    const unlock = (e) => {
      this.mark('gesture', { type: e?.type, audio: this.ctx.state });
      if (this.audioOn) return;
      this.ctx.resume().then(() => {
        if (!this.audioOn) return;
        window.removeEventListener('pointerdown', unlock, true);
        window.removeEventListener('keydown', unlock, true);
        this.mark('audio.unlocked', { queued: this.pending.length });
        this.drainPending();
        this.showState();
      }).catch((err) => this.mark('error', { message: `audio: ${err.message}` }));
    };
    this.ctx.onstatechange = () => {
      this.mark('audio.state', { state: this.ctx.state });
      if (this.audioOn) this.drainPending();
      this.showState();
    };
    if (this.audioOn) return;
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    this.ctx.resume().catch(() => {}); // allowed without a gesture in some setups (Electron, autoplay policy)
  }

  drainPending() {
    const queue = this.pending;
    this.pending = [];
    for (const item of queue) {
      if (item.json) this.onSpeechJson(item.json);
      else this.onPcm(item.pcm);
    }
  }

  onBinary(buffer) {
    if (!this.audioOn || this.pending.length) this.pending.push({ pcm: buffer });
    else this.onPcm(buffer);
  }

  mark(ev, extra = {}) {
    this.log.push({ t: +performance.now().toFixed(1), ev, ...extra });
    if (this.log.length > 4000) this.log.splice(0, 1000);
  }

  send(message) {
    if (this.ws?.readyState === 1) {
      this.ws.send(JSON.stringify(message));
      return true;
    }
    return false;
  }

  say(text) {
    this.bored?.called();
    this.mark('send', { text });
    if (!this.send({ type: 'chat.send', text })) this.status('Zprávu nelze odeslat: jádro AIRY není připojené.', 'error');
  }

  stop() { this.mark('stop.request'); this.send({ type: 'turn.stop' }); }

  get ctx() { return this.speech.ctx; }

  /** Graph time -> heard time offset: the output delay (lip lead) and the device latency. */
  get heardOffset() { return this.speech.audioDelay + (this.ctx?.outputLatency || 0); }

  /** Runs `fn` when graph time `when` is heard (setTimeout from the audio clock). */
  atHeard(when, fn) {
    const ms = Math.max(0, (when + this.heardOffset - this.ctx.currentTime) * 1000);
    const id = setTimeout(() => { this.timers.delete(id); fn(); }, ms);
    this.timers.add(id);
  }

  setState(state, why) {
    // A posture the model chose (sitting, relaxed) stays while she talks, listens or thinks; a running body
    // action (dance) is not cut by a state change: the state is applied when the action ends.
    if (this.posture && STATE_KEEPS_POSTURE.includes(state)) return;
    if (this.bodyBusy) {
      this.deferredState = state;
      return;
    }
    if (this.director.state === state) return;
    this.mark('state', { state, why });
    this.director.setState(state);
  }

  // ---- the body as the model sees it (core: AvatarBridge) ----------------------------------------------

  // Same rule as Catalog.pick: undefined = failed to load; null = procedural keys (nod, shake…), usable.
  loaded(entry) { return Boolean(entry) && entry.clip !== undefined; }

  hasTag(tag) { return this.director.catalog.byTag(tag).some((e) => this.loaded(e)); }

  /** What this body can really do now (only animations that loaded). */
  capabilities() {
    const catalog = this.director.catalog;
    const actions = Object.entries(BODY_ACTIONS).filter(([, a]) => ('posture' in a ? (a.posture === null || this.hasTag(a.posture === 'sitting' ? 'sit:enter' : `state:${a.posture}`))
      : a.walk ? Boolean(this.walker) && localStorage.getItem('live-walk') !== 'off' : a.prop || a.face ? true : a.legs ? Boolean(this.walker) : a.entry ? this.loaded(catalog.get(a.entry)) : this.hasTag(a.tag))).map(([id, a]) => ({ id, description: a.description }));
    const gestures = Object.keys(GESTURE_TAG).filter((g) => this.hasTag(GESTURE_TAG[g]));
    return { actions, gestures, emotions: EMOTIONS.filter((e) => e !== 'disgust') };
  }

  get bodyBusy() {
    const o = this.director.oneShot;
    return Boolean(o) && o.kind !== 'sitExit' && performance.now() < (this.bodyUntil ?? 0);
  }

  /** Her face for a while, then her own again. */
  makeFace(face) {
    const { life } = this;
    const { held } = life;
    const reset = () => {
      life.shy = false;
      if (held.laughs) { held.laughs = false; if (!held.grip) life.delight = false; }
    };
    clearTimeout(this.faceTimer);
    reset();
    if (face === 'giggle') { life.delight = held.laughs = true; life.setEmotion('relaxed'); } else if (face === 'blush') life.shy = true;
    else life.setEmotion(REACTIONS[face].expression, 0.9);
    this.faceTimer = setTimeout(() => { reset(); life.setEmotion('neutral'); }, FACE_FOR * 1000);
  }

  clipSeconds(id) { return this.director.catalog.get(id)?.clip?.duration ?? 0; }

  /** avatar.command from the core: answer at once (started? how long?), run with the next heard sentence. */
  async onAvatarCommand(m) {
    const answer = (ok, durationS, message = '') => {
      // Asked by the window's own model (gemini.js) or a button (settings.js): "yes" only when the body really does it. It used to be said
      // at once; no window had room for her and she claimed that she was climbing it (2027-01-01).
      if (m.reply && ok && durationS) (this.replies ??= new Map()).set(m.id, m.reply);
      else if (m.reply) m.reply({ ok, message });
      else this.send({ type: 'avatar.result', id: m.id, ok, durationS: +durationS.toFixed(1), message });
      this.mark('avatar.command', { action: m.action, ok, durationS: +durationS.toFixed(1), message });
    };
    const spec = BODY_ACTIONS[m.action];
    if (!spec) return answer(false, 0, 'tuhle akci tělo nemá');
    let down = null; // on her way from a window (an umbrella, some seconds)
    if (this.life.held?.seat && !spec.walk) { // on the edge of a window only her hands are free
      if (spec.posture === 'sitting' || m.action === 'sit_window') return answer(true, 0, 'už sedíš na okně');
      const light = spec.prop || spec.legs || spec.face || spec.tag === 'action:celebrate' || spec.entry && this.director.catalog.get(spec.entry)?.layer !== 'body';
      if (!light) down = this.walker?.bridge.getDown();
      if ('posture' in spec && spec.posture === null) return answer(true, 0, 'slétáš z okna s deštníkem');
    }
    let run;
    let duration;
    let verify; // checks right after starting that the animation system really plays it
    if ('posture' in spec) {
      if (spec.posture === null && this.bodyBusy) {
        this.stopBody();
        return answer(true, 0, 'pohyb jsi ukončila');
      }
      if (spec.posture === (this.posture ?? null) && (spec.posture || this.director.state !== 'sitting')) {
        return answer(true, 0, spec.posture === 'sitting' ? 'už sedíš' : 'už v té pozici jsi');
      }
      duration = spec.posture === 'sitting' ? this.clipSeconds('sit-down') : this.posture === 'sitting' ? this.clipSeconds('sit-up')
        : ['lying', 'tummy'].includes(spec.posture ?? this.posture) ? 2.2 : 1.2; // over her knees
      run = () => this.setPosture(spec.posture);
      verify = () => (spec.posture ? this.director.state === (this.posture ?? spec.posture) : this.director.state !== 'sitting')
        || `stav těla je ${this.director.state}`;
    } else if (spec.walk) {
      if (!this.walker) return answer(false, 0, 'chodit jde jen na ploše');
      duration = 4;
      run = (started) => {
        if (this.posture || this.director.state === 'sitting') this.setPosture(null);
        return this.walker.go(spec.walk, started, m.now, spec.gait);
      };
      run.walks = true;
      // It starts only with her next sentence: what cannot be is said before she speaks about it.
      if (spec.walk === 'window' && !m.now && !this.life.held?.seat && await Promise.race([this.walker.bridge.findSeat(this.life.held.seatLine()), new Promise((r) => { setTimeout(r, 2000); })]) === null) return answer(false, 0, NO_SEAT);
    } else if (spec.prop) {
      duration = spec.seconds ?? 8;
      run = () => {
        if (['lying', 'tummy'].includes(this.posture)) this.setPosture('crossed'); // lying her arms hold her up
        const { props } = this.life;
        if (spec.prop === 'phones' && !props.music) { // without music only for a while
          props.play('phones');
          setTimeout(() => { if (props.music === 'phones' && !this.music) props.play(null); }, 12000);
        } else props.start(spec.prop, duration);
      };
      verify = () => this.life.props.kind === spec.prop || 'nemá volné ruce';
    } else if (spec.face) {
      duration = FACE_FOR;
      run = () => this.makeFace(spec.face);
      verify = () => true;
    } else if (spec.legs) {
      if (!this.life.held?.seat) return answer(false, 0, 'to jde, jen když sedí na okraji okna');
      duration = 2;
      run = () => { Object.assign(this.life.held, { crossing: 2.8 }); Object.assign(this.life.held.sitting, { name: this.life.gown && spec.legs === 'crossed' ? 'swinging' : spec.legs, next: null, left: 25 }); };
      verify = () => Boolean(this.life.held.seat) || 'už nesedí na okně';
    } else {
      const entry = spec.entry ? this.director.catalog.get(spec.entry)
        : this.director.pick(spec.tag, (e) => this.loaded(e) && e.layer !== 'base', { ignoreCooldown: true });
      if (!this.loaded(entry)) return answer(false, 0, 'animace se nenačetla');
      const standUp = !this.director.fits(entry) && this.director.state === 'sitting' ? this.clipSeconds('sit-up') : 0;
      duration = (entry.clip?.duration ?? 1.5) + standUp;
      run = () => this.runBody(entry, m.id, m.action);
      verify = () => (entry.layer === 'body' ? this.director.oneShot?.kind === entry.id
        : this.director.gestures.active.some((g) => g.entry === entry)) || 'animace nehraje';
      verify.clip = entry.id;
    }
    if (down) { // dances only on the ground
      const go = run;
      run = async (started) => {
        started();
        await down;
        if (this.life.held?.seat) return 'něco pohyb zastavilo';
        go();
        return '';
      };
      run.walks = true;
      verify = undefined;
      duration += 5;
    }
    // What the user asks for now goes before her own movements still waiting (a dance waited 9 s behind a stretch, 2026-12-26).
    if (m.now) this.cancelQueuedAction('nahradil ho pohyb, o který uživatel požádal');
    const item = { id: m.id, name: m.action, run, verify, duration, wait: m.wait };
    if (m.with) this.holdAction({ ...item, with: letters(m.with), at: m.at ?? 0 });
    else this.queueAction(item);
    answer(true, duration);
    // A movement the user commanded starts now (the core waits for "started" before AIRA speaks about it);
    // otherwise it starts with her next sentence.
    if (m.now) this.fireActions();
    return undefined;
  }

  // ---- music (core: MusicTools): an internet radio stream played by an audio element of this page ----------

  musicVolume() { return this.speakingSince ? 0.12 : 0.35; } // quieter while AIRA speaks

  /**
   * Tries the stations in order until one really plays (the element's "playing" event, at most 5 s each, 3 stations) and only
   * then answers the core; otherwise it reports that none could be started.
   */
  async playMusic(m) {
    this.stopMusic(null);
    let lastError = '';
    const tried = [];
    for (const st of (m.stations ?? []).slice(0, 3)) { // 3 x 5 s stays within the core's 17 s wait
      const audio = new Audio();
      audio.preload = 'none';
      audio.volume = this.musicVolume();
      audio.src = st.url;
      const ok = await new Promise((resolve) => {
        const done = (v, why) => { clearTimeout(timer); lastError = why ?? lastError; resolve(v); };
        const timer = setTimeout(() => done(false, 'stanice neodpověděla do 5 s'), 5000);
        audio.addEventListener('playing', () => done(true), { once: true });
        audio.addEventListener('error', () => done(false, `chyba přehrávače ${audio.error?.code ?? ''}`), { once: true });
        audio.play().catch((err) => done(false, err.message));
      });
      tried.push(`${st.name}: ${ok ? 'hraje' : lastError}`);
      if (ok) {
        this.music = { audio, name: st.name };
        this.moments?.music('speakers');
        this.mark('music.playing', { name: st.name });
        this.send({ type: 'music.state', id: m.id, playing: true, name: st.name });
        return;
      }
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
    }
    this.mark('music.failed', { error: lastError, tried });
    this.send({ type: 'music.state', id: m.id, playing: false, error: lastError || 'žádná stanice' });
  }

  stopMusic(m) {
    const wasPlaying = Boolean(this.music);
    if (this.music) {
      this.music.audio.pause();
      this.music.audio.removeAttribute('src');
      this.music.audio.load();
      this.mark('music.stopped', { name: this.music.name });
      this.music = null;
      this.moments?.music(null);
    }
    if (m) this.send({ type: 'music.state', id: m.id, wasPlaying });
  }

  /** Tells the core where the body is and what it is doing (goes into AIRA's prompt). */
  sendState() {
    const posture = this.posture ?? (this.director.state === 'sitting' ? 'sitting' : 'standing');
    this.send({ type: 'avatar.state', posture, action: this.runningAction ?? '' });
  }

  /** Reports to the core what really happened with command `id` (started / finished / failed). */
  avatarEvent(id, action, phase, extra = {}) {
    const reply = this.replies?.get(id);
    if (reply) {
      reply({ ok: phase !== 'failed', message: extra.detail, phase });
      if (phase !== 'started') this.replies.delete(id);
    }
    if (!String(id).startsWith('try')) this.send({ type: 'avatar.event', id, action, phase, ...extra });
    this.mark(`avatar.${phase}`, { id, action, ...extra });
  }

  /**
   * Actions start with the next sentence she is heard saying, or after ACTION_FALLBACK_MS. Several actions of
   * one reply (stand up, then dance) run one after another; none is dropped.
   */
  /** A movement she speaks of in one certain sentence: it goes with that word, also when she has just said it. */
  holdAction(item) {
    item.timer = setTimeout(() => this.releaseAction(item), item.wait ?? ACTION_FALLBACK_MS);
    (this.heldActions ??= []).push(item);
    if (this.heardText?.some((t) => this.belongs(item, t))) this.releaseAction(item);
  }

  belongs(item, text) { return text.length > 1 && item.with.length > 1 && (text.includes(item.with) || item.with.includes(text)); }

  releaseAction(item) {
    if (!this.heldActions?.includes(item)) return;
    clearTimeout(item.timer);
    this.heldActions = this.heldActions.filter((x) => x !== item);
    this.queueAction(item);
    this.fireActions();
  }

  queueAction(item) {
    this.actionQueue ??= [];
    this.actionQueue.push(item);
    if (!this.queuedAction) this.queuedAction = { fire: () => this.fireActions(), timer: setTimeout(() => this.fireActions(), item.wait ?? ACTION_FALLBACK_MS) };
  }

  fireActions() {
    if (!this.queuedAction) return;
    clearTimeout(this.queuedAction.timer);
    this.queuedAction = null;
    const next = () => {
      const item = this.actionQueue?.shift();
      if (!item) return;
      if (item.run.walks) { // how long it takes depends on the way
        let told = false;
        item.run(() => { if (told) return; told = true; this.runningAction = item.name; this.avatarEvent(item.id, item.name, 'started'); this.sendState(); }).then((why) => {
          if (this.runningAction === item.name) this.runningAction = null;
          this.avatarEvent(item.id, item.name, why ? 'failed' : 'finished', why ? { detail: why } : {});
          this.sendState();
          next();
        });
        return;
      }
      item.run();
      // Two frames later the animation system must be playing it.
      twoFrames(() => {
        const ok = item.verify();
        if (ok === true) {
          this.runningAction = item.name;
          this.avatarEvent(item.id, item.name, 'started', { clip: item.verify.clip ?? '' });
          this.sendState();
          setTimeout(() => {
            if (this.runningAction === item.name) this.runningAction = null;
            this.avatarEvent(item.id, item.name, 'finished');
            this.sendState();
            next();
          }, Math.max(300, item.duration * 1000));
        } else if (this.standingUp) {
          // Sitting: the stand-up plays first; runBody reports the start when the action itself begins.
          this.standingUp.onStart = (started) => {
            this.avatarEvent(item.id, item.name, started ? 'started' : 'failed', started ? { clip: item.verify.clip ?? '' } : { detail: 'nespustila se' });
            this.sendState();
          };
          setTimeout(next, item.duration * 1000);
        } else {
          this.avatarEvent(item.id, item.name, 'failed', { detail: ok });
          next();
        }
      });
    };
    next();
  }

  cancelQueuedAction(why = 'zrušeno povelem Přestaň') {
    if (this.queuedAction) clearTimeout(this.queuedAction.timer);
    this.queuedAction = null;
    for (const item of this.heldActions ?? []) clearTimeout(item.timer);
    for (const item of [...(this.actionQueue ?? []), ...(this.heldActions ?? [])]) this.avatarEvent(item.id, item.name, 'failed', { detail: why });
    this.actionQueue = [];
    this.heldActions = [];
  }

  /** Does anything play in this computer right now (core: media_control)? */
  somethingPlays() {
    return new Promise((resolve) => {
      const id = `playing-${performance.now()}`;
      const timer = setTimeout(() => { this.asked = null; resolve(true); }, 6000); // not known: rather quiet
      this.asked = (m) => { if (m.id !== id) return false; clearTimeout(timer); this.asked = null; resolve(Boolean(m.ok)); return true; };
      this.send({ type: 'tool.call', id, name: 'media_control', args: { action: 'now' } });
    });
  }

  setPosture(wanted) {
    const posture = this.life.gown && KNEES_UP.includes(wanted) ? 'crossed' : wanted;
    if (posture && this.life.held?.seat) { this.walker?.bridge.getDown().then(() => { if (!this.life.held.seat) this.setPosture(wanted); }); return; }
    this.posture = posture;
    clearTimeout(this.bodyTimer); // a dance cut by "sit down" must not stand her up when it would have ended
    this.deferredState = null;
    this.bodyUntil = 0;
    this.director.setState(posture ?? 'idle');
    this.mark('posture', { posture });
  }

  /** A full-body one-shot (dance) or a gesture; full-body after standing up when she sits. */
  runBody(entry) {
    if (entry.layer !== 'body') {
      this.director.run(entry);
      return;
    }
    const start = () => {
      this.director.run(entry);
      this.bodyUntil = performance.now() + ((entry.clip?.duration ?? 1.5) + (entry.fadeOut ?? 0.5)) * 1000;
      clearTimeout(this.bodyTimer);
      this.bodyTimer = setTimeout(() => this.afterBody(), this.bodyUntil - performance.now() + 20);
      const waiting = this.standingUp;
      this.standingUp = null;
      waiting?.onStart?.(this.director.oneShot?.kind === entry.id);
    };
    if (!this.director.fits(entry) && (this.director.state === 'sitting' || this.posture)) {
      this.posture = null;
      this.standingUp = {};
      this.director.setState('idle'); // sitting: plays the stand-up first
      const wait = () => (this.director.oneShot ? setTimeout(wait, 100) : start());
      wait();
    } else {
      start();
    }
  }

  afterBody() {
    const state = this.deferredState ?? (this.speakingSince ? 'speaking' : 'idle');
    this.deferredState = null;
    this.bodyUntil = 0;
    this.mark('state', { state, why: 'body action ended' });
    this.director.setState(this.posture ?? state);
  }

  /** "Přestaň" from the user: the body stops a running action too (posture stays). */
  stopBody() {
    this.cancelQueuedAction();
    clearTimeout(this.bodyTimer);
    if (this.bodyBusy) {
      this.bodyUntil = 0;
      this.director.stopOneShot(); // setState alone does nothing when the state already is idle
      this.director.setState(this.posture ?? 'idle');
      this.mark('avatar.stop');
      this.runningAction = null;
      this.sendState();
    }
  }
  onJson(m) {
    this.onTalk?.(m);
    switch (m.type) {
      case 'hello': this.mark('hello'); break;
      case 'turn.state': this.onTurnState(m); break;
      case 'chat.done': this.mark('chat.done', { cancelled: m.cancelled, text: m.text, turnId: m.turnId }); this.unvoiced(m.text); if (!m.text?.trim() && !this.speakingSince) this.fireActions(); break; // no words to wait for
      case 'speech.begin':
      case 'speech.end':
        // Speech waits with its PCM while audio is locked, so begin / PCM / end stay in order.
        if (!this.audioOn || this.pending.length) this.pending.push({ json: m });
        else this.onSpeechJson(m);
        break;
      case 'speech.flush':
        this.pending = []; // cancelled by Stop / barge-in / new question: nothing of it may play later
        this.onFlush(m);
        break;
      case 'avatar.command': this.onAvatarCommand(m); break;
      case 'avatar.stop': this.stopBody(); break;
      case 'music.play': this.playMusic(m); break;
      case 'music.stop': this.stopMusic(m); break;
      case 'approval.request':
        this.mark('approval.request', { tool: m.tool, action: m.action });
        if (this.onApproval) this.onApproval(m, (approved) => this.send({ type: 'approval.answer', id: m.id, approved }));
        else this.send({ type: 'approval.answer', id: m.id, approved: false });
        break;
      case 'tool.activity': this.mark('tool', { tool: m.tool, phase: m.phase, ms: m.ms }); this.activity(m); break;
      case 'draw': case 'draw.shape': case 'draw.write': case 'draw.end': if (this.drawing) this.drawing.tell(m); else if (['draw.shape', 'draw.write'].includes(m.type)) this.send({ type: 'draw.open', ok: false }); break;
      case 'history.result': this.onHistory?.(m); break;
      case 'memory': this.onMemory?.(m); break;
      case 'health': this.onHealth?.(m.runs); this.live?.onHealth?.(m.runs); break;
      case 'point': if (this.walker) this.walker.point(m, (ok) => this.send({ type: 'point.done', id: m.id, ok })); else this.send({ type: 'point.done', id: m.id, ok: false }); break;
      case 'tools.specs':
      case 'tool.result': if (!this.asked?.(m)) this.onTool?.(m); break;
      case 'barge': this.mark('barge', { stopMs: m.stopMs }); break;
      case 'transcript': this.bored?.called(); this.mark('transcript', { text: m.text, sttMs: m.sttMs }); break;
      case 'metrics': this.mark('metrics', m); break;
      case 'mic.state': this.mark('mic', { open: m.open }); break;
      case 'error': this.mark('error', { message: m.message }); this.status(m.message, 'error'); break;
      default: break;
    }
  }

  /** A tool starts or ends: the panel and the bubble say it, her body goes with it (moments.js). */
  activity(m) { this.onActivity?.(m); this.moments?.tool(m); }

  onTurnState(m) {
    this.mark('core.state', { state: m.state, stopped: m.stopped, turnId: m.turnId });
    if (m.stopped) this.stopBody();
    if (m.state === 'idle' && m.stopped) this.setState('idle', 'stop command');
    if (m.state === 'thinking') {
      this.turnSince = performance.now(); // a new turn is coming: a pending flush does not go idle
      // Only when the answer is not already sounding and does not start within THINK_AFTER.
      clearTimeout(this.thinkTimer);
      // Not right after the user spoke either: a pause inside their sentence must not flash "thinking".
      // Nor when the first sentence is already announced (its audio follows within ~0.2 s).
      this.thinkTimer = setTimeout(() => {
        const sinceUser = performance.now() - (this.userSpokeAt ?? -1e9);
        if (!this.speakingSince && !this.sentences.length && sinceUser > 600) {
          this.setState('thinking', 'core thinking');
        }
      }, THINK_AFTER * 1000);
    } else if (m.state === 'user_speaking') {
      this.userSpokeAt = performance.now();
      clearTimeout(this.thinkTimer);
      this.setState('listening', 'user speaks');
    } else if (m.state === 'error') {
      this.director.react('confused', 0.6);
      setTimeout(() => this.director.react('neutral'), 2000);
      this.setState('idle', 'error');
    }
    // 'speaking' / 'idle' from the core are not used for the body: the audio clock here decides.
  }

  onSpeechJson(m) {
    if (m.type === 'speech.begin') this.onBegin(m);
    else {
      const s = this.sentences.find((x) => x.seq === m.seq);
      if (s) s.bytes = m.bytes;
      this.mark('speech.end', { seq: m.seq, bytes: m.bytes, cancelled: m.cancelled });
    }
  }

  onBegin(m) {
    this.mark('speech.begin', { seq: m.seq, engine: m.engine, cues: m.cues.length, ttsFirstMs: m.ttsFirstMs });
    // Registered at once: its PCM may follow immediately. Lip-sync node of this voice (engine + language,
    // architecture 6.4a), prepared in start(); a voice met for the first time gets its node for the next
    // sentence and uses the RMS fallback for this one.
    const s = { ...m, lips: this.speech.lipsNodes.get(`${m.engine}-${m.lang}`) ?? null, bytes: null, received: 0,
      startTime: null, started: false };
    if (this.speech.mode === 'wlipsync' && !this.speech.lipsNodes.has(`${m.engine}-${m.lang}`)) this.speech.lipsFor(m.engine, m.lang);
    this.sentences.push(s);
  }

  /** Binary frame: [1][uint32 generation][s16le PCM]. */
  onPcm(buffer) {
    const view = new DataView(buffer);
    if (view.getUint8(0) !== 1) return;
    const gen = view.getUint32(1);
    if (this.gen === null) this.gen = gen; // first audio after (re)connecting
    if (gen !== this.gen) return; // from before a flush
    const s = this.sentences.find((x) => x.bytes === null || x.received < x.bytes);
    if (!s) return;
    const pcm = new Int16Array(buffer.slice(5));
    s.received += pcm.byteLength;
    this.receivedBySeq ??= new Map();
    this.receivedBySeq.set(s.seq, s.received); // test evidence: bytes played per sentence
    this.schedule(s, pcm);
  }

  schedule(s, pcm) {
    const ctx = this.ctx;
    const data = new Float32Array(pcm.length);
    let sum = 0;
    for (let i = 0; i < pcm.length; i += 1) { data[i] = pcm[i] / 32768; sum += data[i] * data[i]; }
    const audio = ctx.createBuffer(1, data.length, s.rate);
    audio.copyToChannel(data, 0);
    const src = ctx.createBufferSource();
    src.buffer = audio;
    this.speech.connect(src, s.lips, document.getElementById(s.engine === 'gemini' ? 'live-option' : 'live-voice')?.value);
    const when = this.nextTime > ctx.currentTime ? this.nextTime : Math.ceil((ctx.currentTime + this.scheduleAhead) * ctx.sampleRate) / ctx.sampleRate; // on a whole sample
    if (!s.started) {
      // Diagnostics: how early the sentence's audio arrived relative to the end of what was queued.
      this.mark('pcm.first', { seq: s.seq, aheadMs: Math.round((this.nextTime - ctx.currentTime) * 1000), chunkMs: Math.round(pcm.length / s.rate * 1000) });
    }
    if (when > this.nextTime + 0.01 && this.nextTime > 0 && s.started) this.mark('underrun', { gapMs: Math.round((when - this.nextTime) * 1000) });
    src.start(when);
    this.sources.push(src);
    src.onended = () => { this.sources = this.sources.filter((x) => x !== src); };
    this.nextTime = when + audio.duration;
    this.scheduledBytes += pcm.byteLength;
    this.byteMarks.push([this.nextTime + this.heardOffset, this.scheduledBytes]);
    // Loudness timeline in 10 ms steps (graph time) for the RMS fallback and the lag measurement.
    const step = Math.round(s.rate * 0.01);
    for (let i = 0; i < data.length; i += step) {
      let e = 0;
      const n = Math.min(step, data.length - i);
      for (let k = i; k < i + n; k += 1) e += data[k] * data[k];
      this.timeline.push([when + i / s.rate, Math.min(1, Math.sqrt(e / n) / 0.12)]);
    }
    this.speech.track?.add(data, s.rate, when, ctx.currentTime);
    if (this.timeline.length > 6000) this.timeline.splice(0, 2000);
    s.endTime = this.nextTime;
    if (!s.started) {
      s.started = true;
      s.startTime = when;
      if (when > (this.words.at(-1)?.endTime ?? 0) + IDLE_AFTER) this.words = []; // a new reply
      this.words.push(s);
      this.atHeard(when, () => this.onSentenceHeard(s));
    }
    this.scheduleEnd();
  }

  /** The sentence starts sounding now: state, mouth source, emotion and gestures of THIS sentence. */
  onSentenceHeard(s) {
    const now = performance.now();
    this.mark('sentence.heard', { seq: s.seq, text: s.text.slice(0, 40) });
    this.send({ type: 'speech.heard', seq: s.seq }); // the core keeps what was really heard (interruptions)
    clearTimeout(this.thinkTimer);
    if (!this.speakingSince) this.speakingSince = now;
    if (this.director.state !== 'sitting') this.setState('speaking', `sentence ${s.seq}`);
    this.queuedAction?.fire(); // a longer action the model started goes with this sentence
    if (this.music) this.music.audio.volume = this.musicVolume();
    const mode = this.speech.mode;
    const method = (mode === 'wlipsync' && !s.lips) || mode === 'text' || (mode === 'vowels' && !this.speech.track) ? 'rms' : mode;
    this.speech.current = { stream: true, start: 0, delay: this.speech.audioDelay, lips: s.lips, method, voice: `${s.engine}-${s.lang}`,
      energyAt: (t) => this.energyAt(t) };
    const duration = s.bytes ? s.bytes / 2 / s.rate : Math.max(1, s.text.length / CHARS_PER_SECOND);
    const said = letters(s.text);
    this.heardText = [...(this.heardText ?? []).slice(-7), said];
    const moves = (this.heldActions ?? []).filter((x) => this.belongs(x, said));
    for (const item of moves) {
      const id = setTimeout(() => { this.timers.delete(id); this.releaseAction(item); }, Math.max(0, item.at * duration - AHEAD) * 1000);
      this.timers.add(id);
    }
    // Explicit directives from the reply at their position in the sentence; emotions via react().
    const cues = [];
    if (this.mood && !s.cues.some((c) => c.kind === 'emotion')) this.director.react(...this.mood); // her personality's usual face
    for (const c of s.cues) {
      if (c.kind === 'emotion') {
        const id = setTimeout(() => { this.timers.delete(id); this.director.react(c.value, c.strength ?? 0.8); this.mark('emotion', { value: c.value, seq: s.seq }); },
          c.at * duration * 1000);
        this.timers.add(id);
      } else if (ACTION_TAG[c.value]) {
        cues.push({ tag: ACTION_TAG[c.value], at: c.at, source: 'tag' });
      }
    }
    // Without an explicit action the sentence type decides (question -> head tilt, list -> hands...), P2.
    if (!cues.length && !moves.length) cues.push(...parseCues(s.text).cues.filter((c) => c.source === 'sentence').slice(0, 1));
    this.director.speak(cues, duration);
    this.mark('cues', { seq: s.seq, tags: cues.map((c) => `${c.tag}@${c.at.toFixed(2)}`), durationS: +duration.toFixed(2) });
  }

  /** Her words as far as they have been heard, word by word with her voice, for the bubble above her. */
  spoken() {
    const now = (this.ctx?.currentTime ?? 0) - this.heardOffset;
    return this.words.filter((s) => s.startTime <= now).map((s) => {
      const text = s.text.replace(/\[\[.*?\]\]/g, '').trim();
      const share = now >= s.endTime ? 1 : (now - s.startTime) / Math.max(s.endTime - s.startTime, text.length / CHARS_PER_SECOND);
      s.shown = Math.max(s.shown ?? 0, Math.ceil(share * text.length));
      return text.slice(0, s.shown + text.slice(s.shown).search(/\s|$/)); // to the end of the word
    }).filter(Boolean).join(' ');
  }

  /** Her voice does not run: the reply is at least read. */
  unvoiced(text) {
    clearTimeout(this.wordless);
    if (text?.trim()) this.wordless = setTimeout(() => { if (!this.speakingSince) this.words = [{ text, startTime: -1, endTime: -1 }]; }, 2500);
  }

  energyAt(t) {
    const tl = this.timeline;
    let lo = 0;
    let hi = tl.length - 1;
    if (hi < 0 || t < tl[0][0]) return 0;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tl[mid][0] <= t) lo = mid; else hi = mid - 1; }
    return t - tl[lo][0] < 0.02 ? tl[lo][1] : 0;
  }

  /** After the last scheduled audio is heard (and nothing new arrives): back to idle. */
  scheduleEnd() {
    clearTimeout(this.endTimer);
    const ms = Math.max(0, (this.nextTime + this.heardOffset - this.ctx.currentTime + IDLE_AFTER) * 1000);
    this.endTimer = setTimeout(() => {
      if (this.ctx.currentTime + 0.05 < this.nextTime) return this.scheduleEnd();
      this.sentences = this.sentences.filter((x) => x.bytes === null || x.received < x.bytes);
      if (this.sentences.length) return this.scheduleEnd();
      this.mark('speech.ended');
      if (this.music) this.music.audio.volume = 0.35;
      this.speakingSince = null;
      this.speech.current = null;
      this.life.setMouth(null, 0);
      if (this.director.state === 'speaking') this.setState('idle', 'speech ended');
      // The reply's emotion fades out after a while of silence (a new reply sets its own).
      const id = setTimeout(() => {
        this.timers.delete(id);
        if (!this.speakingSince && this.life.emotion !== 'neutral') { this.director.react('neutral'); this.mark('emotion', { value: 'neutral', why: 'quiet' }); }
      }, 2500);
      this.timers.add(id);
      return undefined;
    }, ms);
  }

  /** Stop / barge-in / new question: silence now, cancel everything that was going to happen. */
  onFlush(m) {
    const t0 = performance.now();
    this.gen = m.gen;
    for (const src of this.sources) { try { src.stop(); } catch { /* not started yet */ } }
    this.sources = [];
    this.speech.silenceNow(); // also the tail already inside the lip-lead delay line
    for (const id of this.timers) clearTimeout(id);
    this.timers.clear();
    clearTimeout(this.endTimer);
    clearTimeout(this.thinkTimer);
    const heard = this.spoken();
    this.words = heard ? [{ text: heard, startTime: -1, endTime: -1 }] : []; // the rest was not said
    clearTimeout(this.wordless);
    this.sentences = [];
    this.nextTime = 0;
    this.scheduledBytes = 0;
    this.byteMarks = [];
    this.timeline = [];
    this.speech.track?.clear();
    this.director.speak([], 0);
    this.director.gestures.stopAll(); // gestures fade out from where they are (no jump)
    this.speech.current = null;
    this.life.setMouth(null, 0); // the mouth closes with its normal damping
    for (const item of [...(this.heldActions ?? [])]) { // she did not get to that sentence
      clearTimeout(item.timer);
      this.avatarEvent(item.id, item.name, 'failed', { detail: 'uživatel tě přerušil' });
    }
    this.heldActions = [];
    this.heardText = [];
    const wasSpeaking = Boolean(this.speakingSince);
    this.speakingSince = null;
    // Idle only if nothing else follows at once (barge-in -> listening, new question -> thinking/speaking).
    clearTimeout(this.flushIdle);
    const flushedAt = performance.now();
    this.flushIdle = setTimeout(() => {
      const newTurn = (this.turnSince ?? 0) >= flushedAt - 5;
      if (!newTurn && !this.speakingSince && (this.director.state === 'speaking' || this.director.state === 'thinking')) {
        this.setState('idle', 'flush');
      }
    }, 150);
    this.mark('flush', { gen: m.gen, wasSpeaking, ms: +(performance.now() - t0).toFixed(1) });
  }

  /** Tells the core how many bytes have been heard (its playback thread waits for this). */
  ack() {
    if (!this.ctx || this.ws?.readyState !== 1 || this.gen === null) return;
    const now = this.ctx.currentTime;
    let bytes = 0;
    while (this.byteMarks.length && this.byteMarks[0][0] <= now) bytes = this.byteMarks.shift()[1];
    if (bytes > (this.ackedBytes ?? 0) || this.ackGen !== this.gen) {
      this.ackedBytes = bytes;
      this.ackGen = this.gen;
      if (bytes) this.send({ type: 'speech.played', gen: this.gen, bytes });
    }
  }

  // ---- microphone: 16 kHz s16le frames of 20 ms to the core (VAD, barge-in and STT stay in the core) ----

  /**
   * Opens the microphone with the browser's echo cancellation (AIRA's own voice from the speakers is
   * removed before the core hears it). `source` (tests): an AudioNode to use instead of the microphone.
   */
  async startMic({ source = null, mode = 'hands_free' } = {}) {
    // Its own 16 kHz: her voice's 24 kHz would not divide into it, and speech recognition would hear it distorted.
    const ctx = source ? source.context : this.micCtx ??= new AudioContext({ sampleRate: 16000 });
    if (this.micNode?.context !== ctx) {
      const code = `class Mic16k extends AudioWorkletProcessor {
        constructor() { super(); this.step = sampleRate / 16000; this.acc = 0; this.n = 0; this.pos = 0; this.out = new Int16Array(320); this.i = 0; }
        process(inputs) {
          // No active input (muted source, nothing playing into it) = silence: frames keep coming every
          // 20 ms, otherwise the core's utterance detector never sees the end of what was said.
          const ch = inputs[0][0];
          const len = ch ? ch.length : 128;
          for (let k = 0; k < len; k++) {
            this.acc += ch ? ch[k] : 0; this.n++; this.pos++;
            if (this.pos >= this.step) {   // box filter + decimation (48 kHz -> 16 kHz: 3 samples)
              this.pos -= this.step;
              const v = Math.max(-1, Math.min(1, this.acc / this.n));
              this.acc = 0; this.n = 0;
              this.out[this.i++] = v * 32767;
              if (this.i === 320) { this.port.postMessage(this.out.buffer.slice(0)); this.i = 0; }
            }
          }
          return true;
        }
      }
      registerProcessor('mic-16k', Mic16k);`;
      await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      this.micNode = new AudioWorkletNode(ctx, 'mic-16k');
      this.micNode.port.onmessage = (e) => {
        this.onMicFrame?.(e.data);
        if (this.ws?.readyState !== 1) return;
        const frame = new Uint8Array(641);
        frame[0] = 2;
        frame.set(new Uint8Array(e.data), 1);
        this.ws.send(frame);
      };
    }
    this.micSource?.disconnect();
    if (source) {
      this.micSource = source;
    } else {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 } });
      this.micSource = ctx.createMediaStreamSource(stream);
    }
    this.micSource.connect(this.micNode);
    this.micStream = source ? null : this.micSource.mediaStream;
    this.send(mode === 'ptt' ? { type: 'ptt.down' } : { type: 'mic.start', mode });
    this.mark('mic.start', { test: Boolean(source) });
  }

  stopMic() {
    this.micSource?.disconnect();
    this.micSource = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.send({ type: 'mic.stop' });
  }
}
