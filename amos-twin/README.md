# Nairobi Expressway AI Twin — COM 316 Assignment 2, Case Study A4
(your original files, fixed — same file names: `index.html`, `MLModel.js`, `InferenceEngine.js`, `kb.json`)

## Run
ES modules and Web Workers do not work from `file://`. In this folder:
```
python -m http.server 8080        # then open http://localhost:8080/
node tests/engine.test.mjs        # 15 automated tests (needs Node 18+)
```
Needs internet once (A-Frame + fonts load from aframe.io).

## Files
| File | What it does |
|---|---|
| `kb.json` | 27 rules (same IDs as before), CF, FOPL text, defaults, retractions, action groups, sensor names |
| `MLModel.js` | Polynomial regression (trained by the normal equation), k-NN (k=5, real vote), Mamdani fuzzy controller |
| `frames.js` (new) | ES6 class frames `Pier`, `BearingPad`, `BoxGirder`, `TollGantry` (IS-A, if-needed + if-added demons) |
| `InferenceEngine.js` | Forward chaining, FOPL per frame instance, CF combination, retraction, conflict resolution; runs as a Web Worker |
| `components.js` (new) | A-Frame components + `stress-heat` GLSL shader + traffic sim + XAI HUD (no AI logic) |
| `main.js` (new) | Worker wiring and control panel |
| `tests/engine.test.mjs` | The test cases for your report |

## What was fixed (compared with the version you uploaded)
| Problem | Fix |
|---|---|
| 18 of 27 rules could never fire (`congestion=High` compared a label to a number; `frame` was always `BoxGirder`) | Fuzzy labels are separate facts (`congestionLevel`, `windLevel`); rules with `frame=X` now run once for EVERY instance of that frame class |
| Retraction rules R19/R21/R23 never fired; defaults could not coexist with their retraction | Defaults rewritten as assumptions; retraction blocks the fact and the chain is re-run without it (truth maintenance) |
| Conflicts never resolved (every candidate fired) | Per action group (speed, toll): priority → CF → specificity → safety-first, plus a cap so a rule can never allow a higher speed than the fuzzy controller |
| CF was a constant | Fact CFs (k-NN vote share, regression R²) multiply into the rule CF; same-conclusion CFs combine with MYCIN |
| Polynomial coefficients were hard-coded | Trained from synthetic data; R² and RMSE reported |
| k-NN result overwritten by `if axleLoad >= 45` | Override removed; features normalised; accuracy on held-out data reported |
| Speed sign used `if density > 80` instead of the AI | Sign shows the engine's decision |
| Fuzzy rules left gaps (output 0 for many inputs) | Full 3×3 congestion×wind grid + stress rules |
| Bridge was one colour; vehicles drove under the deck; no components | Per-segment heat-map shader, vehicles drive ON the deck, A-Frame components, vehicles are the sensors |
| No frames, no WHY, no conflict display | `frames.js`; HUD shows fired rules, WHY sensors were queried, retractions, conflicts |

## Try it
* **Spawn Heavy Convoy** — axle load 50, five red trucks. Spans turn orange/red, stress High, toll RESTRICTED, rules R01/R02/R09/R21 fire, keepOpen is retracted.
* **Inject Anomaly** — pier P3 vibrates (R06), R19 retracts allowTraffic, R24 closes the plaza (conflict R24 beats R09 on priority).
* **Wind slider > 25** — R23 retracts normalSpeed; > 30 closes the toll (R04).
* **Density > 85 + queue** — R14 shows QUEUE AHEAD on the sign.

## Honest notes (put these in the report)
* All training data is **synthetic** (generated in `MLModel.js`). Thresholds (axle limits, 80 km/h, vibration 0.7, ages) are model parameters, not engineering standards.
* Segment stress = ML stress × position profile + 0.07 per heavy truck on that segment. This is a simple fusion model, not structural analysis.
* Two rule conditions were changed so they can ever fire: R14 `queueLength>50` → `>8`, R24 no longer requires `openExtraTollLane`.
