// src/recipe.js
var deepClone = (v) => v === void 0 ? v : JSON.parse(JSON.stringify(v));
var LENS_CORRECTION_ID = "com.safelight.lens-correction";
var GROUPS = [
  { key: "basic", label: "Basic tone", keys: ["exposure", "contrast", "highlights", "highlightDetail", "shadows", "shadowDetail", "whites", "blacks", "texture", "clarity", "dehaze", "vibrance", "saturation"] },
  { key: "wb", label: "White balance", keys: ["temperature", "tint"] },
  { key: "curve", label: "Tone curve", keys: ["toneCurve"] },
  { key: "hsl", label: "HSL", keys: ["hsl"] },
  { key: "grading", label: "Colour grading", keys: ["colorGrading"] },
  { key: "detail", label: "Detail", keys: ["sharpening", "sharpenRadius", "sharpenDetail", "sharpenMasking", "luminanceNR", "luminanceNRDetail", "luminanceNRContrast", "luminanceNRShadows", "luminanceNRHighlights", "colorNR", "colorNRDetail", "colorNRSmoothness"] },
  { key: "lens", label: "Lens corrections", keys: [], bagOwners: [LENS_CORRECTION_ID] },
  { key: "effects", label: "Effects", keys: ["vignette", "grain"] },
  { key: "displayTransform", label: "Display transform", keys: ["displayTransform"] },
  { key: "geometry", label: "Crop & transform", keys: ["crop", "straighten", "transform", "uprightMode", "guidedLines"], geo: true },
  { key: "masks", label: "Masks", keys: ["masks"], geo: true },
  { key: "retouch", label: "Heal / clone", keys: ["retouch"], geo: true }
];
function mergeRecipe(cur, src, scopeSet, mode, sizeDiffers) {
  let merged;
  let geoSkipped = false;
  if (mode === "replace") {
    merged = deepClone(src);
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
      if (g.geo && sizeDiffers) {
        geoSkipped = true;
        continue;
      }
      for (const k of g.keys) merged[k] = deepClone(src[k]);
    }
  }
  return { merged, geoSkipped };
}
function transformKeys(pipelines, displayTransform) {
  if (!pipelines || typeof pipelines.paramKeys !== "function") return [];
  return pipelines.paramKeys(pipelines.effectiveId(displayTransform ?? null));
}
function transformBagPatch(srcBag, scopeSet, mode, keys) {
  if (!keys || keys.length === 0) return {};
  if (mode !== "replace" && !scopeSet.has("displayTransform")) return {};
  const out = {};
  for (const k of keys) out[k] = deepClone(srcBag?.[k]);
  return out;
}
function ownedBy(key, owner) {
  if (key.length <= owner.length || !key.startsWith(owner)) return false;
  const sep = key[owner.length];
  return sep === "." || sep === ":";
}
var ownEntry = (key, owner) => ownedBy(key, owner) && key[owner.length] === ":";
function recipeBagPatch(srcBag, curBag, scopeSet, mode, { isComputed = () => false, isListed = () => true, isPerImage = () => false, sizeDiffers = false } = {}) {
  const src = srcBag ?? {};
  const replace = mode === "replace";
  const owners = GROUPS.filter((g) => g.bagOwners && (replace || scopeSet.has(g.key))).flatMap((g) => g.bagOwners);
  if (!replace && owners.length === 0) return {};
  const out = {};
  for (const k of /* @__PURE__ */ new Set([...Object.keys(src), ...Object.keys(curBag ?? {})])) {
    if (isComputed(k) || sizeDiffers && isPerImage(k)) continue;
    const owner = owners.find((o) => ownedBy(k, o));
    if (owner ? !ownEntry(k, owner) && !isListed(k) : !replace) continue;
    out[k] = deepClone(src[k]);
  }
  return out;
}
function perImageTest(fields, descriptors) {
  const keys = /* @__PURE__ */ new Set();
  const globalKeys = /* @__PURE__ */ new Set();
  const perImageStages = /* @__PURE__ */ new Set();
  const globalStages = /* @__PURE__ */ new Set();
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
  return (k) => !globalKeys.has(k) && !globals.some((s) => k.startsWith(`${s}.`)) && (keys.has(k) || stages.some((s) => k.startsWith(`${s}.`)) || [...owners].some((o) => ownedBy(k, o)));
}

// src/batch.js
var REL_PARAMS = [
  { key: "exposure", label: "Exposure (EV)", min: -5, max: 5, step: 0.5, def: 0.5 },
  { key: "contrast", label: "Contrast", min: -100, max: 100, step: 5, def: 5 },
  { key: "highlights", label: "Highlights", min: -100, max: 100, step: 5, def: 5 },
  { key: "shadows", label: "Shadows", min: -100, max: 100, step: 5, def: 5 },
  { key: "whites", label: "Whites", min: -100, max: 100, step: 5, def: 5 },
  { key: "blacks", label: "Blacks", min: -100, max: 100, step: 5, def: 5 },
  { key: "vibrance", label: "Vibrance", min: -100, max: 100, step: 5, def: 5 },
  { key: "saturation", label: "Saturation", min: -100, max: 100, step: 5, def: 5 },
  { key: "temperature", label: "Temperature (K)", min: 2e3, max: 5e4, step: 50, def: 100, neutral: 6500 },
  { key: "tint", label: "Tint", min: -150, max: 150, step: 5, def: 5 }
];
var REL_BY_KEY = new Map(REL_PARAMS.map((p) => [p.key, p]));
function nudge(def, value, delta) {
  return Math.min(def.max, Math.max(def.min, (value ?? def.neutral ?? 0) + delta));
}
var amountLimit = (def) => def.max - def.min;
var clampAmount = (def, amount) => Math.min(amountLimit(def), Math.max(0, Number(amount) || 0));
function nudgeLabel(def, before, after) {
  const change = Number((after - (before ?? def.neutral ?? 0)).toFixed(2));
  return `${def.label} ${change > 0 ? "+" : ""}${change}`;
}
var fill = (key, values) => key.replace(/\{(\w+)\}/g, (token, name) => values?.[name] === void 0 ? token : String(values[name]));
async function runTargets(ids, visit, { nameOf = (id) => id, signal, onProgress, t = fill } = {}) {
  let visited = 0;
  const failures = [];
  for (const id of ids) {
    if (signal?.aborted) break;
    try {
      await visit(id);
    } catch (e) {
      failures.push({ filename: nameOf(id), reason: (e instanceof Error ? e.message : String(e)) || t("Unknown error") });
    }
    visited++;
    if (onProgress) onProgress(visited, ids.length);
    await new Promise((r) => setTimeout(r, 0));
  }
  return { done: visited - failures.length, total: ids.length, failures, cancelled: visited < ids.length };
}
function summary(res, t = fill) {
  const { done, total } = res;
  const sentences = [res.cancelled ? t("Cancelled after {done}/{total}.", { done, total }) : t("Done: {done}/{total}.", { done, total })];
  if (res.geoSkipped) sentences.push(t("Geometry skipped on {count} (size differs).", { count: res.geoSkipped }));
  if (res.failures.length) sentences.push(t("{count} failed.", { count: res.failures.length }));
  return sentences.join(" ");
}

// src/confirm.js
var english = (key, values) => fill(values?.count === 1 ? key.replace("{count} photos", "{count} photo") : key, values);
var confirmApply = (ui, count, t = english) => ui.confirmDialog({
  title: t("Apply settings"),
  message: t("Apply settings to {count} photos?", { count }),
  confirmLabel: t("Apply")
});
var confirmReset = (ui, count, t = english) => ui.confirmDialog({
  title: t("Reset edits"),
  message: t("Reset edits on {count} photos? Each photo returns to its original state. You can undo this from its edit history.", { count }),
  confirmLabel: t("Reset"),
  variant: "danger"
});
var confirmAuto = (ui, count, t = english) => ui.confirmDialog({
  title: t("Auto-correct photos"),
  message: t("Auto-correct {count} photos? Each is rendered a few times, so this may take a moment.", { count }),
  confirmLabel: t("Auto-correct")
});

// src/index.jsx
var api = null;
var React = null;
var store = null;
function h(...args) {
  return React.createElement(...args);
}
var dev = () => api.stores.useDevelopStore;
var cat = () => api.stores.useCatalogStore;
var asShotOf = (id) => cat().getState().photos.find((p) => p.id === id)?.exif?.colorTemperature;
var loadEditFull = (id) => dev().getState().loadEdit(id, asShotOf(id));
var DEFAULT_GROUPS = GROUPS.filter((g) => !g.geo).map((g) => g.key);
function settings() {
  const g = (k, f) => api.settings.get(k, f);
  return {
    syncMode: g("syncMode", "merge"),
    geometrySafety: g("geometrySafety", true),
    confirmAbove: g("confirmAbove", 10),
    historyLabel: g("historyLabel", "Batch sync") || "Batch sync",
    rememberGroups: g("rememberGroups", true),
    showRelative: g("showRelative", true)
  };
}
async function forEachTarget(ids, restoreId, fn, { onProgress, signal }) {
  const d = dev();
  const nameOf = (id) => cat().getState().photos.find((p) => p.id === id)?.filename ?? id;
  try {
    return await runTargets(ids, async (id) => {
      await loadEditFull(id);
      await fn(id, d.getState().params);
    }, { nameOf, signal, onProgress, t: api.i18n.t });
  } finally {
    if (restoreId) await loadEditFull(restoreId);
  }
}
async function commitParams(params, label, bagPatch) {
  dev().setState({ params });
  if (bagPatch && Object.keys(bagPatch).length) dev().getState().setDynParams(bagPatch);
  await dev().getState().commitEdit(label);
}
async function applyRecipe({ src, srcBag, srcKeys, srcDims, srcId, label, scopeSet, mode }, run) {
  const s = settings();
  const c = cat().getState();
  const byId = new Map(c.photos.map((p) => [p.id, p]));
  const ids = [...c.selectedIds].filter((id) => id !== srcId && byId.has(id));
  if (!ids.length) return { error: srcId ? api.i18n.t("Select at least one other photo.") : api.i18n.t("No photos selected.") };
  if (mode === "merge" && !scopeSet.size) return { error: api.i18n.t("No groups checked.") };
  if (s.confirmAbove > 0 && ids.length > s.confirmAbove && !await confirmApply(api.ui, ids.length, api.i18n.t)) return null;
  const isComputed = (k) => api.params.get(k)?.computed === true;
  const isListed = (k) => api.params.get(k) != null;
  const isPerImage = perImageTest(api.presets.fields(src, srcBag ?? {}), api.params.list());
  let geoSkipped = 0;
  const restoreId = c.activePhotoId || dev().getState().photoId;
  const res = await forEachTarget(ids, restoreId, async (id, cur) => {
    const photo = byId.get(id);
    const sizeDiffers = Boolean(s.geometrySafety && srcDims && photo && (photo.width !== srcDims.width || photo.height !== srcDims.height));
    const { merged, geoSkipped: gs } = mergeRecipe(cur, src, scopeSet, mode, sizeDiffers);
    if (gs) geoSkipped++;
    const bagPatch = {
      ...recipeBagPatch(srcBag, dev().getState().paramBag, scopeSet, mode, { isComputed, isListed, isPerImage, sizeDiffers }),
      ...transformBagPatch(srcBag, scopeSet, mode, srcKeys)
    };
    await commitParams(merged, label, bagPatch);
  }, run);
  return { ...res, geoSkipped };
}
async function runSync(scopeSet, mode, run) {
  const c = cat().getState();
  const sourceId = c.activePhotoId;
  if (!sourceId) return { error: api.i18n.t("No active photo to copy from.") };
  if (dev().getState().photoId !== sourceId) await loadEditFull(sourceId);
  const src = deepClone(dev().getState().params);
  const srcBag = deepClone(dev().getState().paramBag);
  const srcKeys = transformKeys(api.pipelines, src.displayTransform);
  const srcPhoto = c.photos.find((p) => p.id === sourceId);
  return applyRecipe({ src, srcBag, srcKeys, srcDims: srcPhoto, srcId: sourceId, label: settings().historyLabel, scopeSet, mode }, run);
}
async function runPaste(clipboard, scopeSet, mode, run) {
  if (!clipboard) return { error: api.i18n.t("Clipboard is empty \u2014 copy settings first.") };
  const srcDims = clipboard.width && clipboard.height ? { width: clipboard.width, height: clipboard.height } : null;
  return applyRecipe({
    src: clipboard.params,
    srcBag: clipboard.paramBag,
    srcKeys: clipboard.transformKeys,
    srcDims,
    srcId: null,
    label: `${settings().historyLabel} (paste)`,
    scopeSet,
    mode
  }, run);
}
async function runRelative(paramKey, delta, run) {
  const c = cat().getState();
  const ids = [...c.selectedIds];
  if (!ids.length) return { error: api.i18n.t("No photos selected.") };
  if (!delta) return { error: api.i18n.t("Amount is 0.") };
  const def = REL_BY_KEY.get(paramKey);
  const restoreId = c.activePhotoId || dev().getState().photoId;
  return forEachTarget(ids, restoreId, async (id, cur) => {
    const v = nudge(def, cur[paramKey], delta);
    if (v === cur[paramKey]) return;
    await commitParams({ ...cur, [paramKey]: v }, nudgeLabel(def, cur[paramKey], v));
  }, run);
}
async function runReset(run) {
  const c = cat().getState();
  const ids = [...c.selectedIds];
  if (!ids.length) return { error: api.i18n.t("No photos selected.") };
  if (!await confirmReset(api.ui, ids.length, api.i18n.t)) return null;
  const restoreId = c.activePhotoId || dev().getState().photoId;
  return forEachTarget(ids, restoreId, async () => {
    await dev().getState().reset();
  }, run);
}
var autoLabel = (tone, wb) => tone && wb ? "Auto Tone + WB" : tone ? "Auto Tone" : "Auto White Balance";
async function runAuto({ tone, wb }, run) {
  const s = settings();
  const c = cat().getState();
  const ids = [...c.selectedIds];
  if (!ids.length) return { error: api.i18n.t("No photos selected.") };
  if (s.confirmAbove > 0 && ids.length > s.confirmAbove && !await confirmAuto(api.ui, ids.length, api.i18n.t)) return null;
  const label = autoLabel(tone, wb);
  const restoreId = c.activePhotoId || dev().getState().photoId;
  return forEachTarget(ids, restoreId, async (id, cur) => {
    const reached = await api.develop.autoAdjust.forPhoto(id, {
      tone,
      whiteBalance: wb,
      params: cur,
      paramBag: dev().getState().paramBag
    });
    if (!reached) throw new Error(api.i18n.t("Couldn't render the photo to measure it."));
    if (Object.keys(reached).some((k) => reached[k] !== cur[k])) await commitParams({ ...cur, ...reached }, label);
  }, run);
}
function makeStore() {
  const s = settings();
  const savedGroups = s.rememberGroups ? api.settings.get("groups", null) : null;
  const initialScope = new Set(Array.isArray(savedGroups) ? savedGroups : DEFAULT_GROUPS);
  return api.stores.create((set, get) => ({
    clipboard: null,
    // { params, paramBag, transformKeys, sourceName, width, height }
    scope: initialScope,
    mode: s.syncMode === "replace" ? "replace" : "merge",
    busy: false,
    running: null,
    // the running job: "paste", "sync", "autoBoth" …
    progress: null,
    failures: [],
    // { filename, reason } from the last run
    abort: null,
    // the running job's AbortController
    setScope(next) {
      set({ scope: next });
      if (settings().rememberGroups) api.settings.set("groups", [...next]);
    },
    toggleGroup(key) {
      const next = new Set(get().scope);
      next.has(key) ? next.delete(key) : next.add(key);
      get().setScope(next);
    },
    // Lasts the session; Default mode in Preferences only sets where it starts.
    setMode(mode) {
      set({ mode });
    },
    async copy() {
      const c = cat().getState();
      const sourceId = c.activePhotoId;
      if (!sourceId) {
        api.ui.notify({ message: api.i18n.t("No active photo to copy from."), tone: "warning" });
        return;
      }
      const photo = c.photos.find((p) => p.id === sourceId);
      const d = dev();
      const prevId = d.getState().photoId;
      let params, paramBag;
      if (prevId !== sourceId) {
        await loadEditFull(sourceId);
        params = deepClone(d.getState().params);
        paramBag = deepClone(d.getState().paramBag);
        if (prevId) await loadEditFull(prevId);
      } else {
        params = deepClone(d.getState().params);
        paramBag = deepClone(d.getState().paramBag);
      }
      const name = photo ? photo.filename : api.i18n.t("photo");
      set({
        clipboard: {
          params,
          paramBag,
          transformKeys: transformKeys(api.pipelines, params.displayTransform),
          sourceName: name,
          width: photo?.width,
          height: photo?.height
        }
      });
      api.ui.notify({ message: api.i18n.t("Copied settings from {name}.", { name }), tone: "success" });
    },
    // `label` is English, as the history keeps it; the notice shows it translated.
    async _run(running, label, job) {
      if (get().busy) return;
      const t = api.i18n.t;
      const shown = t(label);
      const abort = new AbortController();
      set({ busy: true, running, failures: [], progress: null, abort });
      let notice = null;
      const tell = (next) => {
        if (notice) notice.update(next);
        else notice = api.ui.notify(next);
      };
      try {
        const res = await job({
          onProgress: (done, total) => {
            set({ progress: { done, total } });
            tell({ message: `${shown}\u2026`, progress: total ? done / total : 0 });
          },
          signal: abort.signal
        });
        if (res == null) tell({ message: t("Cancelled."), tone: "info", progress: null });
        else if (res.error) tell({ message: res.error, tone: "warning", progress: null });
        else {
          set({ failures: res.failures });
          const tone = res.failures.length ? "warning" : res.cancelled ? "info" : "success";
          tell({ message: summary(res, t), tone, progress: null });
        }
      } catch (e) {
        tell({ message: t("Error: {message}", { message: e instanceof Error ? e.message : String(e) }), tone: "error", progress: null });
      } finally {
        set({ busy: false, running: null, progress: null, abort: null });
      }
    },
    cancel() {
      get().abort?.abort();
    },
    paste() {
      return get()._run("paste", "Paste", (r) => runPaste(get().clipboard, get().scope, get().mode, r));
    },
    sync() {
      return get()._run("sync", "Sync", (r) => runSync(get().scope, get().mode, r));
    },
    relative(key, delta) {
      return get()._run("relative", "Speed Edit", (r) => runRelative(key, delta, r));
    },
    reset() {
      return get()._run("reset", "Reset", runReset);
    },
    autoTone() {
      return get()._run("autoTone", autoLabel(true, false), (r) => runAuto({ tone: true, wb: false }, r));
    },
    autoWB() {
      return get()._run("autoWB", autoLabel(false, true), (r) => runAuto({ tone: false, wb: true }, r));
    },
    autoBoth() {
      return get()._run("autoBoth", autoLabel(true, true), (r) => runAuto({ tone: true, wb: true }, r));
    }
  }));
}
var S = {
  wrap: { display: "flex", flexDirection: "column" },
  pad: { padding: "10px 12px", display: "flex", flexDirection: "column", gap: "10px" },
  head: { display: "flex", justifyContent: "space-between", gap: "8px", alignItems: "center" },
  clip: { display: "inline-block", maxWidth: "100%", overflow: "hidden" },
  // Two columns while the longest label ("Crop & transform ⚠", about ten
  // ems) and its box fit, one otherwise. The width follows the kit's text size,
  // so Larger text falls to one column before a label clips.
  grid: (textSm) => ({ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(min(100%, calc(${textSm} * 10 + 32px)), 1fr))`, gap: "2px 8px" }),
  cell: { minWidth: 0 },
  label: { minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" },
  count: { flex: "0 0 auto" },
  fill: { flex: "1 0 auto", textAlign: "right" },
  // Equal halves while both labels fit on one line; once either would wrap
  // (Larger text in a narrow dock), each takes a full-width line of its own.
  pair: { flex: "1 1 0", minWidth: "max-content" },
  failures: { display: "flex", flexDirection: "column", gap: "2px", maxHeight: "96px", overflowY: "auto" }
};
function BatchPanel() {
  const ui = api.ui;
  const Panel = api.components.Panel;
  const { useState, useEffect } = React;
  const t = api.i18n.useT();
  const selectedIds = cat()((s2) => s2.selectedIds);
  const photos = cat()((s2) => s2.photos);
  const activeId = cat()((s2) => s2.activePhotoId);
  const clipboard = store((s2) => s2.clipboard);
  const scope = store((s2) => s2.scope);
  const mode = store((s2) => s2.mode);
  const busy = store((s2) => s2.busy);
  const running = store((s2) => s2.running);
  const progress = store((s2) => s2.progress);
  const failures = store((s2) => s2.failures);
  const st = store.getState();
  const [, setTick] = useState(0);
  useEffect(() => api.settings.onChange(() => setTick((t2) => t2 + 1)), []);
  const s = settings();
  const [relKey, setRelKey] = useState(REL_PARAMS[0].key);
  const relDef = REL_BY_KEY.get(relKey);
  const [relAmount, setRelAmount] = useState(relDef.def);
  const source = photos.find((p) => p.id === activeId);
  const syncTargets = activeId ? [...selectedIds].filter((id) => id !== activeId).length : 0;
  const noGroups = mode === "merge" && scope.size === 0;
  const pct = progress && progress.total ? Math.round(100 * progress.done / progress.total) : 0;
  const progressOf = (job) => running === job && progress ? `${progress.done}/${progress.total}\u2026` : null;
  const relLimit = amountLimit(relDef);
  const speedEdit = (sign) => {
    if (!busy && selectedIds.size) st.relative(relKey, sign * clampAmount(relDef, relAmount));
  };
  const count = selectedIds.size;
  return /* @__PURE__ */ h("div", { style: S.wrap }, /* @__PURE__ */ h("div", { style: S.pad }, /* @__PURE__ */ h("div", { style: S.head }, /* @__PURE__ */ h(ui.Text, { tone: "secondary", truncate: true, title: source ? source.filename : "" }, t("Source: {name}", { name: source ? source.filename : "\u2014" })), /* @__PURE__ */ h("span", { style: S.count }, /* @__PURE__ */ h(ui.Text, { tone: "secondary", truncate: true }, t("{count} selected", { count })))), clipboard && /* @__PURE__ */ h("span", { title: t("Clipboard: {name}", { name: clipboard.sourceName }), style: S.clip }, /* @__PURE__ */ h(ui.Badge, null, t("Copied from {name}", { name: clipboard.sourceName })))), /* @__PURE__ */ h(Panel, { id: "Copy / Paste & Sync", title: t("Copy / Paste & Sync") }, /* @__PURE__ */ h(ui.Stack, { gap: 8 }, /* @__PURE__ */ h(ui.Row, { gap: 6, align: "stretch" }, /* @__PURE__ */ h(ui.Button, { full: true, disabled: busy || !activeId, onClick: () => st.copy(), title: t("Copy the active photo's settings") }, t("Copy")), /* @__PURE__ */ h(
    ui.Button,
    {
      full: true,
      variant: "primary",
      disabled: busy || !clipboard || !selectedIds.size || noGroups,
      onClick: () => st.paste(),
      title: t("Paste clipboard to selected photos")
    },
    progressOf("paste") ?? t("Paste")
  )), /* @__PURE__ */ h(
    ui.Button,
    {
      full: true,
      disabled: busy || !syncTargets || noGroups,
      onClick: () => st.sync(),
      title: t("Copy the active photo to the other selected photos (Ctrl+Shift+S)")
    },
    /* @__PURE__ */ h("span", { style: S.label }, progressOf("sync") ? t("Syncing {progress}", { progress: progressOf("sync") }) : t("Sync to {count} photos", { count: syncTargets }))
  ), /* @__PURE__ */ h(
    ui.SegmentedControl,
    {
      value: mode,
      onChange: (m) => st.setMode(m),
      options: [
        { value: "merge", label: t("Merge"), title: t("Apply only the checked groups") },
        { value: "replace", label: t("Replace"), title: t("Copy the entire edit recipe") }
      ]
    }
  ), /* @__PURE__ */ h(ui.Section, { title: t("Scope") }, /* @__PURE__ */ h("div", { style: S.grid(ui.tokens.textSm) }, GROUPS.map((g) => /* @__PURE__ */ h("div", { key: g.key, style: S.cell }, /* @__PURE__ */ h(
    ui.Checkbox,
    {
      checked: scope.has(g.key),
      onChange: () => st.toggleGroup(g.key),
      disabled: mode === "replace",
      title: g.geo ? t("{group}: depends on the photo's size (see Geometry safety in Preferences)", { group: t(g.label) }) : t(g.label),
      label: /* @__PURE__ */ h(ui.Text, { tone: "secondary", truncate: true }, t(g.label), g.geo ? " \u26A0" : "")
    }
  )))), /* @__PURE__ */ h(ui.Row, { gap: 6, wrap: true, justify: "flex-end" }, /* @__PURE__ */ h(ui.Button, { variant: "ghost", size: "sm", disabled: mode === "replace", onClick: () => st.setScope(new Set(GROUPS.map((g) => g.key))) }, t("All")), /* @__PURE__ */ h(ui.Button, { variant: "ghost", size: "sm", disabled: mode === "replace", onClick: () => st.setScope(/* @__PURE__ */ new Set()) }, t("None")), /* @__PURE__ */ h(ui.Button, { variant: "ghost", size: "sm", disabled: mode === "replace", onClick: () => st.setScope(new Set(DEFAULT_GROUPS)) }, t("Default")))))), s.showRelative && /* @__PURE__ */ h(Panel, { id: "Speed Edit", title: t("Speed Edit"), defaultOpen: false }, /* @__PURE__ */ h(ui.Stack, { gap: 8 }, /* @__PURE__ */ h(
    ui.Select,
    {
      ariaLabel: t("Speed Edit setting"),
      value: relKey,
      onChange: (v) => {
        setRelKey(v);
        setRelAmount(REL_BY_KEY.get(v).def);
      },
      options: REL_PARAMS.map((p) => ({ value: p.key, label: t(p.label) }))
    }
  ), /* @__PURE__ */ h(ui.Row, { gap: 6, wrap: true }, /* @__PURE__ */ h(ui.Button, { disabled: busy || !selectedIds.size, onClick: () => speedEdit(-1), "aria-label": t("Subtract"), title: t("Subtract from {count} selected", { count }) }, "\u2212"), /* @__PURE__ */ h(
    ui.NumberInput,
    {
      "aria-label": t("Amount"),
      value: relAmount,
      onChange: (v) => setRelAmount(clampAmount(relDef, v)),
      step: relDef.step,
      min: 0,
      max: relLimit,
      width: "64px"
    }
  ), /* @__PURE__ */ h(ui.Button, { disabled: busy || !selectedIds.size, onClick: () => speedEdit(1), "aria-label": t("Add"), title: t("Add to {count} selected", { count }) }, "+"), /* @__PURE__ */ h("span", { style: S.fill, title: t("Applies to {count} selected photos", { count }) }, /* @__PURE__ */ h(ui.Text, { tone: "secondary" }, t("\u2192 {count} photos", { count })))))), /* @__PURE__ */ h(Panel, { id: "Auto", title: t("Auto"), defaultOpen: false }, /* @__PURE__ */ h(ui.Stack, { gap: 8 }, /* @__PURE__ */ h(ui.Row, { gap: 6, align: "stretch", wrap: true }, /* @__PURE__ */ h(ui.Button, { style: S.pair, disabled: busy || !selectedIds.size, onClick: () => st.autoTone(), title: t("Auto-correct tone on every selected photo") }, t("Auto Tone")), /* @__PURE__ */ h(ui.Button, { style: S.pair, disabled: busy || !selectedIds.size, onClick: () => st.autoWB(), title: t("Auto white balance on every selected photo") }, t("Auto WB"))), /* @__PURE__ */ h(
    ui.Button,
    {
      full: true,
      variant: "primary",
      disabled: busy || !selectedIds.size,
      onClick: () => st.autoBoth(),
      title: t("Auto tone + white balance on the {count} selected photos", { count })
    },
    /* @__PURE__ */ h("span", { style: S.label }, progressOf("autoBoth") ? t("Auto {progress}", { progress: progressOf("autoBoth") }) : t(autoLabel(true, true)))
  ))), /* @__PURE__ */ h(Panel, { id: "Reset", title: t("Reset"), defaultOpen: false }, /* @__PURE__ */ h(ui.Button, { full: true, disabled: busy || !selectedIds.size, onClick: () => st.reset() }, t("Reset {count} selected", { count }))), (busy && progress || failures.length > 0) && /* @__PURE__ */ h("div", { style: S.pad }, busy && progress && /* @__PURE__ */ h(ui.Row, { gap: 6 }, /* @__PURE__ */ h("div", { style: { flex: 1 } }, /* @__PURE__ */ h(ui.ProgressBar, { value: pct / 100 })), /* @__PURE__ */ h(ui.Button, { variant: "ghost", size: "sm", onClick: () => st.cancel(), title: t("Stop after the photo in progress") }, t("Cancel"))), failures.length > 0 && /* @__PURE__ */ h("div", { style: S.failures }, failures.map((f, i) => /* @__PURE__ */ h(ui.Text, { key: i, tone: "secondary", truncate: true, title: t("{filename}: {reason}", f) }, t("{filename}: {reason}", f))))));
}
function activate(_api) {
  api = _api;
  React = api.react;
  store = makeStore();
  api.settings.onChange((key, value) => {
    if (key === "syncMode" && store.getState().mode !== value) {
      store.setState({ mode: value === "replace" ? "replace" : "merge" });
    }
  });
  api.registerPanel({
    id: "batch-tools.panel",
    title: "Batch",
    component: BatchPanel,
    defaultDock: { module: "library", direction: "right", order: 2, width: 280, height: 360 }
  });
  api.registerKeybinding({ id: "batch-tools.copy", label: "Batch: Copy settings", category: "Develop", defaultCombo: "", handler: () => store.getState().copy() });
  api.registerKeybinding({ id: "batch-tools.paste", label: "Batch: Paste settings", category: "Develop", defaultCombo: "", handler: () => store.getState().paste() });
  api.registerKeybinding({ id: "batch-tools.sync", label: "Batch: Sync settings", category: "Develop", defaultCombo: "Ctrl+Shift+S", handler: () => store.getState().sync() });
  api.registerSettings({
    title: "Batch Tools",
    fields: [
      {
        key: "syncMode",
        label: "Default mode",
        type: "select",
        default: "merge",
        hint: "Merge applies only the checked scope groups; replace copies the source's entire edit recipe. Also switchable live in the panel.",
        options: [
          { value: "merge", label: "Merge \u2014 only checked groups" },
          { value: "replace", label: "Replace \u2014 entire edit recipe" }
        ]
      },
      {
        key: "geometrySafety",
        label: "Geometry safety",
        type: "boolean",
        default: true,
        hint: "Skip crop, transform, masks and heal/clone on photos whose dimensions differ from the source. In Replace, those photos also keep their own settings for extension tools tied to one photo's framing."
      },
      {
        key: "confirmAbove",
        label: "Confirm when applying to more than",
        type: "number",
        default: 10,
        min: 0,
        max: 500,
        step: 1,
        hint: "0 disables the confirmation prompt."
      },
      {
        key: "historyLabel",
        label: "History label",
        type: "string",
        default: "Batch sync",
        placeholder: "Batch sync",
        hint: "Names the history step Sync and Paste add to each photo. Auto, Speed Edit and Reset name their steps for what they did."
      },
      {
        key: "rememberGroups",
        label: "Remember scope selection",
        type: "boolean",
        default: true
      },
      {
        key: "showRelative",
        label: "Show Speed Edit",
        type: "boolean",
        default: true
      }
    ]
  });
}
function deactivate() {
  api = null;
  React = null;
  store = null;
}
export {
  activate,
  deactivate
};
