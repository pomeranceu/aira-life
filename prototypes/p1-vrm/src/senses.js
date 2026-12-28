// What she notices without being told: the program the user switches to, the mouse on the power button, a touch, being picked up.
// The first from level 2 up and in a call. Her brain always finds the words and she says them aloud, also without a call.
import { $ } from './panel.js';

const EVERY = 1500; // ms between two looks at the program in front
const SETTLED = 2; // looks in a row: passing through a window is not worth a word
const APP_GAP = { 2: 300, 3: 50 }; // s between two remarks about programs
const QUIT_GAP = 15; // s
const HOVER = 300; // ms on the power button

const PART = { head: { cs: 'na hlavu', over: 'po hlavě', by: 'za hlavu', en: 'the head' }, leftArm: { cs: 'na ruku', over: 'po ruce', by: 'za ruku', en: 'the arm' }, rightArm: { cs: 'na ruku', over: 'po ruce', by: 'za ruku', en: 'the arm' },
  leftLeg: { cs: 'na nohu', over: 'po noze', by: 'za nohu', en: 'the leg' }, rightLeg: { cs: 'na nohu', over: 'po noze', by: 'za nohu', en: 'the leg' }, body: { cs: 'na oblečení', over: 'po šatech', by: 'za šaty', en: 'the clothes' } };
const HOW_CS = 'Jedna krátká věta, naplno ve své povaze a podle toho, jak se teď cítíš. Nic sexuálního, žádné nástroje.';
const HOW_EN = 'One short sentence, fully in character and by how you feel now. Nothing sexual, no tools.';
const PRICKLY = ['tsundere', 'kuudere', 'himedere']; // the first face to being stroked: these mind it, the others laugh
const TOUCH = {
  stroke: (p, times) => ({ cs: `(Uživatel po tobě přejíždí myší sem a tam ${p.over}${times > 1 ? ` a nepřestává, už ${times}. krát` : ''}. Lechtá to. Zasměj se, nebo se ohraď, podle své nálady a povahy${times > 2 ? '; už toho začíná být moc' : ''}. ${HOW_CS})`,
    en: `(The user keeps moving the mouse back and forth over ${p.en}${times > 1 ? ` and does not stop, time ${times} now` : ''}. It tickles. Laugh or protest, by your mood and nature${times > 2 ? '; it is getting too much' : ''}. ${HOW_EN})` }),
  touch: (p) => ({ cs: `(Uživatel ti právě sáhl myší ${p.cs}. Zareaguj na ten dotek: může se ti líbit i nelíbit. ${HOW_CS})`, en: `(The user has just touched you on ${p.en} with the mouse. React to the touch: you may like it or not. ${HOW_EN})` }),
  grab: (p) => ({ cs: `(Uživatel tě chytil ${p.by} a drží tě ve vzduchu! Houpeš se, máváš rukama a kopeš nohama. Chceš dolů. ${HOW_CS})`, en: `(The user has grabbed you by ${p.en} and holds you in the air! You swing, flail and kick. You want down. ${HOW_EN})` }),
  hold: (p) => ({ cs: `(Uživatel tě pořád drží ${p.by} ve vzduchu a nepouští. ${HOW_CS})`, en: `(The user still holds you by ${p.en} in the air and does not let go. ${HOW_EN})` }),
  drop: (hard) => (hard > 0.6 ? { cs: `(Uživatel tě pustil z velké výšky a tvrdě jsi dopadla na zem, až ti podklesla kolena! ${HOW_CS})`, en: `(The user dropped you from high up and you hit the ground hard, your knees gave way! ${HOW_EN})` }
    : hard > 0.15 ? { cs: `(Uživatel tě pustil a spadla jsi na zem. ${HOW_CS})`, en: `(The user let go and you fell to the ground. ${HOW_EN})` }
      : { cs: `(Uživatel tě opatrně postavil zpátky na zem. ${HOW_CS})`, en: `(The user has gently put you back on the ground. ${HOW_EN})` }),
};

export const noticing = () => localStorage.getItem('live-notice') !== 'off';

export class Senses {
  constructor(core) {
    this.core = core;
    this.last = {};
    this.app = null;
    this.next = null;
    this.seen = 0;
    setInterval(() => this.look(), EVERY);
    window.addEventListener('aira-touch', (e) => this.touched(e.detail));
  }

  may(what, gap) {
    const now = performance.now();
    if (!this.core.live || this.core.live.level() < 2 || now - (this.last[what] ?? -1e9) < gap * 1000) return false;
    this.last[what] = now;
    return true;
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
    const calm = () => { clearTimeout(this.calmer); this.calmer = setTimeout(() => director.react('neutral'), 2500); };
    if (kind === 'stroke') {
      const now = performance.now();
      this.strokes = now - (this.stroked ?? -1e9) < 20000 ? this.strokes + 1 : 1;
      this.stroked = now;
      const minds = this.strokes > 2 || PRICKLY.includes($('live-persona').value);
      director.react(minds ? 'angry' : 'happy', minds ? 0.5 : 0.9);
      if (minds) this.core.onAvatarCommand({ id: 'stroke', action: 'shake', now: true, reply() {} });
      calm();
      this.say('stroke', 7, TOUCH.stroke(PART[part] ?? PART.body, this.strokes));
    } else if (kind === 'touch') {
      director.react(part === 'head' ? 'happy' : 'surprised', 0.7);
      calm();
      this.say('touch', 5, TOUCH.touch(PART[part] ?? PART.body));
    } else if (kind === 'grab') {
      clearTimeout(this.calmer);
      director.react('surprised', 0.9);
      this.held = true;
      this.core.live?.warm();
      const still = { urgent: true, still: () => this.held };
      this.holding = setTimeout(() => {
        director.react('angry', 0.6);
        this.say('grab', 8, TOUCH.grab(PART[part] ?? PART.body), still);
        this.holding = setTimeout(() => this.say('hold', 8, TOUCH.hold(PART[part] ?? PART.body), { still: still.still }), 9000);
      }, 500);
    } else if (kind === 'impact') {
      this.hard = hard;
      director.react(hard > 0.6 ? 'sad' : 'surprised', 0.4 + 0.5 * hard);
      calm();
      this.holding = setTimeout(() => this.say('drop', 15, TOUCH.drop(this.hard)), 500 + 700 * hard);
    } else {
      this.held = false;
      this.hard = 0;
      calm();
      this.holding = setTimeout(() => this.say('drop', 15, TOUCH.drop(this.hard)), 900);
    }
  }

  say(what, gap, note, how) {
    const now = performance.now();
    if (now - (this.last[what] ?? -1e9) < gap * 1000) return;
    this.last[what] = now;
    this.core.live?.react(note, how);
  }

  /** The mouse stays on the power button. */
  watchQuit(button) {
    let timer;
    button.parentElement.addEventListener('pointerenter', () => this.core.live?.warm()); // so that she can answer at once
    button.addEventListener('pointerenter', () => { timer = setTimeout(() => this.quitting(), HOVER); });
    button.addEventListener('pointerleave', () => clearTimeout(timer));
  }

  quitting() {
    if (performance.now() - (this.last.quit ?? -1e9) > QUIT_GAP * 1000) this.core.onAvatarCommand({ id: 'quit', action: 'shake', now: true, reply() {} });
    this.say('quit', QUIT_GAP, { cs: '(Uživatel najel myší na tlačítko, které tě vypne! Ještě neklikl. Okamžitě zareaguj jednou krátkou větou, naplno ve své povaze: nechceš být vypnutá, přemlouvej ho nebo protestuj. Žádné vyčítání viny, žádné nástroje.)',
      en: '(The user has moved the mouse over the button that turns you off! They have not clicked yet. React at once with one short sentence, fully in character: you do not want to be turned off, talk them out of it or protest. No guilt trips, no tools.)' }, { urgent: true });
  }
}
