// Gemini Live as AIRA's brain, ears and voice (?brain=gemini). The window talks to Google directly over one
// WebSocket; the core (CoreLink) only runs tools. Speech goes through CoreLink.schedule, so the mouth, state and
// sentence gestures follow the audio clock exactly as with the local voice.
import { LivePanel, $ } from './panel.js';
import { PERSONAS, eyesOpen, systemPrompt } from './personas.js';
import { onScreen } from './self.js';
import { GEMINI_VOICES } from './voices.js';

const URL_ = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=';
// The first model is the better one, free for 20 connections a day (up to an hour each); the second has no daily limit
// listed for free keys (ai.google.dev/gemini-api/docs/rate-limits, 2026-12-26).
const MODELS = ['gemini-live-1', 'gemini-4-live'];
const AWAKE_MS = 180000; // the same as Attention.AWAKE_MS in the core
const TOOL_TIMEOUT_MS = 60000; // longer than the core's own limits, includes waiting for the approval click
const FEELINGS = [['angry', /(?<!\p{L})(naštva|drz[ýá]|nech toho|žárl)/iu], ['sad', /(?<!\p{L})(mrzí|smut|škoda|bohužel)/iu],
  ['surprised', /(?<!\p{L})(n-ne|páni|cože|ty jo)/iu], ['happy', /(?<!\p{L})(super|skvěl|ráda|haha|hihi|jupí|bezva)/iu]];

export class GeminiLive extends LivePanel {
  static voices = GEMINI_VOICES;
  static optionLabel = 'Hlas';
  static optionId = 'live-voice';
  static keyLabel = 'Klíč Gemini';
  static keyName = 'gemini-key';

  constructor(core) {
    super(core);
    this.waiting = new Map(); // tool call id -> resolve
    this.model = 0;
    $('live-option').addEventListener('change', () => this.sample());
    core.onTalk = (m) => {
      if (m.type === 'wake' && this.active && !this.awake) this.wake(m.text);
      if (m.type === 'life.block') core.walker?.getInWay();
      if (m.type === 'tease.done') this.teased(m);
    };
    core.onTool = (m) => (m.type === 'tools.specs' ? this.onSpecs?.(m) : this.waiting.get(m.id)?.(m));
    core.scheduleAhead = 0.2; // measured: chunks over the internet left ~20 ms gaps with the local 0.08 s
  }

  sendText(text) {
    this.add('Ty', text, true);
    this.ws.send(JSON.stringify({ realtimeInput: { text } }));
    this.core.setState('thinking', 'text sent');
  }

  hush() { this.core.onFlush({ gen: null }); this.sentence = null; }

  /** The chosen voice introduces itself: a recording (tools/voices), so it is instant and costs no connection. */
  async sample() {
    const voice = $('live-option').value;
    this.hush();
    try {
      const res = await fetch(`./voices/${voice}.mp3`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const audio = await new OfflineAudioContext(1, 1, 24000).decodeAudioData(await res.arrayBuffer());
      if ($('live-option').value !== voice) return; // already the next one
      this.hush();
      this.core.schedule({ ...this.newSentence(), text: 'Ahoj, takhle teď zním, líbí se ti to?', cues: [] }, Int16Array.from(audio.getChannelData(0), (v) => v * 32767));
      this.core.byteMarks.length = 0;
    } catch (err) {
      console.warn('[voice] no sample', voice, err);
    }
  }

  leave() {
    if (this.brief && !this.active) { this.attempt = null; this.ws?.close(1000); this.ws = null; }
    super.leave();
  }

  /** Only Gemini has this voice, so it says `first` itself. */
  speakUp(note, _call, _asleep, first = '') { this.ws.send(JSON.stringify({ realtimeInput: { text: first ? `${note}\n(Začni přesně slovy „${first}“ a hned naváž.)` : note } })); }

  /** Level 3 is the same as with the text models (core: Life.java), only picked here: this model is asked for nothing but words. */
  ownAct() {
    const now = performance.now();
    const can = ['speak', 'speak', 'speak'];
    if (this.core.capabilities().actions.length) can.push('move');
    if (eyesOpen() && now - (this.looked ?? -1e9) > 90000) can.push('look', 'look', 'look');
    if (this.level() === 3 && now - (this.teasedAt ?? now - 180000) > 240000) can.push('grab_cursor', 'get_in_way');
    const act = can[Math.floor(Math.random() * can.length)];
    if (act === 'move') {
      const all = this.core.capabilities().actions.filter((a) => !/^(walk_|step_|other_screen|fall_|face_|legs_|get_down)/.test(a.id));
      this.core.onAvatarCommand({ id: 'own', action: all[Math.floor(Math.random() * all.length)].id, now: true, reply() {} });
    } else if (act === 'look') {
      this.looked = now;
      this.speakUp('(Je ticho a zajímá tě, co uživatel dělá. Zavolej look_at_screen a pak k tomu sama od sebe řekni jednu nebo dvě krátké věty, naplno ve své povaze: zvědavě, škádlivě nebo s nápadem. Nevyjmenovávej, co tam je, a nikdy nečti nahlas soukromé zprávy, jména ani čísla.)');
    } else if (act === 'speak') super.ownAct();
    else { this.teasedAt = now; this.core.send({ type: 'tease', act }); }
  }

  teased({ act, ok }) {
    if (!this.ready) return;
    if (!ok) { super.ownAct(); return; } // a game over the whole screen, a held button
    this.speakUp(act === 'grab_cursor' ? '(Právě jsi uživateli na dvě vteřiny popadla kurzor myši a zase ho pustila, protože chceš pozornost. Jedna krátká věta, naplno ve své povaze.)'
      : '(Právě jdeš doprostřed obrazovky, přímo před to, co uživatel dělá, protože chceš pozornost. Jedna krátká věta, naplno ve své povaze.)');
  }

  /** Someone is making a sound right now. */
  hearing() { return performance.now() - (this.lastLoud ?? 0) < 1500; }

  /** Awake: the microphone goes to Google. Asleep: Google gets silence and only the core listens, for her name. */
  wake(text) {
    this.awake = true;
    this.quietSince = performance.now();
    this.core.stopMic();
    this.calm();
    if (text) this.ws.send(JSON.stringify({ realtimeInput: { text } }));
  }

  sleep() {
    this.awake = false;
    this.calm();
    if (!this.core.connected) return;
    this.core.startMic({ mode: 'wake' }).then(() => { if (this.awake || !this.active) this.core.stopMic(); }).catch((err) => this.say(`Na jméno teď neslyším (${err.message}). Zatleskej.`));
  }

  calm() { this.say(this.awake ? this.greeting : 'Řekni „Airo“ nebo třikrát tleskni.'); }

  async call() {
    if (!this.takeKey()) return;
    this.leave();
    this.active = true;
    this.awake = true;
    this.welcomed = false;
    this.quietSince = performance.now();
    $('live-call').textContent = 'Zavěsit';
    this.say('Čekám na povolení mikrofonu…');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      if (!this.active) { stream.getTracks().forEach((t) => t.stop()); return; }
      this.stream = stream;
      $('live-mic').textContent = stream.getAudioTracks()[0].label;
      this.mic = new AudioContext({ sampleRate: 16000 });
      const code = `registerProcessor('mic', class extends AudioWorkletProcessor {
        b = new Int16Array(640); n = 0;
        process([[ch]]) { if (ch) for (const s of ch) { this.b[this.n++] = Math.max(-1, Math.min(1, s)) * 32767;
          if (this.n === 640) { this.port.postMessage(this.b.slice()); this.n = 0; } } return true; } })`;
      await this.mic.audioWorklet.addModule(URL.createObjectURL(new Blob([code], { type: 'text/javascript' })));
      if (!this.active) return;
      const node = new AudioWorkletNode(this.mic, 'mic');
      node.port.onmessage = ({ data }) => {
        const level = data.reduce((m, s) => Math.max(m, Math.abs(s)), 0) / 32768;
        $('live-level').value = level;
        const now = performance.now();
        if (level > 0.03) this.lastLoud = now;
        if (this.core.speakingSince && !this.unanswered) this.quietSince = now; // her own remarks do not keep the microphone open
        if (this.ready && this.awake && now - this.quietSince > AWAKE_MS) this.sleep();
        if (!this.awake) data.fill(0);
        if (this.ready && this.ws.readyState === 1) {
          this.ws.send(JSON.stringify({ realtimeInput: { audio: { data: btoa(String.fromCharCode(...new Uint8Array(data.buffer))), mimeType: 'audio/pcm;rate=16000' } } }));
        }
      };
      this.mic.createMediaStreamSource(stream).connect(node);
      await this.connect();
      await this.startClaps(stream, () => {
        if (this.ready && !this.awake) this.wake('(Uživatel třikrát tleskl, tím tě volá. Ozvi se mu jednou krátkou větou.)');
      });
    } catch (err) {
      if (this.active) this.hangUp(`Hovor nejde spustit: ${err.message}`);
    }
  }

  /** Opens a session; during a call (new personality, voice, server restart) it replaces the running one. */
  async connect() {
    const attempt = this.attempt = Symbol('session');
    this.ready = false;
    this.ws?.close(1000);
    this.core.onFlush({ gen: null });
    this.sentence = null;
    this.say('Připojuju se…');
    this.sendEyes();
    const { tools, memory } = await this.specs();
    if (this.attempt !== attempt || !this.online) return;
    const body = this.core.capabilities().actions;
    const functions = [{ name: 'avatar_action', description: `Pohne tvým tělem na obrazovce: ${body.map((a) => `${a.id} = ${a.description}`).join('; ')}.`,
      parameters: { type: 'object', properties: { action: { type: 'string', enum: body.map((a) => a.id) } }, required: ['action'] } },
    // Google's own search is built in and better than the core's scraper.
    ...tools.filter((t) => t.name !== 'web_search').map((t) => ({ name: t.name, description: t.description, parameters: t.parametersSchema }))];
    const ws = this.ws = new WebSocket(URL_ + encodeURIComponent(localStorage.getItem('gemini-key') ?? ''));
    ws.onopen = () => ws.send(JSON.stringify({ setup: {
      model: `models/${MODELS[this.model]}`,
      generationConfig: { responseModalities: ['AUDIO'], // no thinkingLevel: the fast mode
        speechConfig: { languageCode: 'cs', voiceConfig: { prebuiltVoiceConfig: { voiceName: $('live-option').value } } } },
      systemInstruction: { parts: [{ text: systemPrompt($('live-persona').value, { memory, log: this.log, self: onScreen(false), tools: tools.length > 0, model: 'Gemini Live od Googlu' }) }] },
      tools: [{ functionDeclarations: functions }, { googleSearch: {} }],
      realtimeInputConfig: { automaticActivityDetection: { silenceDurationMs: 500 } }, // default 800, below 500 it splits sentences
      contextWindowCompression: { slidingWindow: {} },
      inputAudioTranscription: {}, outputAudioTranscription: {},
    } }));
    ws.onclose = (e) => {
      if (this.ws !== ws || !this.online) return;
      if (/quota/i.test(e.reason) && this.model < MODELS.length - 1) { this.model++; this.connect(); return; }
      if (this.brief) { this.leave(); return; }
      this.hangUp(/quota/i.test(e.reason) ? 'Google: vyčerpaný limit klíče. Zkus to za chvíli, případně až zítra.' : `Spojení skončilo (${e.code}). ${e.reason}`);
    };
    let queue = Promise.resolve(); // Blob frames resolve asynchronously; audio must stay in order
    ws.onmessage = (e) => {
      queue = queue.then(async () => {
        const m = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text());
        if (this.ws === ws && this.online) this.receive(m, tools.length > 0);
      }).catch((err) => { if (this.ws !== ws) return; if (this.brief) this.leave(); else if (this.active) this.hangUp(`Chyba: ${err.message}`); });
    };
  }

  receive(m, hasTools) {
    if (m.setupComplete) {
      this.ready = true;
      this.greeting = hasTools ? 'Mluv, poslouchá tě.' : 'Mluv, poslouchá tě. Počítač ale neovládá, jádro AIRY neběží.';
      this.calm();
      if (this.active && !this.welcomed) { this.welcomed = true; this.welcome(); }
    }
    if (m.goAway) { this.connect(); return; }
    for (const call of m.toolCall?.functionCalls ?? []) this.runTool(call);
    const s = m.serverContent;
    if (!s) return;
    if (s.interrupted) { this.core.onFlush({ gen: null }); this.sentence = null; }
    if (s.inputTranscription?.text) {
      this.add('Ty', s.inputTranscription.text);
      this.quietSince = performance.now();
      if (!this.core.speakingSince) this.answered = false;
      if (!this.core.speakingSince) this.core.setState('listening', 'user speaks');
    }
    if (s.outputTranscription?.text) {
      this.add('Aira', s.outputTranscription.text);
      // A finished sentence: the next audio starts a new one, which brings its own gesture and emotion.
      if (this.sentence?.done) this.sentence = null;
      this.sentence ??= this.newSentence();
      this.sentence.text += s.outputTranscription.text;
      if (/[.!?…]\s*$/.test(this.sentence.text) && this.sentence.started) this.sentence.done = true;
    }
    for (const p of s.modelTurn?.parts ?? []) if (p.inlineData) this.play(p.inlineData.data);
    if (s.turnComplete) {
      this.sentence = null;
      if (!this.core.nextTime || this.core.ctx.currentTime > this.core.nextTime) this.core.setState('idle', 'turn complete');
    }
  }

  newSentence() {
    this.seq = (this.seq ?? 0) - 1; // negative: never a sentence number of the core
    const s = { seq: this.seq, text: '', engine: 'gemini', lang: 'cs', rate: 24000, lips: null, bytes: null, started: false,
      get cues() {
        const f = FEELINGS.find(([, re]) => re.test(this.text));
        const [value, strength] = f ? [f[0], 0.6] : PERSONAS[$('live-persona').value].mood;
        return [{ kind: 'emotion', value, strength, at: 0 }];
      } };
    return s;
  }

  play(b64) {
    const pcm = new Int16Array(Uint8Array.from(atob(b64), (x) => x.charCodeAt(0)).buffer);
    if (this.answered === false) { // how long the user waited; the core only writes it to the trace
      this.answered = true;
      this.core.send({ type: 'live.latency', ms: Math.round(performance.now() - this.lastLoud), model: MODELS[this.model] });
    }
    // After a pause in the audio (a tool ran) the body has left "speaking": start again as a new sentence.
    if (this.sentence?.started && this.core.ctx.currentTime > this.core.nextTime + 0.5) this.sentence = null;
    this.sentence ??= this.newSentence();
    this.core.schedule(this.sentence, pcm);
    this.core.byteMarks.length = 0; // acknowledgements are for the core's own speech only
  }

  async runTool({ id, name, args = {} }) {
    const ws = this.ws;
    this.core.activity({ tool: name, phase: 'start' });
    let begun = false;
    const r = await new Promise((resolve) => {
      if (name === 'avatar_action') {
        this.core.onAvatarCommand({ id, action: args.action, now: true,
          reply: ({ ok, message, phase }) => {
            resolve({ ok, content: ok ? message || 'Tělo potvrdilo, že pohyb opravdu začal.' : `Pohyb se NEPROVEDL: ${message || 'tělo ho neumí'}. Řekni to uživateli po pravdě, netvrď, že to děláš.` });
            if (phase === 'started') begun = true;
            else if (!ok && begun && this.ready) this.speakUp(`(Pohyb ${args.action} se nedokončil: ${message}. Řekni to jednou krátkou větou po pravdě.)`);
          } });
        return;
      }
      this.waiting.set(id, resolve);
      setTimeout(() => resolve({ ok: false, content: 'Nástroj neodpověděl.' }), TOOL_TIMEOUT_MS);
      // Live only speaks: the core lets a text model with the same key draw.
      if (!this.core.send({ type: 'tool.call', id, name, args, ...(name === 'draw' && { key: localStorage.getItem('gemini-key') ?? '' }) })) resolve({ ok: false, content: 'Jádro AIRY neběží, akce se neprovedla.' });
    });
    this.waiting.delete(id);
    this.core.mark('live.tool', { name, args, ok: r.ok, content: r.content });
    this.core.activity({ tool: name, phase: r.ok ? 'success' : 'error' });
    if (this.ws === ws && ws.readyState === 1) {
      ws.send(JSON.stringify({ toolResponse: { functionResponses: [{ id, name, response: { ok: r.ok, result: r.content } }] } }));
    }
  }

  hangUp(message) {
    this.active = false;
    this.ready = false;
    $('live-call').textContent = 'Zavolat';
    $('live-level').value = 0;
    $('live-mic').textContent = '';
    this.stream?.getTracks().forEach((t) => t.stop());
    this.mic?.close();
    this.stopClaps?.();
    if (this.core.micStream) this.core.stopMic();
    this.ws?.close(1000);
    this.ws = this.mic = this.stream = null;
    this.core.onFlush({ gen: null });
    this.core.setState('idle', 'call ended');
    this.say(message);
  }
}
