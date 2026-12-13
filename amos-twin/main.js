// main.js — entry point: registers components BEFORE the scene exists, then wires the
// Web Worker (InferenceEngine.js) and the control panel.
import { twin } from './components.js';

document.body.prepend(document.getElementById('scene-template').content.cloneNode(true));
const scene = document.querySelector('a-scene');
const $ = id => document.getElementById(id);
const statusEl = $('status');

// ---------- Web Worker ----------
let worker, inflight = false;
try {
  worker = new Worker(new URL('./InferenceEngine.js', import.meta.url), { type: 'module' });
  worker.onerror = e => { statusEl.textContent = 'Worker error: ' + (e.message || 'check that you are using http://localhost, not file://'); };
} catch (e) {
  statusEl.textContent = 'Worker failed - run a local server (see README).';
}

worker && (worker.onmessage = e => {
  inflight = false;
  if (!e.data.ok) { statusEl.textContent = 'Error: ' + e.data.error.split('\n')[0]; console.error(e.data.error); return; }
  const r = e.data.result;
  twin.result = r;
  twin.controls = r.controls;
  scene.emit('twin-result', r, false);
  const s = twin.sim ? twin.sim.snapshot() : {};
  statusEl.textContent =
    `OK - congestion ${r.ml.congestion} | stress ${r.ml.stressClass} | speed ${r.controls.speedLimit} km/h | toll ${r.controls.tollMode} (${r.controls.boothsOpen} booths) | ` +
    `${r.fired.length} rule firings, ${r.retracted.length} retracted | engine ${r.ms} ms | vehicles ${s.vehicleCount ?? 0}`;
});

// ---------- send sensor data twice a second ----------
setInterval(() => {
  if (!worker || inflight) return;
  const snap = twin.sim ? twin.sim.snapshot() : { segHeavy: new Array(7).fill(0), queueLength: 0 };
  inflight = true;
  worker.postMessage({
    ...twin.input,
    speed: 80, segmentAge: 12, vibration: 0.3, frame: 'BoxGirder',
    segHeavy: snap.segHeavy, queueLength: snap.queueLength, boothsOpen: twin.controls.boothsOpen
  });
}, 500);

// ---------- control panel ----------
[['density', 'vDensity'], ['wind', 'vWind'], ['axleLoad', 'vAxleLoad'], ['timeOfDay', 'vTimeOfDay']].forEach(([id, out]) => {
  const el = $(id);
  const apply = () => { twin.input[id] = +el.value; $(out).textContent = el.value; };
  el.addEventListener('input', apply); apply();
});
$('spawn').onclick = () => {
  $('axleLoad').value = 50; $('axleLoad').dispatchEvent(new Event('input'));
  scene.emit('spawn-convoy');
};
$('anomaly').onclick = () => {
  twin.input.anomaly = !twin.input.anomaly;
  twin.input.emergency = twin.input.anomaly;
  $('anomaly').textContent = twin.input.anomaly ? 'Clear Anomaly' : 'Inject Anomaly';
};
$('reset').onclick = () => {
  twin.input.anomaly = false; twin.input.emergency = false;
  $('anomaly').textContent = 'Inject Anomaly';
  for (const [id, v] of [['density', 60], ['wind', 8], ['axleLoad', 20], ['timeOfDay', 0.5]]) { $(id).value = v; $(id).dispatchEvent(new Event('input')); }
  scene.emit('clear-traffic');
};

// hide the loading overlay once A-Frame is ready
const hide = () => { const l = $('loading'); if (l) { l.style.opacity = '0'; setTimeout(() => l.remove(), 700); } };
scene.hasLoaded ? hide() : scene.addEventListener('loaded', hide);
