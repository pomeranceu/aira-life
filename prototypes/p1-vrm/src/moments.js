// Her body goes with what is happening: she takes a notepad when she is asked to write something, a laptop or a magnifying glass when she
// looks something up, headphones or loudspeakers with music; she is annoyed when it fails and dizzy after a wild ride.
const DOES = { web_search: 'type', video_search: 'type', youtube_open: 'type', open_url: 'type', app_type: 'type', open_application: 'type', obs_scene: 'type',
  search_files: 'search', list_allowed_directory: 'search', open_file: 'search', web_read: 'read', read_text_file: 'read', task_list: 'read',
  look_at_screen: 'peer', app_look: 'peer', create_text_file: 'write', save_to_desktop: 'write', show_draft: 'write', list_edit: 'write', task_add: 'write' };
const LEAST = 2600; // ms; a tool done in no time would only make her twitch
const DONE = ['create_text_file', 'save_to_desktop', 'show_draft', 'video_search', 'open_application'];
const PLAIN = (text) => text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '');
const WRITE = /\b(napis|sepis|zapis|poznamenej|pis)(te|es)?\b|\b(?<!\b(jsi|jsem|co|uz) (mi )?)(napsala|sepsala|zapsala|napsat|sepsat|zapsat)\b(?! jsi)|\b(write|jot|note|scribble)( \w+)? (me|us|down|this|that|it|a|an|the|some|something)\b/;
const NOT = /\b(nepis|nenapis|nezapis|don ?'?t write|do not write|never write|neumis)\w*/;

/** The user wants something written: "napiš mi básničku", "write me a poem". */
export const asksToWrite = (text) => { const t = PLAIN(text); return WRITE.test(t) && !NOT.test(t); };

export class Moments {
  constructor(core) {
    this.core = core;
    this.props = core.life.props;
    this.props.walks = () => Boolean(core.walker?.walking);
    this.unanswered = 0;
    setInterval(() => this.tick(), 500);
  }

  /** The user said or wrote this. */
  said(text) {
    if (this.heard === text) return;
    this.heard = text;
    if (asksToWrite(text) && this.props.start('write', 60)) this.writes = performance.now();
  }

  /** Written: she has said it all and thinks no more. And tapping when she got no answer. */
  tick() {
    const { core } = this;
    if (this.writes && performance.now() - this.writes > 5000 && !core.speakingSince && !core.live?.thinking && !this.tools) { this.writes = 0; if (this.props.kind === 'write') this.props.stop(); }
    const left = core.live?.unanswered ?? 0;
    if (left > this.unanswered) this.wait = 6;
    this.unanswered = left;
    if (this.wait > 0 && !core.speakingSince) { this.wait -= 0.5; if (!this.wait && left && !core.bodyBusy) core.director.perform('bored:move'); }
    if (this.asks && performance.now() > this.asks) this.still();
  }

  tool({ tool, phase }) {
    if (tool === 'music_stop' && phase === 'success') this.music(null);
    if (phase === 'start') {
      this.tools = (this.tools ?? 0) + 1;
      this.since = performance.now();
      if (!DOES[tool] || this.writes || this.core.bodyBusy || this.core.walker?.walking) return;
      clearTimeout(this.rest);
      if (this.props.start(DOES[tool], 60)) this.now = tool;
      return;
    }
    this.tools = Math.max(0, (this.tools ?? 1) - 1);
    if (tool === 'spotify_play' && phase === 'success') this.music('phones', true);
    const mine = this.now === tool;
    if (mine) this.now = null;
    if (!mine && phase === 'success') return;
    clearTimeout(this.rest);
    this.rest = setTimeout(() => {
      if (mine && !this.writes) this.props.stop();
      const mood = phase !== 'success' ? 'moment:failed' : DONE.includes(tool) ? 'moment:done' : null;
      if (mood && !this.writes) setTimeout(() => { if (!this.props.busy && !this.core.bodyBusy) this.core.director.perform(mood); }, 500);
    }, Math.max(0, LEAST - (performance.now() - this.since)));
  }

  /** `watch` = another program plays it: only Windows knows when it ends. */
  music(on, watch = false) {
    this.props.play(on);
    this.asks = on && watch ? performance.now() + 15000 : 0;
  }

  async still() {
    this.asks = performance.now() + 15000;
    if (!await this.core.somethingPlays() && this.asks) this.music(null);
  }

  /** A movement as soon as she stands free on her feet, at most `seconds` later. */
  soon(id, seconds = 9) {
    const { core } = this;
    const again = () => {
      if (!core.posture && core.walker?.free(true) && !core.life.lifted && !core.bodyBusy) core.director.run(core.director.catalog.get(id));
      else if ((seconds -= 0.4) > 0) setTimeout(again, 400);
    };
    setTimeout(again, 400);
  }
}
