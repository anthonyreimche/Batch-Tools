import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { GROUPS, UNGROUPED, mergeRecipe, perImageTest, recipeBagPatch, transformBagPatch, transformKeys } from "../src/recipe.js";

const ALL_GROUPS = new Set(GROUPS.map((g) => g.key));

// The core's DevelopParams keys (src/catalog/develop-params.ts). Extensions
// can't read the core's defaults at runtime, so the list lives here; the next
// test keeps it honest whenever the core checkout sits beside this repo.
const DEVELOP_PARAM_KEYS = [
  "exposure", "contrast", "highlights", "shadows", "highlightDetail", "shadowDetail", "whites", "blacks",
  "texture", "clarity", "dehaze",
  "sharpening", "sharpenRadius", "sharpenDetail", "sharpenMasking",
  "luminanceNR", "luminanceNRDetail", "luminanceNRContrast", "luminanceNRShadows", "luminanceNRHighlights",
  "colorNR", "colorNRDetail", "colorNRSmoothness",
  "vibrance", "saturation", "temperature", "tint",
  "straighten", "crop", "transform", "uprightMode", "guidedLines",
  "toneCurve", "hsl", "colorGrading", "vignette", "grain", "masks", "retouch",
  "displayTransform", "processVersion",
];

const CORE_DEVELOP_PARAMS = new URL("../../../SafeLight/src/catalog/develop-params.ts", import.meta.url);

test("the develop param list matches the core's DevelopParams", { skip: !existsSync(CORE_DEVELOP_PARAMS) && "no core checkout beside this repo" }, () => {
  const source = readFileSync(CORE_DEVELOP_PARAMS, "utf8");
  const body = source.slice(source.indexOf("export interface DevelopParams {")).split(/\r?\n\}/)[0];
  const coreKeys = [...body.matchAll(/^ {2}(\w+)\??:/gm)].map((m) => m[1]);
  assert.deepEqual([...coreKeys].sort(), [...DEVELOP_PARAM_KEYS].sort());
});

test("every develop param is in a group or excluded with a reason", () => {
  const grouped = new Set(GROUPS.flatMap((g) => g.keys));
  const missing = DEVELOP_PARAM_KEYS.filter((k) => !grouped.has(k) && !UNGROUPED[k]);
  assert.deepEqual(missing, []);
  for (const k of Object.keys(UNGROUPED)) assert.ok(!grouped.has(k), `${k} is both grouped and excluded`);
});

test("merge copies the highlight/shadow detail and the luminance NR tonal weights", () => {
  const src = { highlightDetail: 20, shadowDetail: -15, luminanceNRShadows: 40, luminanceNRHighlights: 30 };
  const cur = { highlightDetail: 0, shadowDetail: 0, luminanceNRShadows: 0, luminanceNRHighlights: 0 };
  const { merged } = mergeRecipe(cur, src, new Set(["basic", "detail"]), "merge", false);
  for (const k of Object.keys(src)) assert.equal(merged[k], src[k], k);
});

test("merge treats upright mode and guided lines as geometry", () => {
  const src = { uprightMode: "guided", guidedLines: [{ id: "g1" }] };
  const cur = { uprightMode: "off", guidedLines: [] };
  const synced = mergeRecipe(cur, src, new Set(["geometry"]), "merge", false).merged;
  for (const k of Object.keys(src)) assert.deepEqual(synced[k], src[k], k);
  const { merged, geoSkipped } = mergeRecipe(cur, src, new Set(["geometry"]), "merge", true);
  assert.equal(geoSkipped, true);
  assert.deepEqual(merged, cur);
});

// Just enough of a develop edit to tell two photos apart: a tone value, every
// geometry-group key, and the processing version (omitted when undefined, like
// an edit saved before versions existed).
function edit(processVersion, exposure, geometry) {
  const params = { exposure, ...geometry };
  if (processVersion !== undefined) params.processVersion = processVersion;
  return params;
}

const FLAT = {
  perspectiveV: 0,
  perspectiveH: 0,
  aspect: 0,
  scale: 0,
  offsetX: 0,
  offsetY: 0,
  flipH: false,
  flipV: false,
};

const UNCROPPED = {
  crop: { x: 0, y: 0, width: 1, height: 1 },
  straighten: 0,
  transform: FLAT,
  masks: [],
  retouch: [],
};
const CROPPED = {
  crop: { x: 0.1, y: 0.1, width: 0.5, height: 0.5 },
  straighten: 2,
  transform: { ...FLAT, perspectiveV: 12 },
  masks: [{ id: "m1" }],
  retouch: [{ id: "r1" }],
};

test("replace keeps a version 1 target at version 1 when the source is version 2", () => {
  const { merged } = mergeRecipe(edit(1, 0, UNCROPPED), edit(2, 1.5, CROPPED), ALL_GROUPS, "replace", false);
  assert.equal(merged.exposure, 1.5);
  assert.equal(merged.processVersion, 1);
});

test("replace keeps a version 2 target at version 2 when the source is version 1", () => {
  const { merged } = mergeRecipe(edit(2, 0, UNCROPPED), edit(1, 1.5, CROPPED), ALL_GROUPS, "replace", false);
  assert.equal(merged.exposure, 1.5);
  assert.equal(merged.processVersion, 2);
});

test("replace never gives a target with no version the source's", () => {
  const { merged } = mergeRecipe(edit(undefined, 0, UNCROPPED), edit(2, 1.5, CROPPED), ALL_GROUPS, "replace", false);
  assert.equal(merged.exposure, 1.5);
  assert.equal(merged.processVersion, undefined);
});

test("merge keeps the target's version", () => {
  const { merged } = mergeRecipe(edit(1, 0, UNCROPPED), edit(2, 1.5, CROPPED), ALL_GROUPS, "merge", false);
  assert.equal(merged.exposure, 1.5);
  assert.equal(merged.processVersion, 1);
});

test("replace with a size mismatch still keeps the target's geometry", () => {
  const cur = edit(1, 0, UNCROPPED);
  const { merged, geoSkipped } = mergeRecipe(cur, edit(2, 1.5, CROPPED), ALL_GROUPS, "replace", true);
  assert.equal(geoSkipped, true);
  assert.equal(merged.exposure, 1.5);
  for (const key of Object.keys(UNCROPPED)) assert.deepEqual(merged[key], cur[key], key);
});

test("the Display transform group carries the transform's settings from the source bag", () => {
  const bag = { "t.x.gain": 2, "t.x.lift": 0.1, "other.stage.k": 5 };
  assert.deepEqual(transformBagPatch(bag, new Set(["displayTransform"]), "merge", ["t.x.gain", "t.x.lift"]), {
    "t.x.gain": 2,
    "t.x.lift": 0.1,
  });
});

test("it carries nothing when the group isn't in scope, unless replacing", () => {
  const bag = { "t.x.gain": 2 };
  assert.deepEqual(transformBagPatch(bag, new Set(["basic"]), "merge", ["t.x.gain"]), {});
  assert.deepEqual(transformBagPatch(bag, new Set(), "replace", ["t.x.gain"]), { "t.x.gain": 2 });
});

test("it carries nothing on a core that lists no keys", () => {
  assert.deepEqual(transformBagPatch({ "t.x.gain": 2 }, new Set(["displayTransform"]), "merge", []), {});
});

test("it carries every listed key, as copies, and undefined for one the source bag lacks", () => {
  const bag = { "t.x.gain": { nested: [1, 2] } };
  const patch = transformBagPatch(bag, new Set(["displayTransform"]), "merge", ["t.x.gain", "t.x.lift"]);
  assert.deepEqual(Object.keys(patch), ["t.x.gain", "t.x.lift"]);
  assert.equal(patch["t.x.lift"], undefined);
  patch["t.x.gain"].nested.push(3);
  assert.deepEqual(bag["t.x.gain"].nested, [1, 2]);
});

test("a source with no bag carries every listed key as undefined", () => {
  assert.deepEqual(transformBagPatch(undefined, new Set(["displayTransform"]), "merge", ["t.x.gain"]), { "t.x.gain": undefined });
});

const PIPELINES = {
  effectiveId: (pick) => pick ?? "default.tm",
  paramKeys: (id) => ({ "default.tm": ["default.tm.gain"], "t.x": ["t.x.gain", "t.x.lift"] })[id] ?? [],
};

test("a source with a pick lists that transform's keys", () => {
  assert.deepEqual(transformKeys(PIPELINES, "t.x"), ["t.x.gain", "t.x.lift"]);
});

test("a source with no pick lists the keys of the transform it renders with", () => {
  assert.deepEqual(transformKeys(PIPELINES, null), ["default.tm.gain"]);
  assert.deepEqual(transformKeys(PIPELINES, undefined), ["default.tm.gain"]);
});

test("an older core without paramKeys lists none", () => {
  assert.deepEqual(transformKeys({ effectiveId: (pick) => pick ?? "default.tm" }, "t.x"), []);
  assert.deepEqual(transformKeys(undefined, "t.x"), []);
});

test("a target with a different pick gets the source's pick and its settings, and keeps its other bag entries", () => {
  const src = { ...edit(2, 1.5, UNCROPPED), displayTransform: "t.x" };
  const cur = { ...edit(2, 0, UNCROPPED), displayTransform: "other.tm" };
  const srcBag = { "t.x.gain": 2, "t.x.lift": 0.1, "stage.k": 5 };
  const targetBag = { "other.tm.gain": 3, "stage.k": 9 };
  const scope = new Set(["displayTransform"]);

  const { merged } = mergeRecipe(cur, src, scope, "merge", false);
  const patch = transformBagPatch(srcBag, scope, "merge", transformKeys(PIPELINES, src.displayTransform));

  assert.equal(merged.displayTransform, "t.x");
  assert.deepEqual({ ...targetBag, ...patch }, { "other.tm.gain": 3, "stage.k": 9, "t.x.gain": 2, "t.x.lift": 0.1 });
});

// The core reads an undefined bag value as the param's default, binds the
// default, and drops the key when the edit is saved.
test("an untouched source sets a tuned target's settings back to their defaults, merging or replacing", () => {
  const targetBag = { "t.x.gain": 3, "t.x.lift": 0.2, "stage.k": 9 };
  const keys = transformKeys(PIPELINES, "t.x");
  for (const [mode, scope] of [["merge", new Set(["displayTransform"])], ["replace", new Set()]]) {
    const patch = transformBagPatch({ "stage.k": 5 }, scope, mode, keys);
    assert.deepEqual(patch, { "t.x.gain": undefined, "t.x.lift": undefined }, mode);
    assert.deepEqual({ ...targetBag, ...patch }, { "t.x.gain": undefined, "t.x.lift": undefined, "stage.k": 9 }, mode);
  }
});

test("a merge with the group out of scope leaves the target's pick and bag alone", () => {
  const src = { ...edit(2, 1.5, UNCROPPED), displayTransform: "t.x" };
  const cur = { ...edit(2, 0, UNCROPPED), displayTransform: "other.tm" };
  const srcBag = { "t.x.gain": 2 };
  const targetBag = { "other.tm.gain": 3 };
  const scope = new Set(["basic"]);

  const { merged } = mergeRecipe(cur, src, scope, "merge", false);
  const patch = transformBagPatch(srcBag, scope, "merge", transformKeys(PIPELINES, src.displayTransform));

  assert.equal(merged.displayTransform, "other.tm");
  assert.deepEqual({ ...targetBag, ...patch }, targetBag);
});

test("every group key is a develop param the core has", () => {
  const known = new Set(DEVELOP_PARAM_KEYS);
  for (const g of GROUPS) for (const k of g.keys) assert.ok(known.has(k), `${g.key} copies ${k}, which the core has no param for`);
});

// Lens correction lives in the Lens Correction extension's bag: the panel's
// intent under "{id}:state" and its stages' uniforms under "{id}.{stage}.{key}",
// every uniform computed for the photo.
const LENS = "com.safelight.lens-correction";
const LENS_COMPUTED = new Set([`${LENS}.distortion.distModel`, `${LENS}.ca.tcaModel`]);
const isComputed = (k) => LENS_COMPUTED.has(k);

test("the Lens corrections group carries the source's lens intent and leaves the computed values to the target", () => {
  const srcBag = { [`${LENS}:state`]: { mode: "off" }, [`${LENS}.distortion.distModel`]: 0, "other.stage.k": 5 };
  const curBag = { [`${LENS}.distortion.distModel`]: 3, "other.stage.k": 9 };
  const patch = recipeBagPatch(srcBag, curBag, new Set(["lens"]), "merge", { isComputed });
  assert.deepEqual(patch, { [`${LENS}:state`]: { mode: "off" } });
});

test("a source with no lens intent of its own sets the target's back to following the default", () => {
  const curBag = { [`${LENS}:state`]: { mode: "manual", distortion: 20 } };
  const patch = recipeBagPatch({}, curBag, new Set(["lens"]), "merge", { isComputed });
  assert.deepEqual(Object.keys(patch), [`${LENS}:state`]);
  assert.equal(patch[`${LENS}:state`], undefined);
});

test("lens settings stay the target's when the group is unchecked", () => {
  const srcBag = { [`${LENS}:state`]: { mode: "off" } };
  assert.deepEqual(recipeBagPatch(srcBag, {}, new Set(["basic"]), "merge", { isComputed }), {});
});

test("only keys the lens extension owns belong to the group", () => {
  const srcBag = { [`${LENS}-extra.stage.k`]: 1, [`${LENS}:state`]: { mode: "off" } };
  assert.deepEqual(recipeBagPatch(srcBag, {}, new Set(["lens"]), "merge", { isComputed }), { [`${LENS}:state`]: { mode: "off" } });
});

// A pass's uniforms (the CA stage's tcaKR, caAspect …) have no api.params
// descriptor, so the core can't say whether they're computed.
const LENS_LISTED = new Set([...LENS_COMPUTED, `${LENS}.ca.caManual`]);
const isListed = (k) => LENS_LISTED.has(k) || !k.startsWith(LENS);

test("the Lens corrections group leaves a stage value the core doesn't describe to the target", () => {
  const srcBag = { [`${LENS}:state`]: { mode: "profile" }, [`${LENS}.ca.tcaKR`]: 1.0003053, [`${LENS}.ca.caAspect`]: 1.4967 };
  const curBag = { [`${LENS}.ca.tcaKR`]: 0.9996355, [`${LENS}.ca.caAspect`]: 1.4987 };
  const patch = recipeBagPatch(srcBag, curBag, new Set(["lens"]), "merge", { isComputed, isListed });
  assert.deepEqual(patch, { [`${LENS}:state`]: { mode: "profile" } });
});

test("a target with no lens profile doesn't take the source's undescribed CA terms", () => {
  const srcBag = { [`${LENS}.ca.tcaRScale`]: 1.7956, [`${LENS}.ca.tcaKR`]: 1.0003 };
  const patch = recipeBagPatch(srcBag, {}, new Set(["lens"]), "merge", { isComputed, isListed });
  assert.deepEqual(patch, {});
});

test("the Lens corrections group still carries a stage value the core lists as a setting", () => {
  const srcBag = { [`${LENS}.ca.caManual`]: 0.4 };
  const patch = recipeBagPatch(srcBag, {}, new Set(["lens"]), "merge", { isComputed, isListed });
  assert.deepEqual(patch, { [`${LENS}.ca.caManual`]: 0.4 });
});

test("replace treats the lens extension's settings as the group does, and carries other extensions' undescribed values", () => {
  const srcBag = { [`${LENS}:state`]: { mode: "profile" }, [`${LENS}.ca.tcaKR`]: 1.0003053, "glow.main.amount": 30 };
  const curBag = { [`${LENS}.ca.tcaKR`]: 0.9996355 };
  const patch = recipeBagPatch(srcBag, curBag, new Set(), "replace", { isComputed, isListed: (k) => !k.startsWith(LENS) && k !== "glow.main.amount" });
  assert.deepEqual(patch, { [`${LENS}:state`]: { mode: "profile" }, "glow.main.amount": 30 });
});

test("replace carries the source's whole bag but its computed values, and clears the target's own settings", () => {
  const srcBag = { [`${LENS}:state`]: { mode: "off" }, [`${LENS}.distortion.distModel`]: 0, "glow.main.amount": 30 };
  const curBag = { [`${LENS}.distortion.distModel`]: 3, "zones.main.k": 9 };
  const patch = recipeBagPatch(srcBag, curBag, new Set(), "replace", { isComputed });
  assert.deepEqual(patch, { [`${LENS}:state`]: { mode: "off" }, "glow.main.amount": 30, "zones.main.k": undefined });
});

test("replace carries copies, so a later edit of the source can't reach the target", () => {
  const srcBag = { "glow.main.curve": [1, 2] };
  const patch = recipeBagPatch(srcBag, {}, new Set(), "replace", {});
  patch["glow.main.curve"].push(3);
  assert.deepEqual(srcBag["glow.main.curve"], [1, 2]);
});

test("with geometry safety tripped, replace keeps the target's per-image extension settings", () => {
  const srcBag = { "heal.spots.n": 4, "heal.ext:spots": [1], "glow.main.amount": 30 };
  const curBag = { "heal.spots.n": 1 };
  const isPerImage = (k) => k.startsWith("heal.");
  assert.deepEqual(recipeBagPatch(srcBag, curBag, new Set(), "replace", { isPerImage, sizeDiffers: true }), { "glow.main.amount": 30 });
  assert.deepEqual(recipeBagPatch(srcBag, curBag, new Set(), "replace", { isPerImage, sizeDiffers: false }), srcBag);
});

test("a per-image stage's keys and its extension's own entries count as per-image", () => {
  const fields = [
    { id: "ext:heal.spots", extension: true, scope: "per-image", bagKeys: ["heal.spots.n"] },
    { id: "ext:glow.main", extension: true, scope: "global", bagKeys: ["glow.main.amount"] },
    { id: "geometry", scope: "per-image", keys: ["crop"] },
  ];
  const descriptors = [
    { qualifiedKey: "heal.spots.n", stageId: "heal.spots", extensionId: "heal" },
    { qualifiedKey: "glow.main.amount", stageId: "glow.main", extensionId: "glow" },
  ];
  const isPerImage = perImageTest(fields, descriptors);
  assert.equal(isPerImage("heal.spots.n"), true);
  assert.equal(isPerImage("heal:spots"), true);
  assert.equal(isPerImage("glow.main.amount"), false);
  assert.equal(isPerImage("healer.main.k"), false);
});

test("an older core without preset fields or descriptors marks nothing per-image", () => {
  assert.equal(perImageTest(undefined, undefined)("heal.spots.n"), false);
});

test("an extension with a global stage keeps its global settings and own entries out of per-image", () => {
  const fields = [
    { id: "ext:te.mask-view", extension: true, scope: "per-image", bagKeys: ["te.mask-view.show"] },
    { id: "ext:te.main", extension: true, scope: "global", bagKeys: ["te.main.b6"] },
  ];
  const descriptors = [
    { qualifiedKey: "te.mask-view.show", stageId: "te.mask-view", extensionId: "te" },
    { qualifiedKey: "te.main.b6", stageId: "te.main", extensionId: "te" },
  ];
  const isPerImage = perImageTest(fields, descriptors);
  assert.equal(isPerImage("te.mask-view.show"), true);
  assert.equal(isPerImage("te.main.b6"), false);
  assert.equal(isPerImage("te:panel"), false);
});

test("a Replace onto a different-size target carries a tonal extension that also has a per-image view stage", () => {
  const fields = [
    { id: "ext:te.mask-view", extension: true, scope: "per-image", bagKeys: ["te.mask-view.show"] },
    { id: "ext:te.main", extension: true, scope: "global", bagKeys: ["te.main.b6"] },
  ];
  const descriptors = [
    { qualifiedKey: "te.mask-view.show", stageId: "te.mask-view", extensionId: "te" },
    { qualifiedKey: "te.main.b6", stageId: "te.main", extensionId: "te" },
  ];
  const isPerImage = perImageTest(fields, descriptors);
  const srcBag = { "te.main.b6": 0.8, "te.mask-view.show": true };
  const patch = recipeBagPatch(srcBag, { "te.mask-view.show": false }, new Set(), "replace", { isPerImage, sizeDiffers: true });
  assert.deepEqual(patch, { "te.main.b6": 0.8 });
});

test("a per-image stage's keys count as per-image even when the photo's bag lists ones the field doesn't", () => {
  const fields = [{ id: "ext:paint.composite", extension: true, scope: "per-image", bagKeys: [] }];
  const isPerImage = perImageTest(fields, []);
  assert.equal(isPerImage("paint.composite.layers"), true);
  assert.equal(isPerImage("paint.compositeX.k"), false);
});

test("a global stage's keys stay in the recipe even when its extension can't be named from the descriptors", () => {
  const fields = [
    { id: "ext:sky.mask", extension: true, scope: "per-image", bagKeys: ["sky.mask.edge"] },
    { id: "ext:sky.tone", extension: true, scope: "global", bagKeys: ["sky.tone.table"] },
  ];
  const descriptors = [{ qualifiedKey: "sky.mask.edge", stageId: "sky.mask", extensionId: "sky" }];
  const isPerImage = perImageTest(fields, descriptors);
  assert.equal(isPerImage("sky.mask.edge"), true);
  assert.equal(isPerImage("sky.tone.table"), false);
});
