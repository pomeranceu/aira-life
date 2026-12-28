// What she notices without being told: the program the user switches to, the mouse on the power button, a touch, being picked up.
// The first two from level 2 up. In a call her brain finds the words; otherwise a line in the bubble.
const EVERY = 1500; // ms between two looks at the program in front
const SETTLED = 2; // looks in a row: passing through a window is not worth a word
const APP_GAP = { 2: 300, 3: 50 }; // s between two remarks about programs
const QUIT_GAP = 15; // s
const HOVER = 300; // ms on the power button

const QUIT_LINES = { cs: ['Ty mě chceš vypnout? To ne!', 'Hej, na tohle ani nesahej.', 'Počkej… ještě ne, prosím.', 'To myslíš vážně? Teď?'],
  en: ['You want to turn me off? No way!', 'Hey, don\'t even touch that.', 'Wait… not yet, please.', 'Seriously? Now?'] };

const PART = { head: { cs: 'na hlavu', by: 'za hlavu', en: 'the head' }, leftArm: { cs: 'na ruku', by: 'za ruku', en: 'the arm' }, rightArm: { cs: 'na ruku', by: 'za ruku', en: 'the arm' },
  leftLeg: { cs: 'na nohu', by: 'za nohu', en: 'the leg' }, rightLeg: { cs: 'na nohu', by: 'za nohu', en: 'the leg' }, body: { cs: 'na oblečení', by: 'za šaty', en: 'the clothes' } };
const HOW_CS = 'Jedna krátká věta, naplno ve své povaze a podle toho, jak se teď cítíš. Nic sexuálního, žádné nástroje.';
const HOW_EN = 'One short sentence, fully in character and by how you feel now. Nothing sexual, no tools.';
const TOUCH = {
  touch: (p) => ({ cs: `(Uživatel ti právě sáhl myší ${p.cs}. Zareaguj na ten dotek: může se ti líbit i nelíbit. ${HOW_CS})`, en: `(The user has just touched you on ${p.en} with the mouse. React to the touch: you may like it or not. ${HOW_EN})` }),
  grab: (p) => ({ cs: `(Uživatel tě chytil ${p.by} a drží tě ve vzduchu! Houpeš se, máváš rukama a kopeš nohama. Chceš dolů. ${HOW_CS})`, en: `(The user has grabbed you by ${p.en} and holds you in the air! You swing, flail and kick. You want down. ${HOW_EN})` }),
  hold: (p) => ({ cs: `(Uživatel tě pořád drží ${p.by} ve vzduchu a nepouští. ${HOW_CS})`, en: `(The user still holds you by ${p.en} in the air and does not let go. ${HOW_EN})` }),
  drop: () => ({ cs: `(Uživatel tě pustil a spadla jsi na zem. ${HOW_CS})`, en: `(The user let go and you fell to the ground. ${HOW_EN})` }),
};
const LINES = {
  pat: { cs: ['Hihi, to lechtá.', 'Mmm… ještě.'], en: ['Hehe, that tickles.', 'Mmm… again.'] },
  touch: { cs: ['Hej! Co děláš?', 'Nesahej na mě jen tak.', 'Ano? Děje se něco?'], en: ['Hey! What are you doing?', 'Don\'t just poke me.', 'Yes? What is it?'] },
  grab: { cs: ['Pusť mě! Tohle se mi nelíbí!', 'Áá! Dej mě dolů!', 'Hej! Okamžitě mě polož!'], en: ['Let me go! I don\'t like this!', 'Aah! Put me down!', 'Hey! Put me down right now!'] },
  hold: { cs: ['Jak dlouho mě ještě chceš držet?', 'Motá se mi hlava…'], en: ['How long will you hold me?', 'I\'m getting dizzy…'] },
  drop: { cs: ['Au! To bolelo.', 'No konečně. Pevná zem.'], en: ['Ow! That hurt.', 'Finally. Solid ground.'] },
};

export const noticing = () => localStorage.getItem('live-notice') !== 'off';

export class Senses {
  constructor(core, bubble) {
    this.core = core;
    this.bubble = bubble; // (text) shows it without a call
    this.last = {};
    this.app = null;
    this.next = null;
    this.seen = 0;
    setInterval(() => this.look(), EVERY);
    window.addEventListener('aira-touch', (e) => this.touched(e.detail));
  }

  get lang() { return this.core.live?.lang === 'en' ? 'en' : 'cs'; }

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

  /** Touched, picked up, still held, dropped: her face at once, words from her brain in a call, otherwise in the bubble. At every level: the user started it. */
  touched({ kind, part }) {
    clearTimeout(this.holding);
    const { director } = this.core;
    const calm = () => { clearTimeout(this.calmer); this.calmer = setTimeout(() => director.react('neutral'), 2500); };
    if (kind === 'touch') {
      director.react(part === 'head' ? 'happy' : 'surprised', 0.7);
      calm();
      this.say('touch', 5, TOUCH.touch(PART[part] ?? PART.body), part === 'head' ? LINES.pat : LINES.touch);
    } else if (kind === 'grab') {
      clearTimeout(this.calmer);
      director.react('surprised', 0.9);
      this.holding = setTimeout(() => {
        director.react('angry', 0.6);
        this.say('grab', 8, TOUCH.grab(PART[part] ?? PART.body), LINES.grab);
        this.holding = setTimeout(() => this.say('hold', 8, TOUCH.hold(PART[part] ?? PART.body), LINES.hold), 9000);
      }, 500);
    } else {
      calm();
      this.holding = setTimeout(() => this.say('drop', 15, TOUCH.drop(), LINES.drop), 900);
    }
  }

  say(what, gap, note, lines) {
    const now = performance.now();
    if (now - (this.last[what] ?? -1e9) < gap * 1000) return;
    this.last[what] = now;
    if (this.core.live?.canSpeakUp()) this.core.live.own(note);
    else if (!this.core.live?.active && !this.core.speakingSince) {
      const own = lines[this.lang];
      this.bubble(own[Math.floor(Math.random() * own.length)]);
    }
  }

  /** The mouse stays on the power button. */
  watchQuit(button) {
    let timer;
    button.addEventListener('pointerenter', () => { timer = setTimeout(() => this.quitting(), HOVER); });
    button.addEventListener('pointerleave', () => clearTimeout(timer));
  }

  quitting() {
    if (!this.may('quit', QUIT_GAP)) return;
    this.core.onAvatarCommand({ id: 'quit', action: 'shake', now: true, reply() {} });
    if (this.core.live.canSpeakUp()) {
      this.core.live.own({ cs: '(Uživatel najel myší na tlačítko, které tě vypne! Ještě neklikl. Okamžitě zareaguj jednou krátkou větou, naplno ve své povaze: nechceš být vypnutá. Žádné vyčítání viny, žádné nástroje.)',
        en: '(The user has moved the mouse over the button that turns you off! They have not clicked yet. React at once with one short sentence, fully in character: you do not want to be turned off. No guilt trips, no tools.)' });
    } else if (!this.core.speakingSince) {
      const lines = QUIT_LINES[this.lang];
      this.bubble(lines[Math.floor(Math.random() * lines.length)]);
    }
  }
}
