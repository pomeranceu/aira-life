// She draws: the core sends the picture shape by shape (Drawing.java), a sheet of paper opens beside her and draws it (paper.js), and
// with the notepad in her hands she follows the pen there.
export class Drawing {
  constructor(core, bridge) {
    Object.assign(this, { core, bridge, props: core.life.props });
    this.channel = new BroadcastChannel('aira-paper');
    this.channel.onmessage = ({ data }) => this.paper(data);
  }

  /** draw = she gets ready, draw.shape = one more shape, draw.write = words in her own hand, draw.end = that was the last one. */
  async tell(m) {
    if (m.type === 'draw') {
      Object.assign(this, { id: m.id, waiting: [], lies: false, any: false, wrote: false });
      this.props.start('draw', 240);
      return;
    }
    if (m.id !== this.id) return;
    if (m.type === 'draw.end') { if (this.any) this.put({ end: true }); else this.props.stop(); return; }
    this.wrote ||= m.type === 'draw.write';
    this.put(this.wrote ? { write: m.text } : { shape: m.svg });
    if (this.any) return;
    this.any = true;
    if (!await Promise.resolve(this.bridge?.paper()).catch(() => false)) { this.core.send({ type: 'draw.open', ok: false }); this.props.stop(); }
  }

  put(what) { if (this.lies) this.channel.postMessage(what); else this.waiting.push(what); }

  paper(m) {
    if (m.ready) {
      this.lies = true;
      for (const what of this.waiting.splice(0)) this.channel.postMessage(what);
      this.core.send({ type: 'draw.open', ok: true });
    }
    if (m.pen) this.props.pen = m.pen;
    if (!m.done || this.props.kind !== 'draw') return;
    if (m.closed && !this.lies) return; // the old sheet makes room for the new one
    this.props.stop();
    if (m.closed) return;
    const { live } = this.core;
    setTimeout(() => { if (!this.core.bodyBusy) this.core.director.perform('moment:done'); }, 600);
    const [en, cs] = this.wrote ? ['writing', 'text rukou dopsala'] : ['drawing', 'obrázek dokreslila'];
    if (live?.active && live.ready) live.speakUp(live.lang === 'en' ? `(You have just finished the ${en} and the user sees it. One short sentence about it, in character. Use no tools.)`
      : `(Právě jsi ${cs} a uživatel ho vidí. Řekni k němu jednu krátkou větu, ve své povaze. Nástroje nepoužívej.)`);
  }
}
