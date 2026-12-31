// Text model as the brain (Gemini's or NVIDIA's free API, or the local Ollama), with speech on this computer: the core listens
// (VAD + Whisper), asks the model, runs tools and speaks. All English, only Gemini speaks Czech. This panel only sets it up and shows the talk.
import { LivePanel, $ } from './panel.js';
import { voiceKey } from './natures.js';
import { PERSONAS, englishPrompt, rivalNote, systemPrompt } from './personas.js';
import { onScreen } from './self.js';
import { LOCAL_VOICES, fillVoices } from './voices.js';

const LOCAL = 'local'; // the model installed in Ollama on this computer
/** She speaks English with every model except Gemini (the user's rule). */
const languageOf = (model) => (model.startsWith('gemini-') ? 'cs' : 'en');
const WAITING = 'Řekni „Airo“ nebo třikrát tleskni.';
const STATES = { user_speaking: 'Poslouchám…', transcribing: 'Přepisuju…', waiting_for_more: 'Čekám, jestli to dořekneš…', thinking: 'Přemýšlí…' };

export class CloudBrain extends LivePanel {
  static options = [['gemini-3.5-flash-lite', 'Gemini 3.5 Flash-Lite (česky)'], [LOCAL, 'Nejrychlejší · místní model (anglicky, bez limitu)'], ['qwen/qwen4-35b-a3b', 'NVIDIA · Qwen 4 35B (anglicky)'], ['z-ai/glm-5.3-flash', 'NVIDIA · GLM 5.3 Flash (anglicky)'],
    ['minimaxai/minimax-m3.1-flash', 'NVIDIA · MiniMax M3.1 (anglicky)'], ['moonshotai/kimi-k3.1-pro', 'NVIDIA · Kimi K3.1 Pro (anglicky)']];
  static optionLabel = 'Model';
  static optionId = 'live-text-model';

  constructor(core) {
    // "Fastest" used to try NVIDIA first; its models took 3-12 s for a reply, the local one 1-2 s (2026-12-26).
    if (localStorage.getItem(CloudBrain.optionId) === 'auto') localStorage.setItem(CloudBrain.optionId, LOCAL);
    super(core);
    const voice = $('live-voice');
    $('live-voice-row').hidden = false;
    this.showVoices();
    const sample = () => {
      this.core.stop(); // the core skips the sample while the previous one is still heard
      this.say('Připravuju hlas…');
      if (!this.sendVoice(true)) this.say('Jádro AIRY neběží, hlas se použije při hovoru.');
    };
    const ifOther = (change) => () => { const was = voice.value; change(); if (voice.value !== was) sample(); };
    $('live-option').addEventListener('change', ifOther(() => { if (!this.active) this.showVoices(); }));
    $('live-persona').addEventListener('change', ifOther(() => this.chooseVoice()));
    voice.onchange = () => { localStorage.setItem(this.voiceKey(), voice.value); sample(); };
    core.onTool = (m) => { if (m.type === 'tools.specs') this.onSpecs?.(m); };
    core.onTalk = (m) => this.onTalk(m);
    core.onMicFrame = (pcm) => { $('live-level').value = new Int16Array(pcm).reduce((a, s) => Math.max(a, Math.abs(s)), 0) / 32768; };
  }

  /** Where the user's choice is saved: in English every personality has a voice of its own. */
  voiceKey() { return voiceKey(this.voiceLang, $('live-persona').value); }

  /** Selects the voice the user chose last time, else the one that belongs to the personality. */
  chooseVoice() {
    const voice = $('live-voice');
    const has = (v) => [...voice.options].some((o) => o.value === v);
    const wanted = [localStorage.getItem(this.voiceKey()), PERSONAS[$('live-persona').value].voice].find(has);
    if (wanted) voice.value = wanted;
  }

  /** The voices for the language of the brain. */
  showVoices(lang = languageOf($('live-option').value)) {
    if (this.voiceLang === lang) return;
    this.voiceLang = lang;
    fillVoices($('live-voice'), LOCAL_VOICES[lang]);
    this.chooseVoice();
    this.core.send({ type: 'voices.list' });
  }

  /** Tells the core which voice to use; `sample`: she says a sentence with it. */
  sendVoice(sample = false) {
    return this.core.send({ type: 'voice.set', voice: $('live-voice').value, lang: this.voiceLang, sample });
  }

  onVoice(m) {
    if (m.type === 'voices') {
      for (const v of m.voices) {
        const o = [...$('live-voice').options].find((x) => x.value === v.name);
        if (o) o.textContent = o.textContent.replace(/ · stáhne.*/, '') + (v.downloaded ? '' : ' · stáhne se (asi 6 MB)');
      }
      return;
    }
    if (m.voice !== $('live-voice').value) return;
    if (m.type === 'voice.error') { this.say('Tenhle hlas se nepodařilo připravit, zůstává předchozí. Stažení potřebuje internet.'); return; }
    this.core.send({ type: 'voices.list' });
    if (this.active) this.calm(); else this.say('Hlas je připravený.');
  }

  service() { return $('live-option').value.startsWith('gemini-') ? 'Gemini' : 'NVIDIA'; }

  key() { return { label: `Klíč ${this.service()}`, name: `${this.service().toLowerCase()}-key` }; }

  sendText(text) {
    this.add('Ty', text, true);
    this.core.say(text);
  }

  /** The core speaks up only when nothing else is running, so it is told a moment after the stop. */
  hush() { super.hush(); return new Promise((r) => { setTimeout(r, 150); }); }

  hasKey() { return this.core.connected && ($('live-option').value === LOCAL || super.hasKey()); }

  speakUp(note, call = false, asleep = false, first = '') { this.core.send({ type: 'chat.own', text: note, call, asleep, first }); }

  /** In English she decides for herself what to do in a quiet moment (core: Life.java, one short request each time). */
  ownAct() {
    if (this.lang !== 'en') { super.ownAct(); return; }
    this.deciding = performance.now() + 30000; // until life.done
    this.core.send({ type: 'life', level: this.level() });
  }

  maybeSpeak() { if (!(this.deciding > performance.now())) super.maybeSpeak(); }

  /** The user is talking or being transcribed right now. */
  hearing() { return this.userTalks; }

  async call() {
    const local = $('live-option').value === LOCAL;
    if (!local && !this.takeKey()) return;
    if (!this.core.connected) { this.say('Jádro AIRY neběží, spusť ji znovu zástupcem na ploše.'); return; }
    this.leave();
    this.active = true;
    $('live-call').textContent = 'Zavěsit';
    await this.connect();
    if (!this.active) return;
    try {
      this.say('Čekám na povolení mikrofonu…');
      await this.core.startMic();
      if (!this.active) { this.core.stopMic(); return; }
      $('live-mic').textContent = this.core.micStream?.getAudioTracks()[0].label ?? '';
      this.calm();
      await this.startClaps(this.core.micStream, () => {
        if (!this.awake && !this.core.speakingSince) this.core.send({ type: 'attention.claps' });
      });
    } catch (err) {
      this.say(`Mikrofon nejde zapnout (${err.message}). Psát můžeš.`);
    }
    if (!this.active) return;
    this.core.send({ type: 'health.check' });
    this.welcome();
  }

  /** What of this computer she misses right now; asked again until it runs (the voices load up to two minutes). */
  onHealth(runs) {
    clearTimeout(this.healthTimer);
    if (!this.active) return;
    const missing = [!runs.ears && 'Neslyším tě, neběží rozpoznávání řeči. Psát můžeš.', !runs.voice && 'Neběží mi hlas, odpovídám jen textem.',
      !runs.local && $('live-option').value === LOCAL && 'Neběží mi mozek (Ollama).'].filter(Boolean);
    const had = this.trouble;
    this.trouble = missing.length ? `${missing.join(' ')} Když to do dvou minut nenaskočí, ukonči mě a spusť znovu.` : '';
    if (missing.length) this.healthTimer = setTimeout(() => this.core.send({ type: 'health.check' }), 15000);
    if (this.trouble !== (had ?? '') && !this.thinking && !this.userTalks) this.calm();
  }

  /** The status between sentences. */
  calm() {
    if (this.trouble && !this.thinking) { this.say(this.trouble); return; }
    this.say(this.thinking ? STATES.thinking : this.awake ? (this.lang === 'en' ? 'Mluv anglicky, poslouchá tě.' : 'Mluv, poslouchá tě.') : `${this.fallback ?? ''} ${this.lang === 'en' ? 'Mluv anglicky: řekni „Aira“ nebo třikrát tleskni.' : WAITING}`.trim());
  }

  /** The model to use now: the chosen one if it answers, else the local one; null = bad key. */
  async pick() {
    const chosen = $('live-option').value;
    this.fallback = null;
    if (chosen === LOCAL) return LOCAL;
    this.say(`Zkouším, jestli ${this.service()} odpoví…`);
    const m = await new Promise((resolve) => {
      this.onPicked = resolve;
      this.core.send({ type: 'brain.pick', key: $(this.key().name).value.trim(), models: [chosen] });
      setTimeout(() => resolve({}), 15000);
    });
    if (m.refused) return null;
    if (!m.model) this.fallback = `${this.service()} teď neodpovídá, jedu na místním modelu${languageOf(chosen) === 'cs' ? ', ten mluví anglicky' : ''}.`;
    return m.model || LOCAL;
  }

  /** Sends the model, key and personality to the core; the next reply uses them. */
  async connect() {
    const { memory } = await this.specs();
    const chosen = $('live-option').value;
    if (chosen !== LOCAL && !this.takeKey()) { this.hangUp($('live-status').textContent); return; }
    const model = await this.pick();
    if (!this.online) return;
    if (!model && this.brief) { this.leave(); return; }
    if (!model) { this.hangUp(`Služba ${this.service()} nepřijala klíč.`); return; }
    const persona = $('live-persona').value;
    this.core.mood = PERSONAS[persona].mood;
    this.lang = languageOf(model);
    this.core.send({ type: 'brain.set', model, lang: this.lang, rival: rivalNote(persona, this.lang), key: model === LOCAL ? '' : $(this.key().name).value.trim(),
      prompt: this.lang === 'en' ? englishPrompt(persona, { memory, log: this.log, self: onScreen(true), model: model === LOCAL ? 'Qwen, running right on this computer' : `${model} through ${this.service()}` })
        : systemPrompt(persona, { memory, log: this.log, self: onScreen(false), tools: true, body: true, model: `${model} přes ${this.service()}` }) });
    this.showVoices(this.lang);
    this.sendVoice();
    this.ready = true;
    this.calm();
  }

  onTalk(m) {
    if (m.type === 'hello') { this.core.send({ type: 'voices.list' }); this.sendEyes(); }
    if (m.type === 'life.done') { this.deciding = 0; this.quietFrom = performance.now(); return; }
    if (m.type === 'life.block') { this.core.walker?.getInWay(); return; }
    if (m.type.startsWith('voice')) { this.onVoice(m); return; }
    if (m.type === 'brain.picked') this.onPicked?.(m);
    if (m.type === 'attention') { this.awake = m.awake; if (this.active) this.calm(); return; }
    if (m.type === 'turn.state' || m.type === 'error') clearTimeout(this.stuck);
    if (m.type === 'error' && this.active) { this.thinking ? this.calm() : this.say(this.lang === 'en' && m.message.startsWith('Nerozuměla') ? 'Nerozuměla jsem. Mluv anglicky, česky umí jen s Gemini.' : m.message); return; }
    if (m.type === 'transcript') this.add('Ty', m.text, true);
    if (m.type === 'chat.done' && m.text.trim()) this.add('Aira', m.text.replace(/\[\[.*?\]\]/g, '').trim(), true);
    if (m.type !== 'turn.state' || !this.active) return;
    this.userTalks = ['user_speaking', 'transcribing', 'waiting_for_more'].includes(m.state);
    if (m.state !== 'user_speaking' && m.state !== 'transcribing') this.thinking = m.state === 'thinking';
    // A noise too short to transcribe gets no further message from the core.
    if (m.state === 'transcribing') this.stuck = setTimeout(() => { this.userTalks = false; this.calm(); }, 6000);
    if (m.state === 'error') this.say(m.message);
    else if (STATES[m.state]) this.say(STATES[m.state]);
    else if (m.state !== 'idle' || !/požadavek|vrátil|teď neodpovídá|nepřijala/.test($('live-status').textContent)) this.calm();
  }

  hangUp(message) {
    this.active = false;
    this.ready = false;
    $('live-call').textContent = 'Zavolat';
    $('live-level').value = 0;
    $('live-mic').textContent = '';
    this.thinking = false;
    this.awake = false;
    this.stopClaps?.();
    clearTimeout(this.stuck);
    clearTimeout(this.healthTimer);
    this.trouble = '';
    this.core.stopMic();
    this.core.stop();
    this.say(message);
  }
}
