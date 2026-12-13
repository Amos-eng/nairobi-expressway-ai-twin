// ============================================================
// frames.js — ES6 class FRAMES for structural health monitoring.
//   Frame -> StructuralElement -> Pier | BearingPad | BoxGirder      Frame -> TollGantry
// * slots with defaults inherited down the IS-A chain
// * if-needed demon : `stress` is computed when read (from stressScore)
// * if-added demon  : writing stressScore updates vibration
// The inference engine runs every frame-rule once PER INSTANCE (this is the "for all x" of FOPL).
// ============================================================
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const stressClassOf = s => (s < 0.35 ? 'Low' : s < 0.65 ? 'Medium' : 'High');

export class Frame {
  static defaults = {};
  static derived = {};   // slot -> (frame) => value        (if-needed demons)
  static demons = {};    // slot -> (frame, value) => void  (if-added demons)

  static chain() {
    const out = [];
    for (let c = this; c && c !== Function.prototype; c = Object.getPrototypeOf(c)) out.unshift(c);
    return out;
  }
  constructor(id, slots = {}) {
    this.id = id;
    this.cls = this.constructor.name;
    this.slots = {};
    for (const c of this.constructor.chain()) if (Object.hasOwn(c, 'defaults')) Object.assign(this.slots, c.defaults);
    Object.assign(this.slots, slots);
  }
  isa() { return this.constructor.chain().map(c => c.name); }
  get(slot) {
    for (const c of [...this.constructor.chain()].reverse())
      if (Object.hasOwn(c, 'derived') && c.derived[slot]) return c.derived[slot](this);
    return this.slots[slot];
  }
  set(slot, value) {
    this.slots[slot] = value;
    for (const c of [...this.constructor.chain()].reverse())
      if (Object.hasOwn(c, 'demons') && c.demons[slot]) { c.demons[slot](this, value); break; }
    return this;
  }
  /** Facts this frame contributes to working memory (used by the rules). */
  facts() { return { frame: this.cls, frameId: this.id }; }
}

export class StructuralElement extends Frame {
  static defaults = { ageYears: 10, vibration: 0.2, stressScore: 0 };
  static derived = { stress: f => stressClassOf(f.slots.stressScore) };
  static demons = { stressScore: (f, v) => { f.slots.vibration = +(0.15 + 0.45 * v).toFixed(2); } };
  facts() {
    const stress = this.get('stress');
    return { ...super.facts(), stress, axleStress: stress, ageYears: this.slots.ageYears, vibration: this.slots.vibration };
  }
}
export class Pier extends StructuralElement { static defaults = { ageYears: 12 }; }
export class BearingPad extends StructuralElement { static defaults = { ageYears: 18 }; }   // old pads -> maintenance rule R05
export class BoxGirder extends StructuralElement { static defaults = { ageYears: 12 }; }

export class TollGantry extends Frame {
  static defaults = { lanesOpen: 4, congestion: 0, queueLen: 0 };
  facts() { return { ...super.facts(), lanesOpen: this.slots.lanesOpen, congestion: this.slots.congestion }; }
}

/** The whole viaduct: 7 box-girder segments, a pier + bearing pad per segment, one toll gantry. */
export class Structure {
  constructor(n = 7) {
    this.n = n;
    this.map = new Map();
    for (let i = 0; i < n; i++) {
      this.map.set(`G${i}`, new BoxGirder(`G${i}`));
      this.map.set(`P${i}`, new Pier(`P${i}`));
      this.map.set(`B${i}`, new BearingPad(`B${i}`));
    }
    this.map.set('TG1', new TollGantry('TG1'));
  }
  get(id) { return this.map.get(id); }
  byClass(cls) { return [...this.map.values()].filter(f => f.cls === cls || f.isa().includes(cls)); }

  /** Fuse ML output + sensors into the frame slots. */
  update(input, ml) {
    const base = ml.stressScore;
    for (let i = 0; i < this.n; i++) {
      const profile = 0.7 + 0.3 * Math.sin((Math.PI * (i + 0.5)) / this.n);    // mid-spans carry more
      const heavy = (input.segHeavy && input.segHeavy[i]) || 0;               // heavy trucks currently on this segment
      const g = this.get(`G${i}`);
      g.set('stressScore', clamp(base * profile + 0.07 * heavy, 0, 1));
      this.get(`P${i}`).set('stressScore', clamp(g.slots.stressScore * 0.92, 0, 1));
      this.get(`B${i}`).set('stressScore', clamp(g.slots.stressScore * 0.9, 0, 1));
    }
    if (input.anomaly) {                                   // injected anomaly: pier P3 vibrates hard
      const p = this.get('P3');
      p.set('stressScore', clamp(p.slots.stressScore + 0.3, 0, 1));
      p.slots.vibration = 0.9;
    }
    const tg = this.get('TG1');
    tg.slots.lanesOpen = input.boothsOpen ?? 4;
    tg.slots.congestion = ml.congestion;
    tg.slots.queueLen = input.queueLength || 0;
  }
  snapshot() {
    return [...this.map.values()].map(f => ({
      id: f.id, cls: f.cls,
      stress: f.get('stress'), score: f.slots.stressScore ?? 0, vibration: f.slots.vibration ?? 0
    }));
  }
}
