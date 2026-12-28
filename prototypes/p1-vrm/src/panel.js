// The call panel shared by every brain: call button, personality, key, transcript, typed messages.
import { ClapDetector } from './claps.js';
import { PERSONAS, eyesOpen, ownWords } from './personas.js';
import { fillVoices } from './voices.js';

const OWN_WORDS = 3; // she speaks up on her own at most this many times before the user answers, each time after a longer quiet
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
    this.showKey();
    $('live-key').onchange = () => { if (this.keyFits()) { localStorage.setItem(this.key().name, $('live-key').value.trim()); this.say('Klíč je uložený.'); } }; // before a switch or restart loses it
    $('live-call').onclick = () => (this.active ? this.hangUp('Hovor skončil.') : this.call());
    $('live-forget-key').onclick = () => { localStorage.removeItem(this.key().name); $('live-key').value = ''; this.say('Klíč je zapomenutý.'); };
    $('live-forget-log').onclick = () => {
      this.log = [];
      localStorage.removeItem('aira-log');
      this.draw();
      this.core.send({ type: 'chat.new' });
      if (this.active) this.connect();
    };
    $('live-chat').onsubmit = (e) => {
      e.preventDefault();
      const text = $('live-text').value.trim();
      if (!text) return;
      if (!this.ready) { this.say('Nejdřív zavolej.'); return; }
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

  sendEyes() { this.core.send({ type: 'eyes', on: eyesOpen() }); }

  /** Quiet for long enough: she says something nobody asked for. */
  maybeSpeak() {
    const now = performance.now();
    if (!this.active || !this.ready || !this.awake || this.core.speakingSince || this.thinking) { this.quietFrom = now; return; }
    if (this.level() < 2 || this.unanswered >= OWN_WORDS || this.hearing?.()) return;
    if (now - this.quietFrom < PERSONAS[$('live-persona').value].quiet * 1000 * (this.unanswered + 1)) return;
    this.unanswered++;
    this.quietFrom = now;
    this.speakUp(ownWords(this.lang));
  }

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
    el.onchange = () => { localStorage.setItem(storageKey, el.value); note(); this.showKey(); if (this.active) this.connect(); };
  }

  /** Which key the current choice needs and where it is saved. */
  key() { return { label: this.constructor.keyLabel, name: this.constructor.keyName }; }

  showKey() {
    const { label, name } = this.key();
    $('live-key-label').textContent = label;
    $('live-key').value = localStorage.getItem(name) || '';
  }

  /** Something is filled in and it is not a key for the other service. */
  keyFits() {
    const key = $('live-key').value.trim();
    return key !== '' && key.startsWith('nvapi-') === (this.key().name === 'nvidia-key');
  }

  /** The key from the panel, saved in this browser; null (and the field opens) without it or with one for the other service. */
  takeKey() {
    const key = $('live-key').value.trim();
    if (!key) { $('live-panel').querySelector('details').open = true; $('live-key').focus(); this.say('Chybí klíč.'); return null; }
    if (!this.keyFits()) { // neither saved nor sent
      $('live-panel').querySelector('details').open = true;
      this.say(`Tohle není ${this.key().label}. Vlož správný, nebo přepni mozek.`);
      return null;
    }
    localStorage.setItem(this.key().name, key);
    return key;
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

  say(text) { $('live-status').textContent = text; }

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
    localStorage.setItem('aira-log', JSON.stringify(this.log));
    this.draw();
  }

  draw() {
    $('live-log').replaceChildren(...this.log.map((x) => Object.assign(document.createElement('p'), { textContent: `${x.who}: ${x.text}` })));
    $('live-log').scrollTop = $('live-log').scrollHeight;
  }
}
