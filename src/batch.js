// Pure batch logic for Batch Tools: the Speed Edit ranges and the per-photo run
// loop. Nothing here touches the app's api or React, so test/batch.test.mjs can
// import it straight into Node.

// Relative ("speed edit") adjustments, clamped to the app's slider ranges.
// Temperature is in Kelvin; `neutral` is the core's default for a photo that
// carries none.
export const REL_PARAMS = [
  { key: "exposure",    label: "Exposure (EV)", min: -5, max: 5, step: 0.5, def: 0.5 },
  { key: "contrast",    label: "Contrast",      min: -100, max: 100, step: 5, def: 5 },
  { key: "highlights",  label: "Highlights",    min: -100, max: 100, step: 5, def: 5 },
  { key: "shadows",     label: "Shadows",       min: -100, max: 100, step: 5, def: 5 },
  { key: "whites",      label: "Whites",        min: -100, max: 100, step: 5, def: 5 },
  { key: "blacks",      label: "Blacks",        min: -100, max: 100, step: 5, def: 5 },
  { key: "vibrance",    label: "Vibrance",      min: -100, max: 100, step: 5, def: 5 },
  { key: "saturation",  label: "Saturation",    min: -100, max: 100, step: 5, def: 5 },
  { key: "temperature", label: "Temperature (K)", min: 2000, max: 50000, step: 50, def: 100, neutral: 6500 },
  { key: "tint",        label: "Tint",          min: -150, max: 150, step: 5, def: 5 },
];
export const REL_BY_KEY = new Map(REL_PARAMS.map((p) => [p.key, p]));

/** `value` moved by `delta`, kept within the param's slider range. */
export function nudge(def, value, delta) {
  return Math.min(def.max, Math.max(def.min, (value ?? def.neutral ?? 0) + delta));
}

/** The largest amount worth asking for: one that crosses the whole range. */
export const amountLimit = (def) => def.max - def.min;

/** An amount kept between 0 and amountLimit. */
export const clampAmount = (def, amount) => Math.min(amountLimit(def), Math.max(0, Number(amount) || 0));

/** A photo's history label for a nudge, naming the change it got, which the
 *  clamp can make smaller than the amount asked for. */
export function nudgeLabel(def, before, after) {
  const change = Number((after - (before ?? def.neutral ?? 0)).toFixed(2));
  return `${def.label} ${change > 0 ? "+" : ""}${change}`;
}

const reasonOf = (e) => (e instanceof Error ? e.message : String(e)) || "Unknown error";

/** Visit each photo in turn, stopping before the next one once `signal`
 *  aborts. A visit that throws is recorded by filename with its reason. */
export async function runTargets(ids, visit, { nameOf = (id) => id, signal, onProgress } = {}) {
  let visited = 0;
  const failures = [];
  for (const id of ids) {
    if (signal?.aborted) break;
    try {
      await visit(id);
    } catch (e) {
      failures.push({ filename: nameOf(id), reason: reasonOf(e) });
    }
    visited++;
    if (onProgress) onProgress(visited, ids.length);
    await new Promise((r) => setTimeout(r, 0)); // keep the UI responsive
  }
  return { done: visited - failures.length, total: ids.length, failures, cancelled: visited < ids.length };
}

export function summary(res) {
  let msg = res.cancelled ? `Cancelled after ${res.done}/${res.total}.` : `Done: ${res.done}/${res.total}.`;
  if (res.geoSkipped) msg += ` Geometry skipped on ${res.geoSkipped} (size differs).`;
  if (res.failures.length) msg += ` ${res.failures.length} failed.`;
  return msg;
}
