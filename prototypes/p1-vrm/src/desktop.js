// AIRA Life on the desktop: speech bubble, status pill, button bar, typing and settings around the character (?overlay=1&brain=window).
// Everything drives the same controls as the call window; the settings are in settings.js.
import { $ } from './panel.js';
import { buildSettings } from './settings.js';
import { Senses } from './senses.js';
import { Walker } from './walk.js';

const BUBBLE_STAYS = 5000; // ms after her last word
const UNSAID = ['avatar_action', 'look_at_screen', 'remember', 'web_search', 'web_read']; // no bubble for these
const BAR_STAYS = 1500;
const ICONS = {
  call: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A15 15 0 0 1 3 6a2 2 0 0 1 2-2z',
  chat: 'M4 5h16v11H9l-5 4z',
  stop: 'M7 7h10v10H7z',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4',
  hide: 'M5 12h14',
  quit: 'M12 3v8M6.5 6.5a8 8 0 1 0 11 0',
};
const LABELS = { call: 'Zavolat', chat: 'Napsat jí', stop: 'Přestaň mluvit', settings: 'Nastavení', hide: 'Schovat (ikona u hodin ji vrátí)', quit: 'Vypnout' };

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
  if (bridge) core.walker = new Walker(bridge);

  const actions = {
    call: () => $('live-call').click(),
    chat: () => { form.hidden = !form.hidden; if (!form.hidden) form.firstChild.focus(); },
    stop: () => core.stop(),
    settings: () => (settings.shown() ? settings.close() : settings.open()),
    hide: () => bridge?.hide(),
    quit: () => bridge?.set('quit', true),
  };
  for (const name of Object.keys(ICONS)) {
    const b = document.createElement('button');
    b.dataset.name = name;
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICONS[name]}"/></svg>`;
    b.title = LABELS[name];
    b.setAttribute('aria-label', LABELS[name]);
    b.onclick = actions[name];
    bar.append(b);
  }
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

  // What she says is only heard. The bubble tells what she does on the computer; in the quiet mode also her words.
  let doing = '';
  let quiet = false;
  const report = core.onActivity;
  core.onActivity = (m) => {
    report?.(m);
    if (UNSAID.includes(m.tool)) return;
    doing = $('core-activity').textContent;
    until = performance.now() + BUBBLE_STAYS;
  };
  setInterval(() => bridge?.state().then((s) => { quiet = s.quiet; }), 1000);
  let said = '';
  let until = 0;
  let near = 0;
  let calling = false;
  let asking = false;
  setInterval(() => {
    const now = performance.now();
    const text = quiet && core.text.replace(/\[\[.*?\]\]/g, '').trim() || doing;
    if (text !== said || quiet && core.speakingSince) until = now + BUBBLE_STAYS;
    if (text !== said) { said = text; bubble.textContent = text; bubble.scrollTop = bubble.scrollHeight; }
    bubble.hidden = !text || now > until;
    if (now > until) doing = '';
    if (window.__p1?.overlay?.over) near = now + BAR_STAYS;
    root.classList.toggle('near', now < near);
    if (settings.shown()) settings.refresh();
    const live = core.live;
    const status = core.connected ? $('live-status').textContent : 'Vstávám… (první spuštění trvá asi minutu)';
    if (pill.textContent !== status) pill.textContent = status;
    pill.dataset.state = !core.connected ? 'off' : live?.thinking ? 'thinking' : live?.active && live.awake ? 'on' : live?.active ? 'waiting' : 'off';
    if (calling !== Boolean(live?.active)) {
      calling = Boolean(live?.active);
      bridge?.calling(calling);
      const b = bar.querySelector('[data-name=call]');
      b.classList.toggle('active', calling);
      b.title = calling ? 'Zavěsit' : LABELS.call;
      b.setAttribute('aria-label', b.title);
    }
    if (asking === $('core-approval').hidden) { asking = !asking; if (asking) bridge?.show(); }
  }, 150);
}
