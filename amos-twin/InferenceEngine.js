// ============================================================
// InferenceEngine.js — COM 316 Assignment 2, Case Study A4
//   ML + frames  ->  facts (with Certainty Factors)
//   forward chaining over kb.json (FOPL rules run once per frame instance)
//   non-monotonic retraction of default beliefs (belief revision)
//   explicit conflict resolution per action group
// Runs as a Web Worker (see bottom of file).
// ============================================================
import { MLPipeline } from './MLModel.js';
import { Structure } from './frames.js';

let KB = null;
const ml = new MLPipeline();
const structure = new Structure(7);

export async function loadKB(url) {
  const res = await fetch(url);
  KB = await res.json();
  return KB;
}

// ---------- MYCIN certainty-factor combination ----------
export function combineCF(a, b) {
  if (a >= 0 && b >= 0) return a + b * (1 - a);
  if (a <= 0 && b <= 0) return a + b * (1 + a);
  const d = 1 - Math.min(Math.abs(a), Math.abs(b));
  return d < 1e-6 ? 0 : (a + b) / d;
}

// ---------- 1. base facts from sensors + ML ----------
// each fact = { v: value, cf: certainty, src: sensor name }
function buildBase(input, m) {
  const f = new Map();
  const add = (k, v, cf = 1) => f.set(k, { v, cf });
  const conf = m.stressConfidence;                    // k-NN vote share
  const rel = Math.max(0.5, ml.poly.r2);              // regression reliability
  add('stress', m.stressClass, conf);
  add('axleStress', m.stressClass, conf);
  add('stressHigh', m.stressClass === 'High', conf);
  add('congestion', m.congestion, rel);
  add('congestionLevel', m.congestionLevel, rel);
  add('windSpeed', input.wind);
  add('windLevel', m.windLevel);
  add('windStrong', input.wind > 25);
  add('timeOfDay', input.timeOfDay > 0.6 ? 'Peak' : 'OffPeak');
  add('trafficDensity', input.density);
  add('truckAxleLoad', input.axleLoad);
  add('queueLength', input.queueLength || 0);
  add('lanesOpen', input.boothsOpen ?? 4);
  add('tollLaneOpen', (input.boothsOpen ?? 4) > 0);
  add('vibration', input.vibration ?? 0.2);
  add('ageYears', input.segmentAge ?? 10);
  add('anomaly', !!input.anomaly);
  add('emergencyAlert', !!input.emergency);
  // ASSUMPTIONS (defaults): true until a retraction rule says otherwise
  add('laneOpen', true);
  add('laneClear', true, 0.8);
  add('bridgeSafe', true, 0.8);
  add('weatherNormal', true, 0.8);
  return f;
}

// ---------- 2. condition evaluation ----------
const COND = /^(\w+)(>=|<=|!=|=|>|<)(.+)$/;

function lookup(key, ctx) {
  const ff = ctx.frameFacts;
  if (ff && key in ff) return { v: ff[key], cf: key === 'stress' || key === 'axleStress' ? ctx.stressCF : 1, frame: true };
  if (ctx.base.has(key)) { const b = ctx.base.get(key); return { v: b.v, cf: b.cf, base: key }; }
  let d = ctx.bindId ? ctx.derived.get(`${key}@${ctx.bindId}`) : null;
  if (!d) d = ctx.derived.get(key);
  if (!d) for (const [k, x] of ctx.derived) if (k.startsWith(key + '@')) { d = x; break; }   // exists some x
  if (d && d.cf > 0) return { v: true, cf: d.cf, derived: true };
  return undefined;
}

function evalCondition(cond, ctx) {
  const m = cond.match(COND);
  if (!m) return { ok: false, cf: 0 };
  const [, key, op, raw] = m;
  if (key === 'frame') return { ok: !!ctx.frameFacts && ctx.frameFacts.frame === raw, cf: 1 };   // handled by binding
  const fact = lookup(key, ctx);
  if (fact === undefined) return { ok: raw === 'false' && op === '=', cf: 1 };
  let ok;
  if (raw === 'true' || raw === 'false') ok = op === '=' ? String(fact.v) === raw : String(fact.v) !== raw;
  else if (op === '=') ok = String(fact.v) === raw;
  else if (op === '!=') ok = String(fact.v) !== raw;
  else {
    const a = Number(fact.v), n = parseFloat(raw);
    ok = op === '>' ? a > n : op === '<' ? a < n : op === '>=' ? a >= n : a <= n;
  }
  return { ok, cf: ok ? fact.cf : 0, base: fact.base, key };
}

function frameClassOf(rule) {
  const c = rule.if.find(x => x.startsWith('frame='));
  return c ? c.slice(6) : null;
}

// ---------- 3. forward chaining (one full run, given a set of blocked/retracted facts) ----------
function chain(base, kb, blocked) {
  const derived = new Map();
  const fired = [];
  const done = new Set();
  const rules = kb.rules.filter(r => !r.then.startsWith('RETRACT')).sort((a, b) => b.priority - a.priority);
  let changed = true, passes = 0;
  while (changed && passes < 12) {
    changed = false; passes++;
    for (const rule of rules) {
      const cls = frameClassOf(rule);
      const bindings = cls ? structure.byClass(cls) : [null];            // FOPL: for all x in class
      for (const b of bindings) {
        const key = rule.id + '|' + (b ? b.id : '');
        if (done.has(key)) continue;
        const ctx = {
          base, derived, bindId: b ? b.id : null,
          frameFacts: b ? b.facts() : null, stressCF: base.get('stress').cf
        };
        const results = rule.if.map(c => evalCondition(c, ctx));
        if (!results.every(r => r.ok)) continue;
        done.add(key);
        if (blocked.has(rule.then)) continue;                            // retracted belief cannot be re-derived
        const premCF = Math.min(...results.map(r => r.cf));
        const cf = +(rule.cf * premCF).toFixed(3);
        const name = b ? `${rule.then}@${b.id}` : rule.then;
        const old = derived.get(name);
        derived.set(name, { cf: old ? combineCF(old.cf, cf) : cf });
        fired.push({
          id: rule.id, then: rule.then, bind: b ? b.id : null, cf, priority: rule.priority,
          type: rule.type, if: rule.if, spec: rule.if.length, premCF: +premCF.toFixed(2),
          used: results.map(r => r.base).filter(Boolean)
        });
        changed = true;
      }
    }
  }
  return { derived, fired, passes };
}

// ---------- 4. belief revision loop (non-monotonic) ----------
function reason(base, kb) {
  const blocked = new Map();                                             // target -> {rule, was}
  let res = chain(base, kb, blocked);
  const retractRules = kb.rules.filter(r => r.then.startsWith('RETRACT'));
  for (let i = 0; i < 4; i++) {
    const added = [];
    for (const rule of retractRules) {
      const target = rule.then.replace('RETRACT ', '');
      if (blocked.has(target)) continue;
      const ctx = { base, derived: res.derived, bindId: null, frameFacts: null, stressCF: base.get('stress').cf };
      if (!rule.if.every(c => evalCondition(c, ctx).ok)) continue;
      const d = res.derived.get(target);
      if (d) added.push({ target, rule, was: d.cf });
    }
    if (!added.length) break;
    added.forEach(a => blocked.set(a.target, a));
    res = chain(base, kb, blocked);                                      // re-derive WITHOUT the retracted facts
  }
  const retracted = [...blocked.values()].map(b => ({ id: b.rule.id, target: b.target, cf: b.rule.cf, was: +b.was.toFixed(2), priority: b.rule.priority }));
  return { ...res, retracted };
}

// ---------- 5. conflict resolution (per action group) ----------
function resolve(candidates, kb) {
  const winners = {}, conflicts = [];
  const rank = (c) => {
    const g = kb.groups[c.group];
    if (g.safety === 'min') return c.value;
    return g.safetyOrder.indexOf(c.value);
  };
  for (const group of Object.keys(kb.groups)) {
    const list = candidates.filter(c => c.group === group);
    // priority DESC, CF DESC, specificity DESC, then SAFETY-FIRST
    list.sort((a, b) => b.priority - a.priority || b.cf - a.cf || b.spec - a.spec || rank(a) - rank(b));
    if (!list.length) continue;
    winners[group] = list[0];
    const w = list[0], r = list.find(c => c.value !== w.value);
    if (r) {
      const reason = w.priority !== r.priority ? 'priority' : w.cf !== r.cf ? 'certainty' : w.spec !== r.spec ? 'specificity' : 'safety-first';
      conflicts.push({ group, winner: `${w.source}=${w.value}`, loser: `${r.source}=${r.value}`, reason, rivals: list.filter(c => c.value !== w.value).length });
    }
  }
  // SAFETY CAP: after the normal resolution, a rule may never allow a higher speed than the fuzzy controller's proposal.
  const fz = candidates.find(c => c.source === 'FUZZY');
  if (fz && winners.speed && winners.speed.value > fz.value) {
    for (let i = conflicts.length - 1; i >= 0; i--) if (conflicts[i].group === 'speed') conflicts.splice(i, 1);
    conflicts.push({ group: 'speed', winner: `FUZZY=${fz.value}`, loser: `${winners.speed.source}=${winners.speed.value}`, reason: 'safety-cap', rivals: 1 });
    winners.speed = fz;
  }
  return { winners, conflicts };
}

// ---------- 6. main entry ----------
export async function runInference(input) {
  if (!KB) await loadKB('kb.json');
  const t0 = performance.now();
  const mlOut = ml.run(input);
  structure.update(input, mlOut);
  const base = buildBase(input, mlOut);
  const { derived, fired, passes, retracted } = reason(base, KB);

  // action candidates = fired rules that map to a control action + the fuzzy controller's proposal
  const cands = [{ source: 'FUZZY', then: 'fuzzySpeed', group: 'speed', value: mlOut.speedLimit, priority: 3, cf: 0.7, spec: 0 }];
  const advisoryCF = {};
  for (const f of fired) {
    const a = KB.actions[f.then];
    if (a) cands.push({ source: f.id + (f.bind ? `(${f.bind})` : ''), then: f.then, group: a.group, value: a.value, priority: f.priority, cf: f.cf, spec: f.spec });
    if (KB.advisories[f.then]) advisoryCF[f.then] = advisoryCF[f.then] === undefined ? f.cf : combineCF(advisoryCF[f.then], f.cf);
  }
  const { winners, conflicts } = resolve(cands, KB);

  // translate the decision into controls for the 3D scene
  const fuzzyBooths = Math.max(1, Math.min(4, Math.round(mlOut.tollLanes / 2)));
  const tollMode = winners.toll ? winners.toll.value : 'NORMAL';
  const boothsOpen = tollMode === 'CLOSED' ? 0 : tollMode === 'EXTRA' ? 4 : tollMode === 'RESTRICTED' ? Math.max(1, fuzzyBooths - 1) : fuzzyBooths;
  const alerts = Object.entries(advisoryCF).filter(([, cf]) => cf >= 0.3).map(([k, cf]) => ({ name: k, text: KB.advisories[k], cf: +cf.toFixed(2) })).sort((a, b) => b.cf - a.cf);
  const controls = {
    speedLimit: winners.speed ? winners.speed.value : 80,
    tollMode, boothsOpen,
    alerts,
    emergency: !!advisoryCF.broadcastAlert || tollMode === 'CLOSED'
  };

  // explainability: which sensor was needed by which rule
  const whyMap = {};
  for (const f of fired) for (const k of f.used) (whyMap[k] ||= new Set()).add(f.id);
  const why = Object.entries(whyMap).map(([k, s]) => ({ fact: k, sensor: KB.sensors[k] || 'derived', rules: [...s] }));

  const actions = {};
  for (const [k, v] of derived) actions[k] = +v.cf.toFixed(2);

  return {
    input, ml: mlOut, fired: fired.sort((a, b) => b.priority - a.priority || b.cf - a.cf), retracted, conflicts, controls, why,
    actions, passes, ms: +(performance.now() - t0).toFixed(2),
    structure: structure.snapshot(), timestamp: Date.now()
  };
}

// ---------- Web Worker entry ----------
if (typeof self !== 'undefined' && typeof window === 'undefined') {
  self.onmessage = async (e) => {
    try {
      const result = await runInference(e.data);
      self.postMessage({ ok: true, result });
    } catch (err) {
      self.postMessage({ ok: false, error: String(err && err.stack || err) });
    }
  };
}
