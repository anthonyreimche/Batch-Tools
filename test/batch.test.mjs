import test from "node:test";
import assert from "node:assert/strict";
import { REL_BY_KEY, amountLimit, nudge, nudgeLabel, runTargets, summary } from "../src/batch.js";

test("a temperature nudge moves the Kelvin value, within the White Balance slider's range", () => {
  const t = REL_BY_KEY.get("temperature");
  assert.equal(nudge(t, 5500, 5), 5505);
  assert.equal(nudge(t, 5500, 200), 5700);
  assert.equal(nudge(t, 2100, -500), 2000);
  assert.equal(nudge(t, 49900, 500), 50000);
});

test("a tint nudge reaches the slider's ±150", () => {
  const t = REL_BY_KEY.get("tint");
  assert.equal(nudge(t, 140, 20), 150);
  assert.equal(nudge(t, -120, -20), -140);
  assert.equal(nudge(t, -140, -20), -150);
});

test("a nudge on a missing temperature starts from neutral, not 0", () => {
  assert.equal(nudge(REL_BY_KEY.get("temperature"), undefined, 100), 6600);
  assert.equal(nudge(REL_BY_KEY.get("exposure"), undefined, 0.5), 0.5);
});

const names = { a: "A.CR3", b: "B.NEF", c: "C.ARW" };
const nameOf = (id) => names[id];

test("a failed photo is reported by filename with its reason", async () => {
  const res = await runTargets(["a", "b", "c"], async (id) => {
    if (id === "b") throw new Error("Couldn't render the photo to measure it.");
  }, { nameOf });
  assert.equal(res.done, 2);
  assert.equal(res.total, 3);
  assert.deepEqual(res.failures, [{ filename: "B.NEF", reason: "Couldn't render the photo to measure it." }]);
  assert.equal(res.cancelled, false);
});

test("a thrown non-error still gives a reason", async () => {
  const res = await runTargets(["a"], async () => { throw "disk full"; }, { nameOf });
  assert.deepEqual(res.failures, [{ filename: "A.CR3", reason: "disk full" }]);
});

test("cancelling stops before the next photo", async () => {
  const ctl = new AbortController();
  const seen = [];
  const res = await runTargets(["a", "b", "c"], async (id) => {
    seen.push(id);
    if (id === "a") ctl.abort();
  }, { nameOf, signal: ctl.signal });
  assert.deepEqual(seen, ["a"]);
  assert.equal(res.done, 1);
  assert.equal(res.cancelled, true);
});

test("the summary names the failures and says when a run was cancelled", () => {
  const failures = [{ filename: "B.NEF", reason: "No frame." }];
  assert.equal(summary({ done: 2, total: 3, failures, cancelled: false }), "Done: 2/3. 1 failed.");
  assert.equal(summary({ done: 1, total: 3, failures: [], cancelled: true }), "Cancelled after 1/3.");
  assert.equal(summary({ done: 3, total: 3, failures: [], cancelled: false, geoSkipped: 1 }), "Done: 3/3. Geometry skipped on 1 (size differs).");
});

test("a nudge's history label names the change the photo got, not the amount asked for", () => {
  const exp = REL_BY_KEY.get("exposure");
  assert.equal(nudgeLabel(exp, 1.5, 5), "Exposure (EV) +3.5");
  assert.equal(nudgeLabel(exp, 0.5, 0), "Exposure (EV) -0.5");
  assert.equal(nudgeLabel(REL_BY_KEY.get("temperature"), 5500, 5600), "Temperature (K) +100");
  assert.equal(nudgeLabel(exp, 0.1, 0.3), "Exposure (EV) +0.2");
});

test("the amount reaches no further than the parameter's whole range", () => {
  assert.equal(amountLimit(REL_BY_KEY.get("exposure")), 10);
  assert.equal(amountLimit(REL_BY_KEY.get("tint")), 300);
});
