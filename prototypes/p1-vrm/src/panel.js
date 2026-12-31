// The call panel shared by every brain: call button, personality, key, transcript, typed messages.
import { ClapDetector } from './claps.js';
import { PERSONAS, eyesOpen, ownWords } from './personas.js';
import { fillVoices } from './voices.js';

const OWN_WORDS = 3; // level 2: at most this many times before the user answers, each time after a longer quiet
const LONGEST = 90; // s of quiet at level 3
const ASLEEP = 120; // s, level 3 while the user is busy with something else
const BRIEF_MS = 60000; // her brain stays ready this long after a touch without a call
const LOG_LINES = 30; // kept in this browser and given to the model at the start of a call
export const $ = (id) => document.getElementById(id);

/** A brain extends this with: static options/optionLabel/keyLabel/keyName, call(), connect() (apply settings now), sendText(), speakUp(note), hangUp(). */
export class LivePanel {
  constructor(core) {
    this.core = core;
    this.log = JSON.parse(localStorage.getItem('aira-log') || '[]');
    core.live = this;
    document.body.classList.add('live');
    $('live-panel').hidden = false;
    const { options, voices, optionLabel, optionId } = this.constructor;
    for (const [id, p] of Object.entries(PERSONAS)) $('live-persona').add(new Option(p.label, id));
    if (voices) fillVoices($('live-option'), voices);
    else for (const [value, label] of options) $('live-option').add(new Option(label, value));
    $('live-option-label').textContent = optionLabel;
    this.remember('live-persona', 'live-persona');
    this.remember('live-option', optionId);
    this.wireKeys();
    $('live-call').onclick = () => (this.active ? this.hangUp('Hovor skončil.') : this.call());
    $('live-forget-log').onclick = () => {
      this.log = [];
      localStorage.removeItem('aira-log');
      this.draw();
      this.core.send({ type: 'chat.new', forget: true });
      if (this.active) this.connect();
    };
    $('live-chat').onsubmit = (e) => {
      e.preventDefault();
      const text = $('live-text').value.trim();
      if (!text) return;
      if (!this.ready) { this.say('Nejdřív zavolej.'); return; }
      if (this.brief) this.warm(); // stays a while longer
      this.sendText(text);
      $('live-text').value = '';
    };
    const own = $('live-own');
    const was = localStorage.getItem('live-own');
    own.value = /^[123]$/.test(was) ? was : was === 'off' ? '1' : '2'; // on/off before 2026-12-28
    own.onchange = () => localStorage.setItem('live-own', own.value);
    this.heard();
    setInterval(() => this.maybeSpeak(), 1000);
    this.draw();
  }

  /** The user said something: the quiet starts again. */
  heard() { this.quietFrom = performance.now(); this.unanswered = 0; }

  /** How much she does on her own: 1 only answers, 2 sometimes speaks or moves, 3 does what she wants (reads the web, teases). */
  level() { return Number($('live-own').value); }

  sendEyes() {
    this.core.send({ type: 'eyes', on: eyesOpen() });
    this.core.send({ type: 'hand', on: Boolean(this.core.walker) && localStorage.getItem('live-walk') !== 'off' });
  }

  /** Seconds of quiet before she does something on her own; Infinity = not now. */
  patience() {
    const { quiet } = PERSONAS[$('live-persona').value];
    if (this.level() < 2) return Infinity;
    if (this.level() === 2) return this.awake && this.unanswered < OWN_WORDS ? quiet * (this.unanswered + 1) : Infinity;
    return this.awake ? Math.min(LONGEST, quiet * 0.4 * (1 + 0.5 * this.unanswered)) : ASLEEP;
  }

  /** Nobody is talking and nothing is being thought about. */
  canSpeakUp() { return Boolean(this.active && !this.core.speech.silent && this.ready && !this.core.speakingSince && !this.thinking && !this.hearing?.() && (this.awake || this.level() === 3)); }

  /** The microphone off in the middle of a call: the tracks give silence, whoever opened them. Called all the time, a new one may come. */
  holdMic() { for (const s of [this.stream, this.core.micStream]) s?.getTracks().forEach((t) => { t.enabled = !this.micOff; }); }

  /** In a call, or for a moment without one: only her voice, no microphone. */
  get online() { return this.active || this.brief; }

  /** Gets her brain ready without a call; false when it cannot be (no key, no internet). */
  async warm() {
    clearTimeout(this.leaving);
    if (!this.active) this.leaving = setTimeout(() => this.leave(), BRIEF_MS);
    if (this.ready) return true;
    if (!this.online) {
      if (!this.hasKey()) return false;
      this.brief = true;
      this.connect();
    }
    for (const t0 = performance.now(); !this.ready && this.online && performance.now() - t0 < 8000;) await new Promise((r) => { setTimeout(r, 50); });
    if (!this.ready) this.leave();
    return this.ready;
  }

  hasKey() { return Boolean($(this.key().name).value.trim()); }

  leave() {
    clearTimeout(this.leaving);
    if (!this.brief) return;
    this.brief = false;
    if (!this.active) this.ready = false;
  }

  /** The user did something to her: she answers aloud, with or without a call. `urgent` = also over her own words; `still()` = it is still going on; `first` = {cs, en} said at once. */
  async react(note, { urgent = false, still = () => true, first = null } = {}) {
    if (this.core.speech.silent || !urgent && (this.core.speakingSince || this.thinking)) return;
    if (!await this.warm() || !still()) return;
    this.quietFrom = performance.now();
    if (this.core.speakingSince || this.thinking) await this.hush();
    const lang = this.lang === 'en' ? 'en' : 'cs';
    this.speakUp(note[lang], false, true, first?.[lang] ?? '');
  }

  /** Stops her in the middle of a sentence. */
  hush() { this.core.stop(); }

  /** She reacts to something at once: {cs, en} stage direction. */
  own(note) {
    if (this.core.speech.silent) return;
    this.quietFrom = performance.now();
    this.speakUp(note[this.lang === 'en' ? 'en' : 'cs'], false, this.level() === 3);
  }

  /** Quiet for long enough: she does something nobody asked for. */
  maybeSpeak() {
    const now = performance.now();
    if (!this.canSpeakUp()) { if (!this.hearing?.()) this.quietFrom = now; return; }
    if (now - this.quietFrom < this.patience() * 1000) return;
    this.unanswered++;
    this.quietFrom = now;
    this.ownAct();
  }

  /** What she does then; a brain may have more to choose from. */
  ownAct() { this.speakUp(ownWords(this.lang), false, this.level() === 3); }

  /** The call has started: she speaks first. */
  welcome() {
    this.heard();
    if (this.level() < 2) return;
    const last = Number(localStorage.getItem('aira-last-talk'));
    this.speakUp(ownWords(this.lang, last ? (Date.now() - last) / 3600000 : null), true);
  }

  /** Select that survives a restart; a change during a call takes effect at once. */
  remember(id, storageKey) {
    const el = $(id);
    const saved = localStorage.getItem(storageKey);
    if ([...el.options].some((o) => o.value === saved)) el.value = saved;
    const note = () => { $('live-persona-note').textContent = PERSONAS[$('live-persona').value].note; };
    note();
    el.onchange = () => { localStorage.setItem(storageKey, el.value); note(); if (this.active) this.connect(); else this.leave(); };
  }

  /** Which key the current choice needs and where it is saved. */
  key() { return { label: this.constructor.keyLabel, name: this.constructor.keyName }; }

  /** Both keys are always there; "Zapamatovat" keeps one on this computer, "Odstranit" forgets it. A call remembers its key too. */
  wireKeys() {
    for (const row of document.querySelectorAll('.key')) {
      const input = row.querySelector('input');
      const save = row.querySelector('[data-save]');
      const forget = row.querySelector('[data-forget]');
      const show = () => {
        const saved = localStorage.getItem(input.id) ?? '';
        save.disabled = !input.value.trim() || input.value.trim() === saved;
        save.textContent = saved && input.value.trim() === saved ? 'Uloženo ✓' : 'Zapamatovat';
        forget.disabled = !saved && !input.value;
      };
      input.value = localStorage.getItem(input.id) ?? '';
      input.oninput = show;
      save.onclick = () => { if (this.saveKey(input)) this.say(`${this.keyLabel(input)} je uložený.`); show(); };
      forget.onclick = () => { localStorage.removeItem(input.id); input.value = ''; this.say(`${this.keyLabel(input)} je odstraněný.`); show(); };
      input.addEventListener('saved', show);
      show();
    }
  }

  keyLabel(input) { return input.labels[0].textContent; }

  /** False (and says why) without a key or with one for the other service: that is neither saved nor sent. */
  saveKey(input) {
    const key = input.value.trim();
    if (!key) { this.say('Chybí klíč.'); return false; }
    if (key.startsWith('nvapi-') !== (input.id === 'nvidia-key')) { this.say(`Tohle není ${this.keyLabel(input)}. Vlož správný.`); return false; }
    localStorage.setItem(input.id, key);
    input.dispatchEvent(new Event('saved'));
    return true;
  }

  /** The key for the current brain, or null (and its field opens). */
  takeKey() {
    const input = $(this.key().name);
    if (this.saveKey(input)) return input.value.trim();
    $('live-panel').querySelector('details').open = true;
    input.focus();
    return null;
  }

  /** Claps need the raw microphone: the call's own stream is cleaned of exactly such noises. */
  async startClaps(callStream, onClaps) {
    const deviceId = callStream?.getAudioTracks()[0].getSettings().deviceId;
    const raw = await navigator.mediaDevices.getUserMedia({ audio: { deviceId, echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
    if (!this.active) { raw.getTracks().forEach((t) => t.stop()); return; }
    const ctx = new AudioContext();
    this.stopClaps = () => { raw.getTracks().forEach((t) => t.stop()); ctx.close(); this.stopClaps = null; };
    const code = `registerProcessor('raw', class extends AudioWorkletProcessor {
      process([[ch]]) { if (ch) this.port.postMessage(ch.slice()); return true; } })`;
    await ctx.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
    if (!this.stopClaps) return; // hung up meanwhile
    const claps = new ClapDetector(ctx.sampleRate);
    const node = new AudioWorkletNode(ctx, 'raw');
    node.port.onmessage = (e) => {
      if (claps.feed(e.data)) onClaps();
    };
    ctx.createMediaStreamSource(raw).connect(node);
  }

  say(text) { if (!this.brief) $('live-status').textContent = text; }

  /** Tools and memory from the core; empty when it does not answer. */
  specs() {
    return new Promise((resolve) => {
      this.onSpecs = resolve;
      if (!this.core.send({ type: 'tools.list' })) resolve({ tools: [], memory: [] });
      setTimeout(() => resolve({ tools: [], memory: [] }), 3000);
    });
  }

  add(who, text, whole = false) {
    if (who === 'Ty') this.heard();
    localStorage.setItem('aira-last-talk', Date.now());
    const last = this.log.at(-1);
    const persona = $('live-persona').value;
    if (!whole && last?.who === who && last.persona === persona && !this.newLine) last.text += (/[.!?…]$/.test(last.text) && /^\p{Lu}/u.test(text) ? ' ' : '') + text; // the reply after a tool
    else this.log.push({ who, text: text.trimStart(), persona, ...(this.lang === 'en' && { lang: 'en' }) });
    this.newLine = whole;
    this.log.splice(0, this.log.length - LOG_LINES);
    if (who === 'Ty') this.core.moments?.said(this.log.at(-1).text);
    localStorage.setItem('aira-log', JSON.stringify(this.log));
    this.draw();
  }

  draw() {
    $('live-log').replaceChildren(...this.log.map((x) => Object.assign(document.createElement('p'), { textContent: `${x.who}: ${x.text}` })));
    $('live-log').scrollTop = $('live-log').scrollHeight;
  }
}
