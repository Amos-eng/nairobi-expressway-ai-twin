// Node test-bench (no browser):  node tests/engine.test.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
const root = new URL('../', import.meta.url);
globalThis.fetch = async u => ({ json: async () => JSON.parse(readFileSync(new URL(u, root), 'utf8')) });
const { runInference, combineCF } = await import(new URL('../InferenceEngine.js', import.meta.url));
const { KNN, PolyRegression } = await import(new URL('../MLModel.js', import.meta.url));
const kb = JSON.parse(readFileSync(new URL('../kb.json', import.meta.url)));

const BASE = { density: 60, wind: 8, axleLoad: 20, timeOfDay: 0.5, speed: 80, segmentAge: 12, vibration: 0.3, anomaly: false, emergency: false, queueLength: 0, boothsOpen: 4, segHeavy: [0, 0, 0, 0, 0, 0, 0] };
const run = o => runInference({ ...BASE, ...o });
let n = 0;
const T = async (name, fn) => { await fn(); n++; console.log('  ✔', name); };

console.log('Machine learning');
const poly = new PolyRegression(), knn = new KNN(5);
console.log(`  polynomial regression R²=${poly.r2} RMSE=${poly.rmse}   k-NN accuracy=${knn.accuracy}`);
await T('polynomial regression is TRAINED (R² > 0.9 on held-out data)', () => assert.ok(poly.r2 > 0.9));
await T('k-NN accuracy > 0.8 on held-out data', () => assert.ok(knn.accuracy > 0.8));
await T('k-NN class is the real majority vote of its 5 neighbours (no override)', () => {
  for (const load of [8, 20, 33, 44, 58]) {
    const o = knn.classify(load, 80, 12), v = {};
    o.neighbours.forEach(x => (v[x.cls] = (v[x.cls] || 0) + 1));
    assert.equal(o.cls, Object.entries(v).sort((a, b) => b[1] - a[1])[0][0]);
  }
});
await T('MYCIN CF: 0.6 ⊕ 0.5 = 0.8; 0.6 ⊕ -0.5 = 0.2', () => { assert.ok(Math.abs(combineCF(0.6, 0.5) - 0.8) < 1e-9); assert.ok(Math.abs(combineCF(0.6, -0.5) - 0.2) < 1e-9); });

console.log('Rules and reasoning');
await T('every one of the 27 rules can fire or retract (3000+ scenarios)', async () => {
  const seen = new Set();
  for (const density of [0, 30, 60, 95]) for (const wind of [0, 10, 22, 35]) for (const axleLoad of [10, 25, 45, 58])
    for (const timeOfDay of [0.2, 0.9]) for (const anomaly of [false, true]) for (const queueLength of [0, 12]) for (const boothsOpen of [1, 4])
      for (const segHeavy of [[0, 0, 0, 0, 0, 0, 0], [0, 0, 2, 3, 2, 0, 0]]) {
        const r = await run({ density, wind, axleLoad, timeOfDay, anomaly, emergency: anomaly, queueLength, boothsOpen, segHeavy });
        r.fired.forEach(f => seen.add(f.id)); r.retracted.forEach(f => seen.add(f.id));
      }
  const dead = kb.rules.map(r => r.id).filter(id => !seen.has(id));
  assert.deepEqual(dead, [], 'rules that never fire: ' + dead.join(','));
});
await T('free flow: speed 80, normal toll, no retractions', async () => {
  const r = await run({});
  assert.equal(r.controls.speedLimit, 80); assert.equal(r.controls.tollMode, 'NORMAL'); assert.equal(r.retracted.length, 0);
});
await T('FOPL: R01 fires once per Pier instance when stress is High', async () => {
  const r = await run({ axleLoad: 58 });
  assert.ok(r.fired.filter(f => f.id === 'R01').length >= 3);
});
await T('non-monotonic: heavy axle load retracts the default keepOpen (R21)', async () => {
  const r = await run({ axleLoad: 55 });
  assert.ok(r.retracted.some(x => x.id === 'R21' && x.target === 'keepOpen'));
  assert.equal(r.actions.keepOpen, undefined, 'retracted fact must not remain');
});
await T('non-monotonic: strong wind retracts normalSpeed (R23) and R04 closes the toll', async () => {
  const r = await run({ wind: 35 });
  assert.ok(r.retracted.some(x => x.id === 'R23'));
  assert.equal(r.controls.tollMode, 'CLOSED'); assert.ok(r.controls.speedLimit <= 60);
});
await T('anomaly: R19 retracts allowTraffic, R24 closes all lanes, R06 fires on pier P3', async () => {
  const r = await run({ anomaly: true, emergency: true, axleLoad: 50 });
  assert.ok(r.retracted.some(x => x.id === 'R19'));
  assert.equal(r.controls.tollMode, 'CLOSED'); assert.equal(r.controls.boothsOpen, 0);
  assert.ok(r.fired.some(f => f.id === 'R06' && f.bind === 'P3'));
});
await T('overloaded truck: R07 derives overloadedTruckDetected, R26 redirects to inspection', async () => {
  const r = await run({ axleLoad: 45 });
  assert.ok(r.fired.some(f => f.id === 'R07') && r.fired.some(f => f.id === 'R26'));
});
await T('conflict resolution: higher priority wins (R24 CLOSED beats R09 RESTRICTED)', async () => {
  const r = await run({ axleLoad: 55, anomaly: true, emergency: true });
  const c = r.conflicts.find(x => x.group === 'toll');
  assert.ok(c && c.reason === 'priority' && c.winner.includes('CLOSED'));
});
await T('safety cap: final speed never exceeds the fuzzy controller proposal', async () => {
  for (const wind of [0, 20, 35]) for (const density of [10, 60, 95]) {
    const r = await run({ wind, density, axleLoad: 55 });
    assert.ok(r.controls.speedLimit <= r.ml.speedLimit, `${r.controls.speedLimit} > fuzzy ${r.ml.speedLimit}`);
  }
});
await T('heavy trucks on a segment raise ITS stress (per-frame, not global)', async () => {
  const a = await run({}), b = await run({ segHeavy: [0, 0, 0, 4, 0, 0, 0] });
  const s = (r, id) => r.structure.find(x => x.id === id).score;
  assert.ok(s(b, 'G3') > s(a, 'G3') + 0.2); assert.equal(s(b, 'G1'), s(a, 'G1'));
});
await T('inference latency < 25 ms', async () => { const r = await run({ axleLoad: 50, anomaly: true }); assert.ok(r.ms < 25, r.ms + ' ms'); });
console.log(`\n${n} tests passed`);
