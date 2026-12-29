// One output: a layer per number, each holding at most one graphic. The server says what should be on air; the stage
// gets there with the In and Out animations, one step at a time per layer, so fast keys never leave two graphics
// on one layer or cut an animation into pieces.
import { Graphic } from './render';
import type { ChannelView, LayerLook, OnAir } from './types';

interface Slot {
  el: HTMLDivElement;
  cur: { air: OnAir; g: Graphic } | null;
  want: OnAir | null;
  busy: boolean;
  /** graphics going out while the next one comes in (overlap) */
  leaving: Set<Graphic>;
}

export class Stage {
  private slots = new Map<number, Slot>();
  private offset = 0; // server clock - this clock
  private first = true;
  private look: Record<string, LayerLook> = {};
  constructor(readonly root: HTMLElement, private opts: { onIdle?: () => void } = {}) {}

  now = () => Date.now() + this.offset;
  setServerTime(serverNow: number) { this.offset = serverNow - Date.now(); }

  /** What the server says is on air now. */
  apply(view: ChannelView) {
    this.setServerTime(view.now);
    this.look = view.look ?? {};
    const seen = new Set<number>();
    for (const air of view.layers) { seen.add(air.layer); this.target(air.layer, air.state === 'out' ? null : air); }
    for (const [layer] of this.slots) if (!seen.has(layer)) this.target(layer, null);
    for (const [layer, s] of this.slots) this.dress(layer, s);
    this.first = false;
  }

  /** The layer's own place, size and opacity; a change of the settings while on air moves gently. */
  private dress(layer: number, s: Slot) {
    const l = this.look[layer];
    const transform = l && (l.x || l.y || l.scale !== 100) ? `translate(${l.x}px, ${l.y}px) scale(${l.scale / 100})` : '';
    s.el.style.transition = this.first ? '' : 'transform .3s, opacity .3s';
    if (s.el.style.transform !== transform) s.el.style.transform = transform;
    s.el.style.opacity = l && l.opacity !== 100 ? String(l.opacity / 100) : '';
  }

  private slot(layer: number): Slot {
    let s = this.slots.get(layer);
    if (!s) {
      const el = document.createElement('div');
      el.className = 'gfx-layer'; el.dataset.layer = String(layer);
      Object.assign(el.style, { position: 'absolute', inset: '0', zIndex: String(layer) });
      // layers in their order
      const after = [...this.slots.entries()].filter(([l]) => l > layer).sort((a, b) => a[0] - b[0])[0];
      if (after) this.root.insertBefore(el, after[1].el); else this.root.appendChild(el);
      s = { el, cur: null, want: null, busy: false, leaving: new Set() };
      this.slots.set(layer, s);
    }
    return s;
  }

  private target(layer: number, air: OnAir | null) {
    const s = this.slot(layer);
    s.want = air;
    // the same graphic with new data: no queue, it changes at once
    if (air && s.cur && s.cur.air.token === air.token) {
      if (air.rev !== s.cur.air.rev) { s.cur.g.update(air.data); s.cur.air = air; }
      if (!s.busy) return;
    }
    if (this.first && air && !s.cur) {
      // the page opened (or reconnected) while this was on air: no In from the start
      const g = this.make(air), elapsed = this.now() - air.at;
      s.el.appendChild(g.root); s.cur = { air, g };
      if (elapsed >= g.inMs) g.showEnd(); else void g.playIn(Math.max(0, elapsed));
      return;
    }
    // still coming in, but something else is wanted: it goes back the way it came, no waiting for the end of the In
    if (s.busy && s.cur && s.cur.air.token !== air?.token) void s.cur.g.playOut();
    void this.settle(s);
  }

  private make(air: OnAir) { return new Graphic(air.template, air.data, { now: this.now, takenAt: air.at }); }

  private async settle(s: Slot) {
    if (s.busy) return;
    s.busy = true;
    try {
      for (let guard = 0; guard < 20; guard++) {
        const want = s.want, cur = s.cur;
        if ((want?.token ?? null) === (cur?.air.token ?? null)) {
          if (want && cur && want.rev !== cur.air.rev) { cur.g.update(want.data); cur.air = want; }
          break;
        }
        if (cur) {
          const g = cur.g;
          s.cur = null;
          const overlap = want && (this.look[want.layer]?.replace ?? want.template.replace) === 'overlap';
          const out = g.playOut().then(() => { g.destroy(); s.leaving.delete(g); });
          s.leaving.add(g);
          if (!overlap) await out;
          continue;
        }
        if (want) {
          const g = this.make(want);
          s.el.appendChild(g.root);
          s.cur = { air: want, g };
          await g.playIn(0);
        }
      }
    } finally {
      s.busy = false;
      if (!this.busyAny()) this.opts.onIdle?.();
    }
  }
  private busyAny() { for (const s of this.slots.values()) if (s.busy) return true; return false; }

  /** Everything off at once (a panic or a page closed). */
  destroy() { for (const s of this.slots.values()) { s.cur?.g.destroy(); for (const g of s.leaving) g.destroy(); s.el.remove(); } this.slots.clear(); }
}
