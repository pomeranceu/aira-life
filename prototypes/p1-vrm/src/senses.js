// What she notices without being told: the program the user switches to, the mouse on the power button, a touch, being picked up.
// The first from level 2 up and in a call. Her brain always finds the words and she says them aloud, also without a call.
import { $ } from './panel.js';
import { line } from './lines.js';
import { around, look, spot } from './self.js';

const EVERY = 1500; // ms between two looks at the program in front
const SETTLED = 2; // looks in a row: passing through a window is not worth a word
const APP_GAP = { 2: 300, 3: 50 }; // s between two remarks about programs
const QUIT_GAP = 15; // s
const STRUGGLE = 5000; // ms held before she stops minding it
const HOVER = 300; // ms on the power button

const PART = { head: { cs: 'na hlavu', over: 'po hlavě', by: 'za hlavu', en: 'the head' }, leftArm: { cs: 'na ruku', over: 'po ruce', by: 'za ruku', en: 'the arm' }, rightArm: { cs: 'na ruku', over: 'po ruce', by: 'za ruku', en: 'the arm' },
  leftLeg: { cs: 'na nohu', over: 'po noze', by: 'za nohu', en: 'the leg' }, rightLeg: { cs: 'na nohu', over: 'po noze', by: 'za nohu', en: 'the leg' }, body: { cs: 'na oblečení', over: 'po šatech', by: 'za šaty', en: 'the clothes' } };
const HOW_CS = 'Jedna krátká věta, naplno ve své povaze a podle toho, jak se teď cítíš. Nic sexuálního, žádné nástroje.';
const HOW_EN = 'One short sentence, fully in character and by how you feel now. Nothing sexual, no tools.';
const PRICKLY = ['tsundere', 'kuudere', 'himedere']; // the first face to being stroked: these mind it, the others laugh
const TOUCH = {
  stroke: (p, times) => ({ cs: `(Uživatel po tobě přejíždí myší sem a tam ${p.over}${times > 1 ? ` a nepřestává, už ${times}. krát` : ''}. Lechtá to. Zasměj se, nebo se ohraď, podle své nálady a povahy${times > 2 ? '; už toho začíná být moc' : '; tak jako tak se u toho červenáš'}. ${HOW_CS})`,
    en: `(The user keeps moving the mouse back and forth over ${p.en}${times > 1 ? ` and does not stop, time ${times} now` : ''}. It tickles. Laugh or protest, by your mood and nature${times > 2 ? '; it is getting too much' : '; either way it makes you blush'}. ${HOW_EN})` }),
  touch: (p) => ({ cs: `(Uživatel ti právě sáhl myší ${p.cs}. Zareaguj na ten dotek: může se ti líbit i nelíbit. ${HOW_CS})`, en: `(The user has just touched you on ${p.en} with the mouse. React to the touch: you may like it or not. ${HOW_EN})` }),
  grab: (p) => ({ cs: `(Uživatel tě chytil ${p.by} a drží tě ve vzduchu! Houpeš se a ošíváš. Chceš dolů. ${HOW_CS})`, en: `(The user has grabbed you by ${p.en} and holds you in the air! You swing and squirm. You want down. ${HOW_EN})` }),
  hold: (p) => ({ cs: `(Uživatel tě pořád drží ${p.by} ve vzduchu. Nejdřív ses vzpírala, ale už ne: červenáš se, tiše se chichotáš a přiznáš, že se ti to vlastně docela líbí. Řekni to po svém. Žádný hlasitý smích, žádné „haha“. ${HOW_CS})`, en: `(The user still holds you up in the air. At first you fought it, but not any more: you are blushing, giggling softly, and you admit that you actually rather like it. Say it in your own way. No loud laughter, no "haha". ${HOW_EN})` }),
  ride: () => ({ cs: `(Uživatel tě drží a divoce s tebou houpe sem a tam jako na kolotoči! Užij si to po svém. ${HOW_CS})`, en: `(The user is holding you and swinging you wildly to and fro, like on a fairground ride! Enjoy it in your own way. ${HOW_EN})` }),
  seat: () => ({ cs: `(Sedíš teď na horním okraji okna na jeho obrazovce a kýváš nohama. ${HOW_CS})`, en: `(You are now sitting on the upper edge of a window on the user's screen, swinging your legs. ${HOW_EN})` }),
  flat: () => ({ cs: `(Uživatel tě pustil z obrovské výšky a rozplácla ses na zemi na břiše! Chvíli ležíš, než se zvedneš. ${HOW_CS})`, en: `(The user dropped you from very high up and you landed flat on your belly! You lie there for a moment before you get up. ${HOW_EN})` }),
  drop: (hard) => (hard > 0.6 ? { cs: `(Uživatel tě pustil z velké výšky a tvrdě jsi dopadla na zem, až ti podklesla kolena! ${HOW_CS})`, en: `(The user dropped you from high up and you hit the ground hard, your knees gave way! ${HOW_EN})` }
    : hard > 0.15 ? { cs: `(Uživatel tě pustil a spadla jsi na zem. ${HOW_CS})`, en: `(The user let go and you fell to the ground. ${HOW_EN})` }
      : { cs: `(Uživatel tě opatrně postavil zpátky na zem. ${HOW_CS})`, en: `(The user has gently put you back on the ground. ${HOW_EN})` }),
};

const SEAT = { cs: 'Sedíš na horním okraji okna na jeho obrazovce a kýváš nohama. Když uživatel okno posune, jedeš s ním.', en: 'You are sitting on the upper edge of a window on the user\'s screen, swinging your legs. When the user moves the window, you ride along.' };

// What her brain knows while she is held, also when the user talks to her (core: AvatarBridge.situation).
const HELD = {
  fights: { cs: 'Uživatel tě právě drží ve vzduchu. Vzpíráš se a chceš dolů; je to na tvé odpovědi znát.', en: 'The user is holding you up in the air right now. You are fighting it and want down; it shows in your reply.' },
  enjoys: { cs: 'Uživatel tě právě drží ve vzduchu a houpeš se. Už se nevzpíráš: červenáš se, tiše se chichotáš a vlastně se ti to docela líbí; je to na tvé odpovědi znát.', en: 'The user is holding you up in the air right now and you swing there. You no longer fight it: you are blushing, giggling softly and actually rather like it; it shows in your reply.' },
};

export const noticing = () => localStorage.getItem('live-notice') !== 'off';

export class Senses {
  constructor(core) {
    this.core = core;
    this.last = {};
    this.app = null;
    this.next = null;
    this.seen = 0;
    setInterval(() => { this.whereabouts(); this.look(); }, EVERY);
    window.addEventListener('aira-touch', (e) => this.touched(e.detail));
  }

  may(what, gap) {
    const now = performance.now();
    if (!this.core.live || this.core.live.level() < 2 || now - (this.last[what] ?? -1e9) < gap * 1000) return false;
    this.last[what] = now;
    return true;
  }

  /** Tells the core where her figure is, how it looks and what the user does with it; only what changed. */
  whereabouts() {
    if (!this.core.connected) { this.where = ''; return; }
    const state = { type: 'avatar.state', look: look(), around: around(this.core.live?.lang === 'en'), ...spot() };
    const text = JSON.stringify(state);
    if (text === this.where) return;
    this.where = text;
    this.core.send(state);
  }

  async look() {
    if (!this.core.live?.active || this.core.live.level() < 2 || !noticing()) { this.app = null; return; }
    const app = await fetch('./foreground').then((r) => (r.ok ? r.json() : {}), () => ({})).then((r) => r.app);
    if (!app || /^(electron|explorer|SearchApp|ShellExperienceHost|StartMenuExperienceHost|LockApp)$/i.test(app)) return; // herself, the desktop
    this.seen = app === this.next ? this.seen + 1 : 1;
    this.next = app;
    if (this.seen < SETTLED || app === this.app) return;
    const first = this.app === null;
    this.app = app;
    if (first || !this.core.live.canSpeakUp() || !this.may('app', APP_GAP[this.core.live.level()])) return;
    this.core.live.own({ cs: `(Uživatel právě přepnul do programu „${app}“. Víš jen název programu, ne co v něm je. Zareaguj sama od sebe jednou krátkou větou, naplno ve své povaze: zvědavě, žárlivě, pobaveně, jak to cítíš. Žádné nástroje, nenabízej pomoc jako asistentka.)`,
      en: `(The user has just switched to the program "${app}". You know only its name, not what is in it. React on your own with one short sentence, fully in character: curious, jealous, amused, whatever you feel. Use no tools and do not offer help like an assistant.)` });
  }

  /** Touched, picked up, still held, dropped: her face at once, then her words. At every level: the user started it. */
  touched({ kind, part, hard = 0 }) {
    clearTimeout(this.holding);
    const { director } = this.core;
    const calm = () => { clearTimeout(this.calmer); this.calmer = setTimeout(() => { director.react('neutral'); this.core.life.shy = false; }, 2500); };
    if (kind === 'stroke') {
      const now = performance.now();
      this.strokes = now - (this.stroked ?? -1e9) < 20000 ? this.strokes + 1 : 1;
      this.stroked = now;
      const minds = this.strokes > 2 || PRICKLY.includes($('live-persona').value);
      director.react(minds ? 'angry' : 'happy', minds ? 0.5 : 0.9);
      this.core.life.shy = this.strokes < 3; // also the prickly ones, until it is too much
      if (minds) this.core.onAvatarCommand({ id: 'stroke', action: 'shake_head', now: true, reply() {} });
      calm();
      this.say('stroke', 7, TOUCH.stroke(PART[part] ?? PART.body, this.strokes), { first: minds ? 'annoyed' : 'stroke' });
    } else if (kind === 'touch') {
      director.react(part === 'head' ? 'happy' : 'surprised', 0.7);
      calm();
      this.say('touch', 5, TOUCH.touch(PART[part] ?? PART.body), { first: 'touch' });
    } else if (kind === 'grab') {
      clearTimeout(this.calmer);
      this.core.life.shy = false;
      director.react('surprised', 0.9);
      this.held = true;
      this.tell(HELD.fights);
      this.core.live?.warm();
      const still = { urgent: true, still: () => this.held };
      this.holding = setTimeout(() => {
        director.react('angry', 0.6);
        this.say('grab', 8, TOUCH.grab(PART[part] ?? PART.body), { ...still, first: 'grab' });
        this.holding = setTimeout(() => {
          this.core.life.delight = true;
          this.tell(HELD.enjoys);
          director.react('happy');
          const laugh = () => { // after what she is just saying
            if (this.core.speakingSince || this.core.live?.thinking) this.holding = setTimeout(laugh, 300);
            else this.say('hold', 8, TOUCH.hold(PART[part] ?? PART.body), { still: still.still, first: 'hold' });
          };
          laugh();
        }, STRUGGLE - 500);
      }, 500);
    } else if (kind === 'ride') { // no more fighting: this is fun
      if (!this.held) return;
      this.rode = true;
      this.core.life.delight = true;
      this.tell(HELD.enjoys);
      director.react('happy');
      this.say('ride', 8, TOUCH.ride(), { urgent: true, still: () => this.held, first: 'ride' });
    } else if (kind === 'seat') {
      if (this.core.posture) this.core.setPosture(null); // was lying or sitting on the floor
      this.tell(SEAT);
      director.react('happy', 0.7);
      calm();
      this.holding = setTimeout(() => this.say('seat', 20, TOUCH.seat(), { first: 'seat' }), 300);
    } else if (kind === 'unseat') {
      if (!this.held) this.tell(null);
    } else if (kind === 'impact') {
      this.hard = hard;
      const flat = part === 'flat';
      if (flat) this.rode = true;
      director.react(flat || hard > 0.6 ? 'sad' : 'surprised', flat ? 0.9 : 0.4 + 0.5 * hard);
      calm();
      this.holding = setTimeout(() => this.say('drop', 15, flat ? TOUCH.flat() : TOUCH.drop(this.hard), { first: flat ? 'flat' : hard > 0.6 ? 'hard' : 'drop' }), 100);
    } else {
      this.held = false;
      if (this.rode) this.core.moments?.soon('dizzy');
      this.rode = false;
      this.core.life.delight = false;
      this.tell(null);
      this.hard = 0;
      calm();
      this.holding = setTimeout(() => this.say('drop', 15, TOUCH.drop(this.hard), { first: 'gentle' }), 900);
    }
  }

  async tell(note) {
    this.about = note;
    if (note) await this.core.live?.warm(); // before that its language is not known
    if (this.about === note) this.core.send({ type: 'avatar.state', situation: note?.[this.core.live?.lang === 'en' ? 'en' : 'cs'] ?? '' });
  }

  /** `how.first` = which ready line (lines.js) she says at once, before her brain goes on. Not the kuudere: she never shouts. */
  say(what, gap, note, { first, ...how } = {}) {
    const now = performance.now();
    if (now - (this.last[what] ?? -1e9) < gap * 1000) return;
    this.last[what] = now;
    this.core.live?.react(note, { ...how, first: first && $('live-persona').value !== 'kuudere' ? line(first) : null });
  }

  /** The mouse stays on the power button. */
  watchQuit(button) {
    let timer;
    button.parentElement.addEventListener('pointerenter', () => this.core.live?.warm()); // so that she can answer at once
    button.addEventListener('pointerenter', () => { timer = setTimeout(() => this.quitting(), HOVER); });
    button.addEventListener('pointerleave', () => clearTimeout(timer));
  }

  quitting() {
    if (performance.now() - (this.last.quit ?? -1e9) > QUIT_GAP * 1000) this.core.onAvatarCommand({ id: 'quit', action: 'shake_head', now: true, reply() {} });
    this.say('quit', QUIT_GAP, { cs: '(Uživatel najel myší na tlačítko, které tě vypne! Ještě neklikl. Okamžitě zareaguj jednou krátkou větou, naplno ve své povaze: nechceš být vypnutá, přemlouvej ho nebo protestuj. Žádné vyčítání viny, žádné nástroje.)',
      en: '(The user has moved the mouse over the button that turns you off! They have not clicked yet. React at once with one short sentence, fully in character: you do not want to be turned off, talk them out of it or protest. No guilt trips, no tools.)' }, { urgent: true });
  }
}
