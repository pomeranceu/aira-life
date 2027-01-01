// AIRA Life on the desktop: speech bubble, status pill, button bar, typing and settings around the character (?overlay=1&brain=window).
// Everything drives the same controls as the call window; the settings are in settings.js.
import { Moments } from './moments.js';
import { Bored } from './bored.js';
import { Drawing } from './drawing.js';
import { $ } from './panel.js';
import { buildSettings } from './settings.js';
import { Senses } from './senses.js';
import { Walker } from './walk.js';

const BUBBLE_STAYS = 5000; // ms after her last word
const UNSAID = ['avatar_action', 'look_at_screen', 'remember', 'web_search', 'web_read']; // no bubble for these
const BAR_STAYS = 1500;
const STATUS_STAYS = 3000;
const ICONS = {
  call: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z',
  chat: 'M4 5h16v11H9l-5 4z',
  mic: 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  stop: 'M4 10v4h4l5 4V6l-5 4zM16.5 9a4.5 4.5 0 0 1 0 6',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  hide: 'M5 12h14',
  quit: 'M12 3v8M6.5 6.5a8 8 0 1 0 11 0',
};
const LABELS = { call: 'Zavolat', chat: 'Napsat jí', mic: 'Vypnout mikrofon', stop: 'Vypnout mluvení', settings: 'Nastavení', hide: 'Schovat (ikona u hodin ji vrátí)', quit: 'Vypnout' };

export function startDesktop(core) {
  const root = document.documentElement;
  const bridge = window.aira;
  const make = (tag, id, props = {}) => { const el = Object.assign(document.createElement(tag), { id, ...props }); document.body.append(el); return el; };
  const bubble = make('div', 'bubble', { hidden: true });
  bubble.setAttribute('aria-live', 'polite');
  const pill = make('div', 'pill');
  const bar = make('div', 'bar');
  const form = make('form', 'write', { hidden: true });
  form.innerHTML = '<input aria-label="Napsat zprávu" placeholder="Napiš jí…" autocomplete="off"><button>Poslat</button>';
  document.body.append($('core-approval')); // must be seen also with the settings closed
  const settings = buildSettings(bridge, core);
  if (bridge) core.walker = Object.assign(new Walker(bridge), { settings });

  const actions = {
    call: () => $('live-call').click(),
    chat: () => { form.hidden = !form.hidden; if (!form.hidden) form.firstChild.focus(); },
    mic: () => { if (core.live?.active) core.live.micOff = !core.live.micOff; },
    // Off = she stops at once and says nothing aloud, not even her remarks to a touch; what she answers is in the bubble.
    stop: () => {
      core.speech.setSilent(!core.speech.silent);
      if (core.speech.silent) { core.stop(); core.live?.hush(); }
    },
    settings: () => (settings.shown() ? settings.close() : settings.open()),
    giant: () => { if (core.posture) core.setPosture(null); core.walker?.go('giant', undefined, true); },
    window: () => { if (core.posture) core.setPosture(null); core.walker?.go('window', undefined, true); },
    hide: () => bridge?.hide(),
    quit: () => { lit('quit', true); bridge?.set('quit', true); },
  };
  const buttons = {};
  /** The button of something that is on (or, the red ones, switched off) stands out. */
  const lit = (name, on, title) => {
    const b = buttons[name];
    if (b.getAttribute('aria-pressed') === String(on)) return;
    b.setAttribute('aria-pressed', String(on));
    if (title) { b.title = title; b.setAttribute('aria-label', title); }
  };
  for (const name of Object.keys(ICONS)) {
    const b = document.createElement('button');
    b.dataset.name = name;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/><path class="slash" d="M4 4l16 16"/></svg>`;
    b.title = LABELS[name];
    b.setAttribute('aria-label', LABELS[name]);
    b.onclick = actions[name];
    buttons[name] = b;
    bar.append(b);
  }
  buttons.mic.disabled = true;
  core.bored = new Bored(core);
  core.moments = new Moments(core);
  core.drawing = new Drawing(core, bridge);
  new Senses(core).watchQuit(bar.querySelector('[data-name=quit]'));
  window.dispatchEvent(new Event('resize')); // the bar's style made the canvas lower: without this she looks squashed
  bridge?.ready();
  bridge?.onCommand((name) => actions[name]?.());
  form.onsubmit = (e) => {
    e.preventDefault();
    const text = form.firstChild.value.trim();
    if (!text) return;
    $('live-text').value = text;
    $('live-chat').requestSubmit();
    form.firstChild.value = $('live-text').value; // kept when she is not in a call yet
  };
  window.addEventListener('keydown', (e) => { if (e.key === 'Escape') { form.hidden = true; settings.close(); } });

  // The bubble above her writes what she says while she says it, and between that what she does on the computer.
  let doing = '';
  let words = '';
  const report = core.onActivity;
  core.onActivity = (m) => {
    report?.(m);
    if (UNSAID.includes(m.tool)) return;
    doing = $('core-activity').textContent;
    until = performance.now() + BUBBLE_STAYS;
  };
  let said = '';
  let until = 0;
  let near = 0;
  let told = 0;
  let calling = false;
  let asking = false;
  setInterval(() => {
    const now = performance.now();
    const says = core.spoken();
    if (says !== words) { words = says; if (says) doing = ''; }
    const text = doing || words;
    if (text !== said || core.speakingSince) until = now + BUBBLE_STAYS;
    if (text !== said) { said = text; bubble.textContent = text; bubble.scrollTop = bubble.scrollHeight; }
    bubble.hidden = !text || now > until;
    if (text && now > until) { doing = ''; core.words = []; }
    if (window.__p1?.overlay?.over) {
      if (now > near) told = now + STATUS_STAYS;
      near = now + BAR_STAYS;
    }
    root.classList.toggle('near', now < near);
    if (settings.shown()) settings.refresh();
    const live = core.live;
    const status = core.connected ? (live?.active && live.micOff ? 'Mikrofon je vypnutý' : $('live-status').textContent) : 'Vstávám… (první spuštění trvá asi minutu)';
    const kind = !core.connected ? 'off' : live?.thinking ? 'thinking' : live?.active && live.awake ? 'on' : live?.active ? 'waiting' : 'off';
    // How she is comes up for a moment above the buttons when it changes, or when the mouse comes to her; only while she starts it stays.
    if (pill.textContent !== status || pill.dataset.state !== kind || !core.connected) told = now + STATUS_STAYS + 40 * status.length;
    if (pill.textContent !== status) pill.textContent = status;
    pill.dataset.state = kind;
    pill.classList.toggle('shown', now < told);
    if (calling !== Boolean(live?.active)) {
      calling = Boolean(live?.active);
      bridge?.calling(calling);
      if (live) live.micOff = false; // every call starts with it on
      buttons.mic.disabled = !calling;
    }
    live?.holdMic();
    lit('call', calling, calling ? 'Zavěsit' : LABELS.call);
    lit('chat', !form.hidden);
    lit('mic', Boolean(live?.micOff), live?.micOff ? 'Zapnout mikrofon' : LABELS.mic);
    lit('stop', Boolean(core.speech.silent), core.speech.silent ? 'Zapnout mluvení' : LABELS.stop);
    lit('settings', Boolean(settings.shown()));
    if (asking === $('core-approval').hidden) { asking = !asking; if (asking) bridge?.show(); }
  }, 150);
}
