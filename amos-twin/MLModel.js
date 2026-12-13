// ============================================================
// MLModel.js — COM 316 Assignment 2, Case Study A4
// SYNTHETIC TRAINING DATA — NOT REAL KENYA HIGHWAY TELEMETRY
// Contains: PolyRegression (really trained) + k-NN (really voting)
//           + Mamdani FuzzyController
// ============================================================

// ---------- tiny helpers ----------
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));

// seeded random numbers so training is repeatable
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Gauss-Jordan solver for  A·w = b  (used by the normal equation)
function solve(A, b) {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let j = c; j <= n; j++) M[c][j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c];
      for (let j = c; j <= n; j++) M[r][j] -= f * M[c][j];
    }
  }
  return M.map(r => r[n]);
}

// ---------- Polynomial Regression (degree 2) ----------
// Predicts congestion score (0-100) from traffic density (0-100) + timeOfDay (0..1).
// The coefficients are LEARNED here (normal equation + tiny ridge) from synthetic data.
export class PolyRegression {
  constructor() {
    // Features: [1, d, t, d^2, d*t, t^2]   (d = density/100, t = timeOfDay)
    this.featureNames = ['bias', 'density', 'timeOfDay', 'density^2', 'density*time', 'time^2'];
    this.train();
  }
  _features(density, timeOfDay) {
    const d = density / 100, t = timeOfDay;
    return [1, d, t, d * d, d * t, t * t];
  }
  // The hidden process that produces the synthetic telemetry (replace with real data to retrain)
  static truth(density, timeOfDay) {
    const z = 6 * (0.55 * (density / 100) + 0.30 * timeOfDay - 0.42);
    return 100 / (1 + Math.exp(-z));
  }
  train() {
    const R = rng(7), X = [], y = [];
    for (let i = 0; i < 500; i++) {
      const d = R() * 100, t = R();
      const noise = (R() + R() + R() - 1.5) * 6;            // roughly N(0, 3)
      X.push(this._features(d, t));
      y.push(clamp(PolyRegression.truth(d, t) + noise, 0, 100));
    }
    const nTr = 400;                                           // 400 train / 100 test
    const m = X[0].length, lambda = 1e-6;
    const A = Array.from({ length: m }, () => new Array(m).fill(0)), b = new Array(m).fill(0);
    for (let r = 0; r < nTr; r++)
      for (let i = 0; i < m; i++) {
        b[i] += X[r][i] * y[r];
        for (let j = 0; j < m; j++) A[i][j] += X[r][i] * X[r][j];
      }
    for (let i = 0; i < m; i++) A[i][i] += lambda;
    this.coef = solve(A, b);
    // held-out quality
    let se = 0, sst = 0, mean = 0;
    for (let r = nTr; r < X.length; r++) mean += y[r];
    mean /= X.length - nTr;
    for (let r = nTr; r < X.length; r++) {
      const e = this._raw(X[r]) - y[r];
      se += e * e; sst += (y[r] - mean) ** 2;
    }
    this.r2 = +(1 - se / sst).toFixed(3);
    this.rmse = +Math.sqrt(se / (X.length - nTr)).toFixed(2);
  }
  _raw(f) { let s = 0; for (let i = 0; i < f.length; i++) s += f[i] * this.coef[i]; return s; }
  predict(density, timeOfDay) { return clamp(this._raw(this._features(density, timeOfDay)), 0, 100); }
  // XAI: share of the prediction contributed by each term for THIS input
  featureImportance(density, timeOfDay) {
    const f = this._features(density, timeOfDay);
    const contrib = f.map((v, i) => Math.abs(v * this.coef[i]));
    const total = contrib.reduce((a, b) => a + b, 0) || 1;
    return this.featureNames.map((n, i) => ({ name: n, weight: +(contrib[i] / total).toFixed(3) }));
  }
}

// ---------- k-Nearest Neighbours (k = 5) ----------
// Classifies axle stress: Low / Medium / High from [axleLoad t, speed km/h, segment age yrs].
// SYNTHETIC training set (generated, 250 rows) — clearly labelled.
const CLASSES = ['Low', 'Medium', 'High'];
const CLASS_SCORE = { Low: 0.15, Medium: 0.5, High: 0.85 };
function stressTruth(load, speed, age) {
  return 0.62 * (load / 60) + 0.18 * (age / 35) + 0.12 * (speed / 100);
}
function stressClassOf(s) { return s < 0.38 ? 'Low' : s < 0.62 ? 'Medium' : 'High'; }

export class KNN {
  constructor(k = 5) {
    this.k = k;
    const R = rng(11), rows = [];
    for (let i = 0; i < 250; i++) {
      const load = 5 + R() * 55, speed = 20 + R() * 80, age = 3 + R() * 32;
      const s = stressTruth(load, speed, age) + (R() + R() - 1) * 0.05;
      rows.push({ x: this._norm(load, speed, age), cls: stressClassOf(s) });
    }
    this.data = rows.slice(0, 200);                // training set
    const test = rows.slice(200);                  // held-out set
    let ok = 0;
    for (const t of test) if (this._vote(t.x).cls === t.cls) ok++;
    this.accuracy = +(ok / test.length).toFixed(2);
  }
  _norm(load, speed, age) { return [load / 60, speed / 100, age / 35]; }   // all features scaled to 0..1
  _dist(a, b) { return Math.sqrt(a.reduce((s, v, i) => s + (v - b[i]) ** 2, 0)); }
  _vote(q) {
    const neighbours = this.data
      .map(r => ({ dist: this._dist(q, r.x), cls: r.cls }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, this.k);
    const votes = { Low: 0, Medium: 0, High: 0 };
    neighbours.forEach(n => votes[n.cls]++);
    let best = 'Low';
    for (const c of CLASSES) if (votes[c] > votes[best]) best = c;
    return { cls: best, votes, neighbours };
  }
  classify(axleLoad, speed, age) {
    const { cls, votes, neighbours } = this._vote(this._norm(axleLoad, speed, age));
    const probs = Object.fromEntries(CLASSES.map(c => [c, votes[c] / this.k]));
    const score = CLASSES.reduce((s, c) => s + probs[c] * CLASS_SCORE[c], 0);   // 0..1 continuous stress
    return {
      cls, confidence: +probs[cls].toFixed(2), probs, score: +score.toFixed(3),
      neighbours: neighbours.map(n => ({ dist: +n.dist.toFixed(2), cls: n.cls }))
    };
  }
}

// ---------- Mamdani Fuzzy Controller ----------
// Inputs: congestion (0-100), wind (0-40 m/s), stress class
// Outputs: speedLimit (km/h), tollLanes (2-8)
// Trapezoid membership: [a, b, c, d]; a==b means "left shoulder", c==d means "right shoulder".
function mf(x, [a, b, c, d]) {
  if (x < a || x > d) return 0;
  if (x >= b && x <= c) return 1;
  return x < b ? (x - a) / (b - a) : (d - x) / (d - c);
}
export class FuzzyController {
  fuzzifyCongestion(c) { return { Low: mf(c, [0, 0, 20, 45]), Medium: mf(c, [35, 55, 55, 75]), High: mf(c, [65, 85, 100, 100]) }; }
  fuzzifyWind(w) { return { Calm: mf(w, [0, 0, 5, 15]), Moderate: mf(w, [12, 20, 20, 28]), Strong: mf(w, [25, 32, 40, 40]) }; }
  fuzzifyStress(s) {
    const v = s === 'Low' ? 0 : s === 'Medium' ? 1 : 2;
    return { Low: mf(v, [0, 0, 0, 1]), Medium: mf(v, [0.5, 1, 1, 1.5]), High: mf(v, [1, 2, 2, 2]) };
  }
  // linguistic label with the highest membership (used by the symbolic rules)
  label(m) { return Object.entries(m).sort((a, b) => b[1] - a[1])[0][0]; }
  infer(congestion, wind, stressClass) {
    const c = this.fuzzifyCongestion(congestion);
    const w = this.fuzzifyWind(wind);
    const s = this.fuzzifyStress(stressClass);
    // 3x3 congestion×wind grid + two stress rules
    const rules = [
      { w: Math.min(c.Low, w.Calm), out: 'speed100' },
      { w: Math.min(c.Low, w.Moderate), out: 'speed80' },
      { w: Math.min(c.Low, w.Strong), out: 'speed60' },
      { w: Math.min(c.Medium, w.Calm), out: 'speed80' },
      { w: Math.min(c.Medium, w.Moderate), out: 'speed60' },
      { w: Math.min(c.Medium, w.Strong), out: 'speed50' },
      { w: Math.min(c.High, w.Calm), out: 'speed60' },
      { w: Math.min(c.High, w.Moderate), out: 'speed50' },
      { w: Math.min(c.High, w.Strong), out: 'speed40' },
      { w: s.High, out: 'speed40' },
      { w: Math.min(c.Medium, s.Medium), out: 'speed60' }
    ];
    const outMF = {
      speed100: [85, 100, 100, 100], speed80: [65, 80, 80, 95], speed60: [45, 60, 60, 75],
      speed50: [35, 50, 50, 65], speed40: [30, 40, 40, 55]
    };
    let num = 0, den = 0;
    for (let x = 0; x <= 100; x += 1) {                       // centroid defuzzification
      let mu = 0;
      for (const r of rules) if (r.w > 0) mu = Math.max(mu, Math.min(r.w, mf(x, outMF[r.out])));
      num += x * mu; den += mu;
    }
    const raw = den > 0 ? num / den : 60;
    const speedLimit = clamp(Math.round(raw / 10) * 10, 40, 100);
    const tollLanes = clamp(Math.round(2 + (congestion / 100) * 6), 2, 8);
    return {
      speedLimit, speedRaw: +raw.toFixed(1), tollLanes, ruleWeights: rules.map(r => +r.w.toFixed(2)),
      levels: { congestion: this.label(c), wind: this.label(w) }
    };
  }
}

// ---------- Orchestrator ----------
export class MLPipeline {
  constructor() {
    this.poly = new PolyRegression();
    this.knn = new KNN(5);
    this.fuzzy = new FuzzyController();
  }
  run(input) {
    const congestion = this.poly.predict(input.density, input.timeOfDay);
    const stress = this.knn.classify(input.axleLoad, input.speed, input.segmentAge);
    const fuzzy = this.fuzzy.infer(congestion, input.wind, stress.cls);
    return {
      congestion: +congestion.toFixed(1),
      stressClass: stress.cls,
      stressConfidence: stress.confidence,
      stressScore: stress.score,
      probs: stress.probs,
      neighbours: stress.neighbours,
      speedLimit: fuzzy.speedLimit,
      speedRaw: fuzzy.speedRaw,
      tollLanes: fuzzy.tollLanes,
      fuzzyWeights: fuzzy.ruleWeights,
      congestionLevel: fuzzy.levels.congestion,
      windLevel: fuzzy.levels.wind,
      featureImportance: this.poly.featureImportance(input.density, input.timeOfDay),
      quality: { polyR2: this.poly.r2, polyRMSE: this.poly.rmse, knnAccuracy: this.knn.accuracy },
      dataNote: 'SYNTHETIC DATA'
    };
  }
}
