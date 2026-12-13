// ============================================================
// components.js — A-Frame layer. NO AI logic lives here:
// every component just renders the 'twin-result' event sent by the Web Worker
// (InferenceEngine.js) and reports sensor data (vehicles) back through `twin`.
// ============================================================
const AF = window.AFRAME;
if (!AF) throw new Error('A-Frame must load before components.js');

// ---- geometry constants (metres) ----
const SEG = 7, SEG_LEN = 9, Z0 = 8;                    // 7 box-girder segments, first centred at z=8
const DECK_TOP = 4.3;
const LANE_X = [-2.8, -0.9, 0.9, 2.8];                 // 4 toll lanes
const PLAZA_Z = 20, STOP_Z = 22.2, SPAWN_Z = 34.5, END_Z = -56;
const OPEN_ORDER = [1, 2, 0, 3];                       // which lanes open first

// ---- shared state between the scene and main.js ----
export const twin = {
  input: { density: 60, wind: 8, axleLoad: 20, timeOfDay: 0.5, anomaly: false, emergency: false },
  controls: { speedLimit: 80, tollMode: 'NORMAL', boothsOpen: 3, alerts: [], emergency: false },
  result: null,
  sim: null
};

const mk = (tag, attrs = {}, parent = null) => {
  const e = document.createElement(tag);
  for (const k in attrs) e.setAttribute(k, attrs[k]);
  if (parent) parent.appendChild(e);
  return e;
};
const f2 = x => (Math.round(x * 100) / 100).toFixed(2);
const onResult = (comp, fn) => {
  comp._h = e => fn(e.detail);
  comp.el.sceneEl.addEventListener('twin-result', comp._h);
};
const offResult = comp => comp.el.sceneEl.removeEventListener('twin-result', comp._h);

// ============================================================
// 1. Stress heat-map shader (green -> yellow -> red, pulses when critical)
// ============================================================
AF.registerShader('stress-heat', {
  schema: {
    stress: { type: 'number', is: 'uniform', default: 0.1 },
    len: { type: 'number', is: 'uniform', default: 8.8 },
    time: { type: 'time', is: 'uniform' }
  },
  vertexShader: `
    varying vec3 vPos;
    void main() { vPos = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: `
    uniform float stress; uniform float len; uniform float time;
    varying vec3 vPos;
    vec3 ramp(float s) {
      vec3 g = vec3(0.10, 0.68, 0.30), y = vec3(0.95, 0.85, 0.20), r = vec3(0.90, 0.12, 0.10);
      return s < 0.5 ? mix(g, y, s * 2.0) : mix(y, r, (s - 0.5) * 2.0);
    }
    void main() {
      float u = clamp(vPos.z / (len * 0.5), -1.0, 1.0);
      float local = clamp(stress * (0.8 + 0.3 * (1.0 - u * u)), 0.0, 1.0);
      float pulse = 0.5 + 0.5 * sin(time * 0.006 + u * 5.0);
      float alarm = smoothstep(0.8, 1.0, local);
      vec3 col = mix(ramp(local), vec3(1.0), alarm * pulse * 0.35);
      gl_FragColor = vec4(col * (0.94 + 0.05 * sin(vPos.z * 4.0)), 1.0);
    }`
});

// ============================================================
// 2. Scene builders
// ============================================================
AF.registerComponent('city-backdrop', {
  init() {
    let s = 9;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < 40; i++) {
      const w = 4 + rnd() * 5, h = 8 + rnd() * 28;
      mk('a-box', { position: `${-90 + rnd() * 180} ${h / 2} ${-95 - rnd() * 25}`, width: w, depth: w, height: h, color: '#7a95b3', opacity: 0.88 }, this.el);
    }
  }
});

AF.registerComponent('bridge-builder', {
  init() {
    const el = this.el;
    // ---- viaduct: 7 box-girder segments, each with a pier pair + bearing pads ----
    for (let i = 0; i < SEG; i++) {
      const z = Z0 - i * SEG_LEN;
      mk('a-box', {
        id: `G${i}`, position: `0 4 ${z}`, width: 8, height: 0.6, depth: SEG_LEN - 0.2,
        material: 'shader: stress-heat; stress: 0.1; len: 8.8', 'stress-seg': `ref: G${i}`
      }, el);
      mk('a-box', { position: `0 4.32 ${z}`, width: 0.15, height: 0.02, depth: SEG_LEN - 0.4, color: '#f5f5f5' }, el);
      for (const x of [-3.9, 3.9]) mk('a-box', { position: `${x} 4.6 ${z}`, width: 0.15, height: 0.8, depth: SEG_LEN - 0.2, color: '#cbd5e1' }, el);
      for (const [x, tag] of [[-2.6, 'a'], [2.6, 'b']]) {
        mk('a-box', { id: `P${i}${tag}`, position: `${x} 1.7 ${z}`, width: 0.9, height: 3.4, depth: 0.9, color: '#94a3b8', 'element-status': `ref: P${i}; okColor: #94a3b8` }, el);
        mk('a-box', { position: `${x} 3.5 ${z}`, width: 1.4, height: 0.2, depth: 1.4, color: '#64748b' }, el);
        mk('a-box', { id: `B${i}${tag}`, position: `${x} 3.65 ${z}`, width: 0.7, height: 0.1, depth: 0.7, color: '#16a34a', 'element-status': `ref: B${i}; okColor: #16a34a` }, el);
      }
    }
    // ---- approach slab leading to the toll plaza ----
    mk('a-box', { position: '0 4 24.25', width: 8, height: 0.6, depth: 23.5, color: '#334155' }, el);
    mk('a-box', { position: '0 4.32 24.25', width: 0.15, height: 0.02, depth: 23, color: '#f5f5f5' }, el);
    for (const x of [-3.9, 3.9]) mk('a-box', { position: `${x} 4.6 24.25`, width: 0.15, height: 0.8, depth: 23.5, color: '#cbd5e1' }, el);
    for (const z of [18, 28]) for (const x of [-2.6, 2.6]) mk('a-box', { position: `${x} 1.7 ${z}`, width: 0.9, height: 3.4, depth: 0.9, color: '#94a3b8' }, el);

    // ---- toll plaza (lives in #tollPlaza, raised 4 m to deck level) ----
    const plaza = document.getElementById('tollPlaza');
    mk('a-box', { position: `0 -0.1 ${PLAZA_Z}`, width: 12, height: 0.4, depth: 6, color: '#475569' }, plaza);
    for (let i = 0; i < 4; i++) mk('a-entity', { position: `${LANE_X[i]} 0 ${PLAZA_Z}`, booth: `idx: ${i}` }, plaza);
    mk('a-box', { position: `0 3.6 ${PLAZA_Z}`, width: 11, height: 0.3, depth: 3, color: '#e2e8f0' }, plaza);
    for (const x of [-5, 5]) mk('a-box', { position: `${x} 1.8 ${PLAZA_Z}`, width: 0.3, height: 3.6, depth: 0.3, color: '#94a3b8' }, plaza);
    mk('a-text', { value: 'NAIROBI EXPRESSWAY - TOLL PLAZA', align: 'center', color: '#0f172a', width: 10, position: `0 3.6 ${PLAZA_Z + 1.55}` }, plaza);

    // ---- variable-message-sign gantry over the viaduct entrance ----
    for (const x of [-4.6, 4.6]) mk('a-box', { position: `${x} 7.2 14`, width: 0.3, height: 6, depth: 0.3, color: '#94a3b8' }, el);
    mk('a-entity', { position: '0 9.6 14', 'vms-sign': '' }, el);
  }
});

// ============================================================
// 3. Components driven by the engine result
// ============================================================
AF.registerComponent('stress-seg', {                      // heat-map colour of one BoxGirder frame
  schema: { ref: { type: 'string' } },
  init() {
    this.target = 0.1; this.cur = 0.1;
    onResult(this, r => { const s = r.structure.find(x => x.id === this.data.ref); if (s) this.target = s.score; });
  },
  tick(t, dt) {
    this.cur += (this.target - this.cur) * Math.min(1, dt / 350);
    const m = this.el.getObject3D('mesh');
    if (m && m.material && m.material.uniforms && m.material.uniforms.stress) m.material.uniforms.stress.value = this.cur;
  },
  remove() { offResult(this); }
});

const STATUS = {
  Low: { emissive: '#000000', color: null },
  Medium: { emissive: '#7a4a00', color: '#f59e0b' },
  High: { emissive: '#8a0000', color: '#ef4444' }
};
AF.registerComponent('element-status', {                  // Pier / BearingPad colour from its frame's stress class
  schema: { ref: { type: 'string' }, okColor: { default: '#94a3b8' } },
  init() {
    this.last = null;
    onResult(this, r => {
      const s = r.structure.find(x => x.id === this.data.ref);
      if (!s || s.stress === this.last) return;
      this.last = s.stress;
      const st = STATUS[s.stress];
      this.el.setAttribute('material', { color: st.color || this.data.okColor, emissive: st.emissive, emissiveIntensity: 0.6 });
    });
  },
  remove() { offResult(this); }
});

AF.registerComponent('booth', {                            // one toll lane: hut, barrier arm, lane sign
  schema: { idx: { type: 'int' } },
  init() {
    const el = this.el;
    mk('a-box', { position: '0.95 1.2 0', width: 0.7, height: 2.4, depth: 1.0, color: '#0f766e' }, el);
    mk('a-box', { position: '0.95 1.6 0.52', width: 0.5, height: 0.6, depth: 0.05, color: '#bae6fd' }, el);
    this.arm = mk('a-box', { position: `0 1.0 ${STOP_Z - PLAZA_Z - 0.3}`, width: 1.7, height: 0.1, depth: 0.1, color: '#ef4444' }, el);
    this.plate = mk('a-plane', { position: '0 3.0 1.6', width: 1.5, height: 0.6, color: '#16a34a' }, el);
    this.label = mk('a-text', { value: 'OPEN', align: 'center', color: '#fff', width: 5, position: '0 3.0 1.62' }, el);
    this.state = null;
    onResult(this, r => {
      const open = OPEN_ORDER.slice(0, r.controls.boothsOpen).includes(this.data.idx);
      if (open === this.state) return;
      this.state = open;
      this.arm.setAttribute('position', `0 ${open ? 2.6 : 1.0} ${STOP_Z - PLAZA_Z - 0.3}`);   // lifted = open
      this.arm.setAttribute('color', open ? '#22c55e' : '#ef4444');
      this.plate.setAttribute('color', open ? '#16a34a' : '#dc2626');
      this.label.setAttribute('value', open ? 'OPEN' : 'X');
    });
  },
  remove() { offResult(this); }
});

AF.registerComponent('speed-sign', {                       // shows the speed limit DECIDED by the engine
  init() {
    const el = this.el;
    mk('a-cylinder', { position: '0 -2 0', radius: 0.08, height: 4, color: '#94a3b8' }, el);
    mk('a-circle', { position: '0 0 0.05', radius: 0.9, color: '#ffffff' }, el);
    mk('a-ring', { position: '0 0 0.06', 'radius-inner': 0.82, 'radius-outer': 0.92, color: '#dc2626' }, el);
    this.txt = mk('a-text', { value: '80', align: 'center', color: '#0f172a', position: '0 0 0.07', width: 3.4 }, el);
    onResult(this, r => this.txt.setAttribute('value', String(r.controls.speedLimit)));
  },
  remove() { offResult(this); }
});

AF.registerComponent('vms-sign', {
  init() {
    mk('a-plane', { width: 8.4, height: 1.8, color: '#050505', side: 'double' }, this.el);
    this.txt = mk('a-text', { value: 'NORMAL OPERATION', align: 'center', color: '#ffb300', width: 8, position: '0 0 0.03' }, this.el);
    onResult(this, r => {
      const c = r.controls;
      this.txt.setAttribute('value', `SPEED ${c.speedLimit} km/h\n${c.alerts.length ? c.alerts[0].text : 'NORMAL OPERATION'}`);
      this.txt.setAttribute('color', c.emergency ? '#ff3b30' : '#ffb300');
    });
  },
  remove() { offResult(this); }
});

// ============================================================
// 4. Traffic simulation (vehicles = sensors, toll booths + speed sign = actuators)
// ============================================================
const SIM_SCALE = 0.4;        // visual slow-motion so the demo is easy to follow
AF.registerComponent('traffic-sim', {
  init() {
    this.v = []; this.pending = []; this.acc = 0; this.rel = 0; this.clock = 0; this.busy = [0, 0, 0, 0];
    twin.sim = this;
    const scene = this.el.sceneEl;
    scene.addEventListener('spawn-convoy', () => { for (let i = 0; i < 5; i++) this.pending.push({ weight: Math.round(42 + Math.random() * 18) }); });
    scene.addEventListener('clear-traffic', () => this.clear());
    for (let i = 0; i < 6; i++) this.spawn('car', 1.6, SPAWN_Z - i * 6 - Math.random() * 3);
  },
  clear() { this.v.forEach(v => v.el.remove()); this.v = []; this.pending = []; },
  openLanes() { return OPEN_ORDER.slice(0, twin.controls.boothsOpen); },
  spawn(type, weight, z = SPAWN_Z) {
    const open = this.openLanes();
    const lane = (open.length ? open : [0, 1, 2, 3])[Math.floor(Math.random() * (open.length || 4))];
    const len = type === 'truck' ? 7 : 2.2;
    if (this.v.some(o => o.lane === lane && o.z > z - len - 3 && o.z < z + len + 3)) return false;
    const heavy = type === 'truck' && weight > 40;
    const el = mk('a-entity', {}, this.el);
    if (type === 'truck') {
      mk('a-box', { position: '0 1.3 0.8', width: 1.8, height: 2.0, depth: heavy ? 5.2 : 4.4, color: heavy ? '#dc2626' : '#3b82f6' }, el);   // trailer
      mk('a-box', { position: '0 1.0 -2.8', width: 1.6, height: 1.4, depth: 1.5, color: heavy ? '#b91c1c' : '#1d4ed8' }, el);                 // cab at the FRONT (moving -z)
    } else {
      mk('a-box', { position: '0 0.5 0', width: 1.2, height: 1.0, depth: 2.2, color: Math.random() > 0.5 ? '#38bdf8' : '#e2e8f0' }, el);
    }
    const o = { el, type, lane, weight, len, z, x: LANE_X[lane], speed: 4, pace: 0.9 + Math.random() * 0.15, passed: false };
    el.object3D.position.set(o.x, DECK_TOP, z);
    this.v.push(o);
    return true;
  },
  tick(t, dtms) {
    const dt = Math.min(dtms, 100) / 1000;
    this.clock += dt;
    const inp = twin.input, ctl = twin.controls;
    const cong = twin.result ? twin.result.ml.congestion : 50;
    const vmax = (ctl.speedLimit / 3.6) * SIM_SCALE * (1 - 0.35 * cong / 100);
    // background traffic: rate follows the density slider
    this.acc += (inp.density / 100) * 0.7 * dt;
    while (this.acc >= 1 && this.v.length < 45) { this.acc -= 1; Math.random() < 0.12 ? this.spawn('truck', Math.round(18 + Math.random() * 20)) : this.spawn('car', 1.6); }
    if (this.acc > 3) this.acc = 0;
    // convoy release
    this.rel -= dt;
    if (this.pending.length && this.rel <= 0 && this.spawn('truck', this.pending[0].weight)) { this.pending.shift(); this.rel = 0.9; }
    // motion, lane by lane (ascending z: first element is the leader)
    const open = this.openLanes();
    for (let lane = 0; lane < 4; lane++) {
      const row = this.v.filter(o => o.lane === lane).sort((a, b) => a.z - b.z);
      let leader = null;
      for (const o of row) { this.step(o, leader, dt, vmax, open); leader = o; }
    }
    for (const o of this.v) {
      o.x += (LANE_X[o.lane] - o.x) * Math.min(1, dt * 2.5);
      o.el.object3D.position.set(o.x, DECK_TOP, o.z);
    }
    this.v = this.v.filter(o => { if (o.z < END_Z) { o.el.remove(); return false; } return true; });
  },
  step(o, leader, dt, vmax, open) {
    const front = o.z - o.len / 2;
    if (!o.passed && !open.includes(o.lane) && open.length && front > STOP_Z + 6) o.lane = open.reduce((a, b) => (Math.abs(b - o.lane) < Math.abs(a - o.lane) ? b : a));
    let target = vmax * o.pace * (o.type === 'truck' ? 0.9 : 1);
    if (!o.passed) {
      if (front < STOP_Z + 14) target = Math.min(target, 1.2 + (front - STOP_Z) * 0.4);          // slow for the gate
      if (front <= STOP_Z + 0.3) {
        if (open.includes(o.lane) && this.clock >= this.busy[o.lane]) { o.passed = true; this.busy[o.lane] = this.clock + (o.type === 'truck' ? 1.6 : 1.0); }
        else target = 0;
      }
    }
    if (leader) {
      const gap = o.z - o.len / 2 - (leader.z + leader.len / 2);
      if (gap < 1.5) target = 0; else if (gap < 1.5 + o.speed * 1.2) target = Math.min(target, leader.speed + (gap - 1.5) * 0.6);
    }
    o.speed += Math.max(-8 * dt, Math.min(3 * dt, target - o.speed));
    o.speed = Math.max(0, o.speed);
    o.z -= o.speed * dt;
    if (!o.passed) o.z = Math.max(o.z, STOP_Z + o.len / 2);
    if (leader) o.z = Math.max(o.z, leader.z + leader.len / 2 + o.len / 2 + 1.2);
  },
  /** sensor readings for the engine */
  snapshot() {
    const segHeavy = new Array(SEG).fill(0);
    let queue = 0, heavy = 0;
    const top = Z0 + SEG_LEN / 2;
    for (const o of this.v) {
      if (o.type === 'truck' && o.weight > 40) {
        const i = Math.floor((top - o.z) / SEG_LEN);
        if (i >= 0 && i < SEG) { segHeavy[i]++; heavy++; }
      }
      if (!o.passed && o.speed < 0.5 && o.z < SPAWN_Z) queue++;
    }
    return { segHeavy, queueLength: queue, heavyOnDeck: heavy, vehicleCount: this.v.length, waiting: this.pending.length };
  }
});

// ============================================================
// 5. Explainable-AI HUD (3D panel facing the camera)
// ============================================================
const FEAT = ['bias', 'density', 'timeOfDay', 'density^2', 'density*time', 'time^2'];
AF.registerComponent('xai-hud', {
  init() {
    const W = 23, H = 13, el = this.el;
    mk('a-plane', { width: W, height: H, color: '#0f172a', opacity: 0.93, transparent: true, side: 'double' }, el);
    mk('a-plane', { width: W, height: 0.08, color: '#38bdf8', position: `0 ${H / 2 - 0.9} 0.01` }, el);
    mk('a-text', { value: 'EXPLAINABLE AI TRACE  (data: SYNTHETIC)', align: 'center', width: 18, color: '#38bdf8', position: `0 ${H / 2 - 0.45} 0.02` }, el);
    const col = (x, y, title, color) => {
      mk('a-text', { value: title, align: 'left', anchor: 'left', width: 10.5, color, position: `${x} ${y} 0.02` }, el);
      return mk('a-text', { value: '', align: 'left', anchor: 'left', baseline: 'top', width: 10.5, 'wrap-count': 42, color: '#e2e8f0', position: `${x} ${y - 0.35} 0.02` }, el);
    };
    this.xL = -W / 2 + 0.5; const xR = 0.7;
    this.tML = col(this.xL, H / 2 - 1.4, 'ML PREDICTIONS (how)', '#fbbf24');
    this.tRules = col(xR, H / 2 - 1.4, 'FIRED RULES (why)', '#4ade80');
    this.tRev = col(xR, -0.9, 'RETRACTIONS + CONFLICTS', '#f87171');
    this.tAct = col(this.xL, -3.0, 'FINAL ACTIONS', '#a78bfa');
    this.bars = FEAT.map((n, i) => {
      const y = -0.6 - i * 0.36;
      mk('a-text', { value: n, align: 'left', anchor: 'left', width: 4.6, color: '#94a3b8', position: `${this.xL} ${y} 0.02` }, el);
      return mk('a-plane', { width: 0.02, height: 0.22, color: '#22d3ee', position: `${this.xL + 3.6} ${y} 0.02` }, el);
    });
    onResult(this, r => this.render(r));
  },
  render(r) {
    const m = r.ml, q = m.quality;
    this.tML.setAttribute('text', 'value',
      `congestion ${m.congestion} (poly R2 ${q.polyR2})\nstress ${m.stressClass} conf ${m.stressConfidence} (kNN acc ${q.knnAccuracy})\n` +
      `fuzzy speed ${m.speedLimit}  toll lanes ${m.tollLanes}\nfeature share (poly):`);
    m.featureImportance.forEach((f, i) => {
      const w = Math.max(0.02, f.weight * 5);
      this.bars[i].setAttribute('width', w);
      this.bars[i].setAttribute('position', `${this.xL + 3.6 + w / 2} ${-0.6 - i * 0.36} 0.02`);
    });
    const fired = r.fired.filter(f => f.type !== 'Default').slice(0, 7).map(f => `${f.id}${f.bind ? '(' + f.bind + ')' : ''} p${f.priority} cf ${f2(f.cf)} > ${f.then}`);
    const why = r.why.slice(0, 3).map(w => `${w.sensor.slice(0, 20)} <- ${w.rules.slice(0, 3).join(',')}`);
    this.tRules.setAttribute('text', 'value', (fired.join('\n') || '(only defaults)') + '\nWHY sensors queried:\n' + (why.join('\n') || '-'));
    const ret = r.retracted.map(x => `${x.id} retract ${x.target} (${x.was})`);
    const con = r.conflicts.map(c => `${c.group}: ${c.winner} > ${c.loser} [${c.reason}]`);
    this.tRev.setAttribute('text', 'value', (ret.concat(con).join('\n')) || '(none)');
    const c = r.controls;
    this.tAct.setAttribute('text', 'value',
      `speed ${c.speedLimit} km/h | toll ${c.tollMode} (${c.boothsOpen} open)\n` + (c.alerts.slice(0, 3).map(a => `${a.text} cf ${a.cf}`).join('\n') || 'no alerts'));
  },
  remove() { offResult(this); }
});
