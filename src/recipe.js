// Pure recipe logic for Batch Tools: the param groups and the merge that builds
// a target's new params from a source. Nothing here touches the app's api or
// React, so test/recipe.test.mjs can import it straight into Node.

export const deepClone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

// Lens correction is the Lens Correction extension's, kept in its bag.
export const LENS_CORRECTION_ID = "com.safelight.lens-correction";

// ── Param groups ─────────────────────────────────────────────────────────────
// `geo` groups depend on pixel geometry; with Geometry safety on they are
// skipped for targets whose dimensions differ from the source. `bagOwners`
// names the extensions whose bag entries the group carries.
export const GROUPS = [
  { key: "basic",    label: "Basic tone",      keys: ["exposure", "contrast", "highlights", "highlightDetail", "shadows", "shadowDetail", "whites", "blacks", "texture", "clarity", "dehaze", "vibrance", "saturation"] },
  { key: "wb",       label: "White balance",   keys: ["temperature", "tint"] },
  { key: "curve",    label: "Tone curve",      keys: ["toneCurve"] },
  { key: "hsl",      label: "HSL",             keys: ["hsl"] },
  { key: "grading",  label: "Colour grading",  keys: ["colorGrading"] },
  { key: "detail",   label: "Detail",          keys: ["sharpening", "sharpenRadius", "sharpenDetail", "sharpenMasking", "luminanceNR", "luminanceNRDetail", "luminanceNRContrast", "luminanceNRShadows", "luminanceNRHighlights", "colorNR", "colorNRDetail", "colorNRSmoothness"] },
  { key: "lens",     label: "Lens corrections", keys: [], bagOwners: [LENS_CORRECTION_ID] },
  { key: "effects",  label: "Effects",         keys: ["vignette", "grain"] },
  { key: "displayTransform", label: "Display transform", keys: ["displayTransform"] },
  { key: "geometry", label: "Crop & transform", keys: ["crop", "straighten", "transform", "uprightMode", "guidedLines"], geo: true },
  { key: "masks",    label: "Masks",           keys: ["masks"], geo: true },
  { key: "retouch",  label: "Heal / clone",    keys: ["retouch"], geo: true },
];

// Develop params no group copies, each with the reason.
export const UNGROUPED = {
  processVersion: "Each photo keeps its own processing version, as the core's paste does; copying it would change how an older photo renders.",
};

/** Build a target's new params from a source recipe, honouring scope + mode. */
export function mergeRecipe(cur, src, scopeSet, mode, sizeDiffers) {
  let merged;
  let geoSkipped = false;
  if (mode === "replace") {
    merged = deepClone(src);
    // Core's own paste never changes a photo's processing version; copying the
    // source's here would silently change an older target's look.
    merged.processVersion = cur.processVersion;
    if (sizeDiffers) {
      for (const g of GROUPS) {
        if (g.geo) for (const k of g.keys) merged[k] = deepClone(cur[k]);
      }
      geoSkipped = true;
    }
  } else {
    merged = { ...cur };
    for (const g of GROUPS) {
      if (!scopeSet.has(g.key)) continue;
      if (g.geo && sizeDiffers) { geoSkipped = true; continue; }
      for (const k of g.keys) merged[k] = deepClone(src[k]);
    }
  }
  return { merged, geoSkipped };
}

/** The bag keys of the settings the transform a photo renders with keeps
 *  (api.pipelines.paramKeys). A photo with no pick renders with the default, so
 *  `effectiveId(null)` names it. A core that predates paramKeys lists none. */
export function transformKeys(pipelines, displayTransform) {
  if (!pipelines || typeof pipelines.paramKeys !== "function") return [];
  return pipelines.paramKeys(pipelines.effectiveId(displayTransform ?? null));
}

/** The source bag's entries for its display transform's settings, which the
 *  Display transform group carries with the pick. `keys` comes from
 *  transformKeys; an older core lists none and nothing is carried. Every key
 *  is carried: one the source holds no value for as undefined, which the core
 *  reads as the param's default, so no target keeps a tuned value of its own. */
export function transformBagPatch(srcBag, scopeSet, mode, keys) {
  if (!keys || keys.length === 0) return {};
  if (mode !== "replace" && !scopeSet.has("displayTransform")) return {};
  const out = {};
  for (const k of keys) out[k] = deepClone(srcBag?.[k]);
  return out;
}

/** Whether bag key `key` is `owner`'s: "{owner}.{…}" (its stages' values) or
 *  "{owner}:{…}" (entries of its own, such as a panel's saved state). */
export function ownedBy(key, owner) {
  if (key.length <= owner.length || !key.startsWith(owner)) return false;
  const sep = key[owner.length];
  return sep === "." || sep === ":";
}

/** Whether `key` is one of `owner`'s own entries ("{owner}:{…}"), not a stage value. */
const ownEntry = (key, owner) => ownedBy(key, owner) && key[owner.length] === ":";

/** The bag entries a Paste or Sync writes over a target's bag. Merge carries the
 *  checked groups' extensions' settings; Replace carries the whole bag. A group
 *  extension's settings are its own entries and the stage values api.params
 *  lists (`isListed`) and doesn't mark computed: a pass's uniform has no
 *  descriptor, so it can't be told from a value worked out for the photo, and
 *  stays the target's. A carried key the source holds no value for goes as
 *  undefined, which the core reads as the default, so the target keeps none of
 *  its own. Computed values are never carried; nor, when `sizeDiffers`, are
 *  per-image ones. */
export function recipeBagPatch(srcBag, curBag, scopeSet, mode, { isComputed = () => false, isListed = () => true, isPerImage = () => false, sizeDiffers = false } = {}) {
  const src = srcBag ?? {};
  const replace = mode === "replace";
  const owners = GROUPS.filter((g) => g.bagOwners && (replace || scopeSet.has(g.key))).flatMap((g) => g.bagOwners);
  if (!replace && owners.length === 0) return {};
  const out = {};
  for (const k of new Set([...Object.keys(src), ...Object.keys(curBag ?? {})])) {
    if (isComputed(k) || (sizeDiffers && isPerImage(k))) continue;
    const owner = owners.find((o) => ownedBy(k, o));
    if (owner ? !ownEntry(k, owner) && !isListed(k) : !replace) continue;
    out[k] = deepClone(src[k]);
  }
  return out;
}

/** A test for the bag keys tied to one photo's framing: the keys of the stages
 *  the core lists as per-image (api.presets.fields), and every entry of an
 *  extension whose every listed stage is per-image (api.params.list). An
 *  extension with a global stage too, such as a tonal tool with a per-image
 *  view, keeps its global settings and own entries in the recipe. */
export function perImageTest(fields, descriptors) {
  const keys = new Set();
  const globalKeys = new Set();
  const perImageStages = new Set();
  const globalStages = new Set();
  for (const f of fields ?? []) {
    if (!f.extension) continue;
    const stage = f.id.replace(/^ext:/, "");
    if (f.scope !== "per-image") {
      globalStages.add(stage);
      for (const k of f.bagKeys ?? []) globalKeys.add(k);
      continue;
    }
    for (const k of f.bagKeys ?? []) keys.add(k);
    perImageStages.add(stage);
  }
  const extensionOf = new Map((descriptors ?? []).map((d) => [d.stageId, d.extensionId]));
  const mixed = new Set([...globalStages].map((s) => extensionOf.get(s)).filter(Boolean));
  const owners = new Set([...perImageStages].map((s) => extensionOf.get(s)).filter((o) => o && !mixed.has(o)));
  const stages = [...perImageStages];
  const globals = [...globalStages];
  return (k) => !globalKeys.has(k) && !globals.some((s) => k.startsWith(`${s}.`)) && (keys.has(k)
    || stages.some((s) => k.startsWith(`${s}.`))
    || [...owners].some((o) => ownedBy(k, o)));
}
