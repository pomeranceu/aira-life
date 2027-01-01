// AIRA Life's settings: tabs, cards and switches around the controls the call panel already has (index.html, panel.js).
// The controls are moved here with their ids and handlers; cards only click through to the hidden <select> they mirror.
import { $ } from './panel.js';
import { BODY_ACTIONS } from './corelink.js';
import { giveNature } from './natures.js';
import { PERSONAS, eyesOpen } from './personas.js';
import { noticing } from './senses.js';
import { roams } from './walk.js';

const TABS = [
  ['look', 'Postava', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM4 21a8 8 0 0 1 16 0'],
  ['nature', 'Povaha', 'M12 20s-7-4.6-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.4-7 10-7 10z'],
  ['moves', 'Pohyby', 'M13 4a2 2 0 1 0 0-.01M6 12l4-4 4 2 2 4 4 1M10 8l-1 6 4 3v5M9 14l-3 7'],
  ['voice', 'Hlas', 'M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3'],
  ['brain', 'Mozek', 'M12 3l2.200 5.800L20 11l-5.800 2.200L12 19l-2.200-5.800L4 11l5.800-2.200zM19 17v4M17 19h4'],
  ['talk', 'Rozhovor', 'M4 5h16v11H9l-5 4z'],
  ['memory', 'Paměť', 'M6 4h12v16l-6-4-6 4z'],
  ['window', 'Okno', 'M4 5h16v14H4zM4 9h16'],
];
// Two colours of each personality's card.
const COLOURS = { tsundere: ['#ff8a7a', '#c2476b'], deredere: ['#ff9ecb', '#e0609a'], yandere: ['#e0567c', '#6d1f4a'], kuudere: ['#9cc7ff', '#4a6fb5'],
  dandere: ['#c9b6ff', '#7d66c4'], genki: ['#ffc861', '#ec7d3c'], oneesan: ['#8fd8c0', '#3d8f86'], himedere: ['#f5d98a', '#a8842e'] };
// Which of her movements (corelink.js) belong together in the tab for trying them.
const KINDS = [['Tance', (a, id) => id.startsWith('dance')], ['Po obrazovce a na okně', (a) => a.walk || a.legs], ['Jak sedí, leží a stojí', (a) => 'posture' in a],
  ['Výrazy', (a) => a.face], ['Věci do ruky', (a) => a.prop], ['Ostatní pohyby a gesta', () => true]];
const TAB_KEY = 'settings-tab';

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** One line of the settings: what it is, what it does, and its control on the right (or below, when `wide`). */
function row(title, hint, control, wide = false) {
  const text = el('div', { className: 'pref-text' }, title);
  if (typeof title === 'string') { text.replaceChildren(el('strong', { textContent: title })); if (!control.id && !control.textContent) control.setAttribute('aria-label', title); }
  if (hint) text.append(typeof hint === 'string' ? el('small', { textContent: hint }) : hint);
  if (control.matches('select, input')) control.setAttribute('aria-label', typeof title === 'string' ? title : title.textContent);
  return el('div', { className: wide ? 'pref wide' : 'pref' }, text, control);
}

const section = (title, ...rows) => el('section', {}, el('h3', { textContent: title }), ...rows);

function toggle(checked, onchange) {
  return Object.assign(el('input', { type: 'checkbox', className: 'switch', checked }), { onchange: (e) => onchange(e.target.checked) });
}

/** Cards that stand for the options of a select; `draw(option)` returns what a card shows, `only(option)` = has a card here, `last()` = more after them. */
function cards(select, className, draw, only = () => true, last = () => []) {
  const box = el('div', { className: `cards ${className}`, role: 'group' });
  const mark = () => { for (const c of box.querySelectorAll('button[value]')) { const on = c.value === select.value; if (c.getAttribute('aria-pressed') !== String(on)) c.setAttribute('aria-pressed', on); c.disabled = select.disabled; } };
  const build = () => {
    box.replaceChildren(...[...select.options].filter(only).map((o) => {
      const card = el('button', { type: 'button', value: o.value }, ...draw(o));
      card.onclick = () => {
        if (select.value === o.value) return;
        select.value = o.value;
        select.dispatchEvent(new Event('change'));
        mark();
      };
      return card;
    }), ...last());
    mark();
  };
  new MutationObserver(build).observe(select, { childList: true, subtree: true, characterData: true });
  build();
  box.mark = mark; // code changes a select without any event
  return box;
}

function portrait(o) {
  const name = o.textContent.replace(/ ·.*/, '');
  const face = el('span', { className: 'face' }, name[0]);
  const img = el('img', { src: `./models/${o.value}/face`, alt: '' });
  img.onload = () => face.replaceChildren(img);
  const extra = o.textContent.match(/ · (.*)/)?.[1];
  return [face, el('strong', { textContent: name }), ...(extra ? [el('small', { textContent: extra })] : [])];
}

/** Builds the settings; returns { open(tab), close(), shown() }. */
export function buildSettings(bridge, core) {
  const root = document.documentElement;
  // Two tabs of characters (serve.py says who is where). The user adds more in the second one, and can take those away again.
  const who = $('live-character');
  const isAdded = (o) => Boolean(o?.dataset.added);
  const faces = cards(who, 'faces', portrait, (o) => !isAdded(o));
  const plus = el('button', { type: 'button', className: 'plus', onclick: addCharacter }, el('span', { className: 'face', textContent: '+' }), el('strong', { textContent: 'Přidat' }), el('small', { textContent: 'soubor VRM' }));
  const added = cards(who, 'faces', portrait, isAdded, () => [plus]);
  const away = el('button', { type: 'button', className: 'plain danger', onclick: removeCharacter });
  const note = el('small', { className: 'note' });
  note.setAttribute('role', 'status');
  const kinds = el('div', { className: 'segments' }, ...['Základní', 'Přidané'].map((textContent, i) => el('button', { type: 'button', textContent, onclick: () => showKind(i === 1) })));
  let own = null; // which tab; null = where the chosen character is
  function showKind(want) {
    own = want ?? own;
    const on = own ?? isAdded(who.selectedOptions[0]);
    [...kinds.children].forEach((b, i) => b.setAttribute('aria-pressed', String((i === 1) === on)));
    faces.hidden = on;
    added.hidden = note.hidden = !on;
    const o = who.selectedOptions[0];
    away.hidden = !on || !o?.dataset.removable || !bridge;
    if (o) away.textContent = `Odebrat: ${o.textContent.replace(/ ·.*/, '')}`;
  }
  new MutationObserver(() => showKind()).observe(who, { childList: true });
  async function addCharacter() {
    if (!bridge) { note.textContent = 'Přidat postavu jde jen v aplikaci.'; return; }
    plus.disabled = true;
    note.textContent = 'Vyber soubor. Pak postavu načtu a vyfotím, chvilku to trvá.';
    const r = await bridge.addCharacter().catch(() => ({ error: 'Postavu se nepodařilo přidat.' }));
    plus.disabled = false;
    note.textContent = r.error ?? (r.id ? `${r.name} je tady, klikni na ni.` : '');
    if (r.id) await who.reload();
  }
  async function removeCharacter() {
    const o = who.selectedOptions[0];
    if (!await bridge.removeCharacter(o.value, o.textContent.replace(/ ·.*/, '')).catch(() => false)) return;
    localStorage.removeItem('live-character'); // back to Aira
    giveNature('esper-zero');
    location.reload();
  }
  showKind();
  const natures = cards($('live-persona'), 'natures', (o) => {
    const dot = el('span', { className: 'dot' });
    const [a, b] = COLOURS[o.value] ?? ['#8fb4ff', '#5f6fb0'];
    dot.style.background = `linear-gradient(145deg, ${a}, ${b})`;
    return [dot, el('strong', { textContent: o.textContent }), el('small', { textContent: PERSONAS[o.value].note })];
  });
  const ownVoices = Boolean(core.live?.constructor.voices); // Gemini Live: its option is a voice, not a model
  const models = cards($('live-option'), ownVoices ? 'voices' : 'models', (o) => {
    const [name, note] = o.textContent.replace(/ \((.*)\)$/, ' · $1').split(/ · (?=[^·]*$)/);
    return [el('strong', { textContent: name }), ...(note ? [el('small', { textContent: note })] : [])];
  });
  const voices = cards($('live-voice'), 'voices', (o) => {
    const [name, ...notes] = o.textContent.split(' · ');
    return [el('strong', { textContent: name }), el('small', { textContent: notes.join(' · ') })];
  });
  const zoom = el('div', { className: 'segments' }, ...document.querySelectorAll('#panel [data-frame]'));
  const eyes = toggle(eyesOpen(), (on) => {
    localStorage.setItem('live-eyes', on ? 'on' : 'off');
    core.live?.sendEyes();
    if (core.live?.active) core.live.connect(); // her instructions say whether she can see
  });
  const walk = toggle(localStorage.getItem('live-walk') !== 'off', (on) => { localStorage.setItem('live-walk', on ? 'on' : 'off'); core.live?.sendEyes(); });
  const notice = toggle(noticing(), (on) => localStorage.setItem('live-notice', on ? 'on' : 'off'));
  const roam = toggle(roams(), (on) => localStorage.setItem('live-roam', on ? 'on' : 'off'));
  const bored = toggle(localStorage.getItem('live-bored') !== 'off', (on) => localStorage.setItem('live-bored', on ? 'on' : 'off'));
  const quiet = toggle(false, (on) => bridge?.set('quiet', on));
  const top = toggle(true, (on) => bridge?.set('top', on));
  // Where she lives; one button for each screen, from the left.
  const screens = el('div', { className: 'segments' });
  async function drawScreens(id) {
    const all = await bridge.screens(id);
    screens.replaceChildren(...all.map((d, i) => {
      const name = all.length === 2 ? ['Levá', 'Pravá'][i] : `${i + 1}. zleva`;
      const b = el('button', { type: 'button', textContent: `${name}${d.main ? ' (hlavní)' : ''}`, title: `${d.width} × ${d.height}`, onclick: () => drawScreens(d.id) });
      b.setAttribute('aria-pressed', String(d.home));
      return b;
    }));
    for (const x of [screens, roam]) x.closest('.pref').hidden = all.length < 2;
  }
  const LEVELS = { 1: 'Sama nedělá nic, čeká na tebe.', 2: 'Občas promluví a všimne si, co děláš. Na nic ti nesahá.',
    3: 'Ozývá se pořád a zlobí: popadne ti kurzor nebo si stoupne před okna. Nic nezavře.' };
  const levels = cards($('live-own'), 'levels', (o) => [el('strong', { textContent: `${o.value} · ${o.textContent}` }), el('small', { textContent: LEVELS[o.value] })]);
  $('live-forget-log').className = 'plain';
  const keys = [...document.querySelectorAll('.key')];
  for (const b of document.querySelectorAll('.key button')) b.className = 'plain';
  $('live-forget-log').textContent = 'Smazat';
  const button = (text, onclick, className = 'plain') => el('button', { type: 'button', textContent: text, onclick, className });

  // How she is seen survives a restart too.
  // In the app the size is that of the window (a part of the screen's height), so she is never cut off at its edge.
  if (bridge) {
    Object.assign($('scale'), { min: 0.25, max: 1, oninput: null, onchange: () => bridge.size($('scale').value) });
    localStorage.removeItem('view-scale');
  }
  for (const id of bridge ? ['turn', 'look'] : ['scale', 'turn', 'look']) {
    const saved = localStorage.getItem(`view-${id}`);
    if (saved !== null) { $(id).value = saved; for (const e of ['input', 'change']) $(id).dispatchEvent(new Event(e)); }
    $(id).addEventListener('change', () => localStorage.setItem(`view-${id}`, $(id).value));
  }
  for (const b of zoom.children) b.addEventListener('click', () => localStorage.setItem('view-frame', b.dataset.frame));
  [...zoom.children].find((b) => b.dataset.frame === localStorage.getItem('view-frame'))?.click();

  // What she knows about the user: each line can be corrected or deleted, the core keeps it (pamet.txt, zivot.json).
  const facts = el('div', { className: 'facts' });
  const diary = el('div', { className: 'facts' });
  const change = (m) => {
    if (!core.send({ type: 'memory.set', ...m })) { facts.replaceChildren(el('small', { textContent: 'Jádro AIRY neběží, paměť teď nejde změnit.' })); return; }
    if (core.live?.active) core.live.connect(); // her instructions hold what she knows
  };
  const newFact = el('input', { type: 'text', maxLength: 300, placeholder: 'Třeba: Mám psa Bertíka.' });
  newFact.setAttribute('aria-label', 'Co si má pamatovat');
  const addFact = el('form', { className: 'fact', onsubmit: (e) => { e.preventDefault(); if (newFact.value.trim()) change({ old: '', text: newFact.value }); newFact.value = ''; } }, newFact, el('button', { type: 'submit', className: 'plain', textContent: 'Přidat' }));
  core.onMemory = (m) => {
    const line = (text, isDiary) => {
      const words = isDiary ? el('span', { textContent: text }) : el('input', { type: 'text', maxLength: 300, value: text, onchange: (e) => change({ old: text, text: e.target.value.trim() || text }) });
      if (!isDiary) words.setAttribute('aria-label', 'Upravit, co ví');
      const gone = button('Smazat', () => change({ old: text, text: '', diary: isDiary }));
      gone.setAttribute('aria-label', `Smazat: ${text}`);
      return el('div', { className: 'fact' }, words, gone);
    };
    facts.replaceChildren(...(m.facts.length ? m.facts.map((x) => line(x, false)) : [el('small', { textContent: 'Zatím nic. Řekni jí „pamatuj si, že…“, nebo to napiš sem.' })]));
    diary.replaceChildren(...m.diary.map((x) => line(x, true)));
    diary.closest('section').hidden = !m.diary.length;
  };
  // Which parts of her run on this computer.
  const running = el('div', {});
  const PARTS = [['voice', 'Hlas', 'Bez něj odpovídá jen textem.'], ['ears', 'Sluch', 'Bez něj jí můžeš jen psát.'], ['search', 'Hledání na webu', 'Bez něj hledá záložní cestou.'], ['local', 'Místní mozek', 'Potřebuje ho místní model a čtení obrazovky.']];
  core.onHealth = (runs) => running.replaceChildren(...PARTS.map(([id, name, hint]) => row(name, runs[id] ? '' : `${hint} Ukonči Airu a spusť ji znovu.`, el('span', { className: runs[id] ? 'runs' : 'runs not', textContent: runs[id] ? 'Běží' : 'Neběží' }))));
  // Every movement she can do, to try with a click. It goes the same way as when she decides for it herself.
  const moves = el('div', {});
  const doing = el('small', { className: 'note', textContent: 'Klikni a ona to udělá. Když má někam jít, nastavení na chvíli uhne.' });
  doing.setAttribute('role', 'status');
  let tries = 0;
  const attempt = (id, name) => {
    const mine = tries += 1;
    const tell = (text) => { if (mine === tries) doing.textContent = text; };
    tell(`${name}…`);
    core.onAvatarCommand({ id: `try-${mine}`, action: id, now: true,
      reply: ({ ok, message, phase }) => tell(!ok ? `${name}: nejde to, ${message || 'tělo to neumí'}.` : phase === 'started' ? `${name}: dělá to.` : phase ? `${name}: hotovo.` : `${name}: ${message || 'hotovo'}.`) });
  };
  const drawMoves = () => {
    const left = core.capabilities().actions.map((a) => [a.id, a.description[0].toUpperCase() + a.description.slice(1)]);
    moves.replaceChildren(...KINDS.map(([title, mine]) => {
      const some = left.filter(([id]) => mine(BODY_ACTIONS[id], id));
      for (const x of some) left.splice(left.indexOf(x), 1);
      return some.length ? section(title, el('div', { className: 'cards moves' }, ...some.map(([id, name]) => button(name, () => attempt(id, name), '')))) : '';
    }));
  };
  const refresh = (id) => {
    if (id === 'moves') drawMoves();
    if (id === 'memory' && !core.send({ type: 'memory.list' })) facts.replaceChildren(el('small', { textContent: 'Jádro AIRY neběží, paměť teď nejde načíst.' }));
    if (id === 'brain' && !core.send({ type: 'health.check' })) running.replaceChildren(el('small', { textContent: 'Jádro AIRY neběží. Ukonči Airu a spusť ji znovu zástupcem na ploše.' }));
  };

  const pages = {
    look: [section('Kdo to je', kinds, faces, added, note, away),
      section('Jak ji vidíš', row('Záběr', '', zoom, true), row('Velikost', '', $('scale')), row('Otočení', '', $('turn')), row('Kam se dívá', '', $('look')))],
    nature: [section('Jaká je', natures),
      section('Co smí sama od sebe', levels),
      section('Schopnosti', row('Vidí tvoji obrazovku', 'Obrázek čte jen tenhle počítač a neukládá se. Online mozek dostane krátký popis.', eyes),
        row('Dojde si k věcem', 'Než něco otevře, dojde k ikoně nebo tlačítku a klikne na ně. Jen tak se neprochází.', walk),
        row('Všímá si, co děláš', 'Během hovoru ví, do jakého programu přepneš. Jen jeho název, ten dostane i online mozek.', notice))],
    moves: [el('div', { className: 'doing' }, doing, button('Přestat', () => attempt('stand_up', 'Přestat'))), moves],
    voice: [section('Její hlas', ownVoices ? models : voices),
      section('Zvuk', row('Tichý režim', 'Odpovídá jen textem v bublině.', quiet), row('Mikrofon', $('live-mic'), $('live-level')))],
    brain: [section('Čím myslí', row('Druh', 'Změna znovu načte postavu.', $('live-brain'), true), ...(ownVoices ? [] : [el('div', { className: 'pref-label' }, $('live-option-label')), models])),
      section('Klíče', ...keys, el('small', { textContent: 'Uloží se jen v tomhle počítači. Místní model klíč nepotřebuje.' })), section('Co právě běží', running)],
    talk: [section('Poslední rozhovor', $('live-log'), $('live-chat')), section('Historie', row('Smazat rozhovor', 'Už se k němu nevrátí ani v paměti. Zapsaná fakta zůstanou v záložce Paměť.', $('live-forget-log')))],
    memory: [section('Co o tobě ví', facts, addFact, el('small', { textContent: 'Uložené v tomhle počítači. Online mozek to při hovoru dostane.' })), section('Co si sama poznamenala', diary)],
    window: [section('Na ploše', row('Vždy navrchu', 'Ostatní okna ji nezakryjí.', top), row('Obrazovka', 'Tady bydlí.', screens, true),
      row('Když se nudí, lehne si', 'Po pár minutách ticha si na chvíli lehne nebo sedne na zem a pobrukuje si. Když v počítači něco hraje, je potichu.', bored), row('Přechází mezi monitory', 'Dojde si i pro věc na jiném monitoru a pak se vrátí. Vypnuté: zůstane na svém, přenést ji můžeš jen ty.', roam), row('Pozice', 'Stojí vždycky dole, zvednutá spadne.', button('Vrátit do rohu', () => bridge?.set('home', true)))),
      section('Aplikace', row('Schovat', 'Vrátí ji ikona u hodin.', button('Schovat', () => bridge?.hide())), row('Ukončit', 'Vypne postavu i jádro.', button('Ukončit', () => bridge?.set('quit', true), 'plain danger')))],
  };

  const tabs = el('nav', { role: 'tablist' });
  tabs.setAttribute('aria-label', 'Nastavení');
  const body = el('div', { className: 'pages' });
  for (const [id, label, icon] of TABS) {
    const b = el('button', { type: 'button', role: 'tab', id: `tab-${id}`, onclick: () => show(id) });
    b.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icon}"/></svg>`;
    b.append(label);
    b.setAttribute('aria-controls', `page-${id}`);
    tabs.append(b);
    const page = el('div', { id: `page-${id}`, role: 'tabpanel' }, ...pages[id]);
    page.setAttribute('aria-labelledby', b.id);
    body.append(page);
  }
  tabs.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const list = [...tabs.children];
    const next = list[(list.indexOf(document.activeElement) + step + list.length) % list.length];
    next.click();
    next.focus();
  };
  const shut = button('', () => api.close(), 'shut');
  shut.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  shut.setAttribute('aria-label', 'Zavřít nastavení');
  const status = $('live-status');
  const box = el('div', { id: 'prefs' }, el('header', {}, el('div', {}, el('h2', { textContent: 'Nastavení' }), status), $('live-call'), shut), tabs, body);
  document.body.append(box);

  function show(id) {
    for (const [t] of TABS) {
      const on = t === id;
      $(`tab-${t}`).setAttribute('aria-selected', on);
      $(`tab-${t}`).tabIndex = on ? 0 : -1;
      $(`page-${t}`).hidden = !on;
    }
    body.scrollTop = 0;
    if (root.classList.contains('settings')) refresh(id);
    localStorage.setItem(TAB_KEY, id);
  }
  const saved = localStorage.getItem(TAB_KEY);
  show(TABS.some(([t]) => t === saved) ? saved : 'look');

  // The app makes room beside her; in a plain browser the settings cover the window.
  bridge?.onPanel((p) => {
    root.classList.toggle('beside', Boolean(p));
    root.dataset.side = p?.side ?? '';
    root.style.setProperty('--left', `${p?.side === 'left' ? p.width : 0}px`);
    root.style.setProperty('--right', `${p?.side === 'right' ? p.width : 0}px`);
    root.style.setProperty('--up', `${p?.extra ?? 0}px`);
    root.style.setProperty('--down', `${p?.under ?? 0}px`);
    window.dispatchEvent(new Event('resize'));
  });

  const api = {
    open(tab) {
      if (tab) show(tab);
      root.classList.add('settings');
      refresh(localStorage.getItem(TAB_KEY));
      sessionStorage.setItem('settings-open', '1'); // choosing a character reloads the page
      bridge?.set('panel', true);
      if (bridge) drawScreens();
      bridge?.state().then((s) => { quiet.checked = s.quiet; top.checked = s.top; $('scale').value = s.size; });
    },
    close() { root.classList.remove('settings'); sessionStorage.removeItem('settings-open'); bridge?.set('panel', false); },
    shown: () => root.classList.contains('settings'),
    refresh() { for (const c of [faces, added, natures, voices, models, levels]) c.mark(); },
  };
  if (sessionStorage.getItem('settings-open')) api.open();
  // "Chybí klíč" used to be said while the field for it was hidden.
  new MutationObserver(() => { if (/^(Chybí klíč|Tohle není)/.test(status.textContent)) { api.open('brain'); $(core.live.key().name)?.focus(); } }).observe(status, { childList: true });
  return api;
}
