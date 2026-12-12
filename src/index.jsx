// Safelight Batch Tools — copy/paste an adjustments clipboard, selective sync,
// batch auto, speed-edit nudges and bulk reset.
//
// Built with esbuild (`npm run build`); JSX compiles to h(...) calls. React
// comes from api.react at activate time — never bundle your own copy.

import { GROUPS, deepClone, mergeRecipe, perImageTest, recipeBagPatch, transformBagPatch, transformKeys } from "./recipe.js";
import { confirmApply, confirmAuto, confirmReset } from "./confirm.js";
import { REL_BY_KEY, REL_PARAMS, amountLimit, clampAmount, nudge, nudgeLabel, runTargets, summary } from "./batch.js";

let api = null;
let React = null;
let store = null; // shared zustand store (clipboard + scope + mode + run state)

/** JSX factory (esbuild --jsx-factory=h). */
function h(...args) {
  return React.createElement(...args);
}

const dev = () => api.stores.useDevelopStore;
const cat = () => api.stores.useCatalogStore;

// A photo's as-shot WB (from EXIF). loadEdit needs it as its second argument:
// omitting it makes the store assume 6500 K, which (a) skews Auto WB and (b)
// — because commitEdit regenerates the grid thumbnail against the stored
// as-shot — renders edited thumbnails warm/yellow even though Develop (which
// passes the real as-shot) looks correct. Mirrors DevelopView's loadEdit call.
const asShotOf = (id) => cat().getState().photos.find((p) => p.id === id)?.exif?.colorTemperature;
const loadEditFull = (id) => dev().getState().loadEdit(id, asShotOf(id));

// Scope checked by default: every group that doesn't depend on pixel geometry.
const DEFAULT_GROUPS = GROUPS.filter((g) => !g.geo).map((g) => g.key);

// ── Settings (Preferences ▸ Extensions ▸ Batch Tools) ───────────────────────
function settings() {
  const g = (k, f) => api.settings.get(k, f);
  return {
    syncMode: g("syncMode", "merge"),
    geometrySafety: g("geometrySafety", true),
    confirmAbove: g("confirmAbove", 10),
    historyLabel: g("historyLabel", "Batch sync") || "Batch sync",
    rememberGroups: g("rememberGroups", true),
    showRelative: g("showRelative", true),
  };
}

// ── Batch engine ─────────────────────────────────────────────────────────────
// Visits each target through the develop store (loadEdit → mutate →
// commitEdit), so every photo gets a proper, individually undoable history
// entry and persistence for free. Restores the original session afterwards.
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

// `bagPatch` merges over the loaded target's bag, so its other entries survive.
async function commitParams(params, label, bagPatch) {
  dev().setState({ params });
  if (bagPatch && Object.keys(bagPatch).length) dev().getState().setDynParams(bagPatch);
  await dev().getState().commitEdit(label);
}

/**
 * Apply a source recipe to the selected photos.
 * `srcId` is excluded from the targets when present (Sync excludes its source;
 * Paste passes null so every selected photo receives the clipboard).
 * `srcBag` + `srcKeys` carry the Display transform's settings with its pick.
 */
async function applyRecipe({ src, srcBag, srcKeys, srcDims, srcId, label, scopeSet, mode }, run) {
  const s = settings();
  const c = cat().getState();
  const byId = new Map(c.photos.map((p) => [p.id, p]));
  const ids = [...c.selectedIds].filter((id) => id !== srcId && byId.has(id));
  if (!ids.length) return { error: srcId ? api.i18n.t("Select at least one other photo.") : api.i18n.t("No photos selected.") };
  if (mode === "merge" && !scopeSet.size) return { error: api.i18n.t("No groups checked.") };
  if (s.confirmAbove > 0 && ids.length > s.confirmAbove &&
      !(await confirmApply(api.ui, ids.length, api.i18n.t))) return null;

  const isComputed = (k) => api.params.get(k)?.computed === true;
  const isListed = (k) => api.params.get(k) != null;
  const isPerImage = perImageTest(api.presets.fields(src, srcBag ?? {}), api.params.list());
  let geoSkipped = 0;
  const restoreId = c.activePhotoId || dev().getState().photoId;
  const res = await forEachTarget(ids, restoreId, async (id, cur) => {
    const photo = byId.get(id);
    const sizeDiffers = Boolean(s.geometrySafety && srcDims && photo &&
      (photo.width !== srcDims.width || photo.height !== srcDims.height));
    const { merged, geoSkipped: gs } = mergeRecipe(cur, src, scopeSet, mode, sizeDiffers);
    if (gs) geoSkipped++;
    const bagPatch = {
      ...recipeBagPatch(srcBag, dev().getState().paramBag, scopeSet, mode, { isComputed, isListed, isPerImage, sizeDiffers }),
      ...transformBagPatch(srcBag, scopeSet, mode, srcKeys),
    };
    await commitParams(merged, label, bagPatch);
  }, run);

  return { ...res, geoSkipped };
}

/** Sync: copy the active photo's live settings to the other selected photos. */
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

/** Paste: apply the stored clipboard recipe to every selected photo. */
async function runPaste(clipboard, scopeSet, mode, run) {
  if (!clipboard) return { error: api.i18n.t("Clipboard is empty — copy settings first.") };
  const srcDims = clipboard.width && clipboard.height
    ? { width: clipboard.width, height: clipboard.height } : null;
  return applyRecipe({
    src: clipboard.params, srcBag: clipboard.paramBag, srcKeys: clipboard.transformKeys, srcDims, srcId: null,
    label: `${settings().historyLabel} (paste)`, scopeSet, mode,
  }, run);
}

/** Add a clamped delta to one param on every selected photo. */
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

/** Reset every selected photo to its original state (undoable per photo). */
async function runReset(run) {
  const c = cat().getState();
  const ids = [...c.selectedIds];
  if (!ids.length) return { error: api.i18n.t("No photos selected.") };
  if (!(await confirmReset(api.ui, ids.length, api.i18n.t))) return null;
  const restoreId = c.activePhotoId || dev().getState().photoId;
  return forEachTarget(ids, restoreId, async () => {
    await dev().getState().reset();
  }, run);
}

// ── Auto tone / white balance ────────────────────────────────────────────────
const autoLabel = (tone, wb) => (tone && wb ? "Auto Tone + WB" : tone ? "Auto Tone" : "Auto White Balance");

/** Auto-correct tone and/or white balance on every selected photo with the
 *  app's own per-photo auto adjust, committing only what it changes. */
async function runAuto({ tone, wb }, run) {
  const s = settings();
  const c = cat().getState();
  const ids = [...c.selectedIds];
  if (!ids.length) return { error: api.i18n.t("No photos selected.") };
  if (s.confirmAbove > 0 && ids.length > s.confirmAbove &&
      !(await confirmAuto(api.ui, ids.length, api.i18n.t))) return null;

  const label = autoLabel(tone, wb);
  const restoreId = c.activePhotoId || dev().getState().photoId;

  return forEachTarget(ids, restoreId, async (id, cur) => {
    const reached = await api.develop.autoAdjust.forPhoto(id, {
      tone, whiteBalance: wb, params: cur, paramBag: dev().getState().paramBag,
    });
    if (!reached) throw new Error(api.i18n.t("Couldn't render the photo to measure it."));
    if (Object.keys(reached).some((k) => reached[k] !== cur[k])) await commitParams({ ...cur, ...reached }, label);
  }, run);
}

// ── Shared store ─────────────────────────────────────────────────────────────
// One source of truth for the adjustments clipboard, the sync/paste scope, the
// merge/replace mode and the run state. Both the panel and the global keyboard
// shortcuts drive it, so they always agree — and the clipboard survives
// switching the active photo (the whole point of copy/paste).
function makeStore() {
  const s = settings();
  const savedGroups = s.rememberGroups ? api.settings.get("groups", null) : null;
  const initialScope = new Set(Array.isArray(savedGroups) ? savedGroups : DEFAULT_GROUPS);

  return api.stores.create((set, get) => ({
    clipboard: null, // { params, paramBag, transformKeys, sourceName, width, height }
    scope: initialScope,
    mode: s.syncMode === "replace" ? "replace" : "merge",
    busy: false,
    running: null, // the running job: "paste", "sync", "autoBoth" …
    progress: null,
    failures: [], // { filename, reason } from the last run
    abort: null, // the running job's AbortController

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
      if (!sourceId) { api.ui.notify({ message: api.i18n.t("No active photo to copy from."), tone: "warning" }); return; }
      const photo = c.photos.find((p) => p.id === sourceId);
      const d = dev();
      const prevId = d.getState().photoId;
      let params, paramBag;
      if (prevId !== sourceId) {
        await loadEditFull(sourceId);
        params = deepClone(d.getState().params);
        paramBag = deepClone(d.getState().paramBag);
        if (prevId) await loadEditFull(prevId); // restore session
      } else {
        params = deepClone(d.getState().params);
        paramBag = deepClone(d.getState().paramBag);
      }
      const name = photo ? photo.filename : api.i18n.t("photo");
      set({
        clipboard: {
          params, paramBag, transformKeys: transformKeys(api.pipelines, params.displayTransform),
          sourceName: name, width: photo?.width, height: photo?.height,
        },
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
      const tell = (next) => { if (notice) notice.update(next); else notice = api.ui.notify(next); };
      try {
        const res = await job({
          onProgress: (done, total) => {
            set({ progress: { done, total } });
            tell({ message: `${shown}…`, progress: total ? done / total : 0 });
          },
          signal: abort.signal,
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
    cancel() { get().abort?.abort(); },

    paste() { return get()._run("paste", "Paste", (r) => runPaste(get().clipboard, get().scope, get().mode, r)); },
    sync()  { return get()._run("sync", "Sync", (r) => runSync(get().scope, get().mode, r)); },
    relative(key, delta) { return get()._run("relative", "Speed Edit", (r) => runRelative(key, delta, r)); },
    reset() { return get()._run("reset", "Reset", runReset); },
    autoTone() { return get()._run("autoTone", autoLabel(true, false), (r) => runAuto({ tone: true, wb: false }, r)); },
    autoWB()   { return get()._run("autoWB", autoLabel(false, true), (r) => runAuto({ tone: false, wb: true }, r)); },
    autoBoth() { return get()._run("autoBoth", autoLabel(true, true), (r) => runAuto({ tone: true, wb: true }, r)); },
  }));
}

// ── UI ───────────────────────────────────────────────────────────────────────
// Controls, sections and text come from the core kit (`api.ui`,
// `api.components`). The inline styles cover only layout the kit doesn't (the
// scope checkbox grid, the failure list), since an extension's own Tailwind
// classes aren't compiled.
const S = {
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
  failures: { display: "flex", flexDirection: "column", gap: "2px", maxHeight: "96px", overflowY: "auto" },
};

function BatchPanel() {
  const ui = api.ui;
  const Panel = api.components.Panel;
  const { useState, useEffect } = React;
  const t = api.i18n.useT();
  const selectedIds = cat()((s) => s.selectedIds);
  const photos = cat()((s) => s.photos);
  const activeId = cat()((s) => s.activePhotoId);

  const clipboard = store((s) => s.clipboard);
  const scope = store((s) => s.scope);
  const mode = store((s) => s.mode);
  const busy = store((s) => s.busy);
  const running = store((s) => s.running);
  const progress = store((s) => s.progress);
  const failures = store((s) => s.failures);
  const st = store.getState();

  // Re-render when extension settings change (any window).
  const [, setTick] = useState(0);
  useEffect(() => api.settings.onChange(() => setTick((t) => t + 1)), []);
  const s = settings();

  const [relKey, setRelKey] = useState(REL_PARAMS[0].key);
  const relDef = REL_BY_KEY.get(relKey);
  const [relAmount, setRelAmount] = useState(relDef.def);

  const source = photos.find((p) => p.id === activeId);
  const syncTargets = activeId ? [...selectedIds].filter((id) => id !== activeId).length : 0;
  const noGroups = mode === "merge" && scope.size === 0;
  const pct = progress && progress.total ? Math.round((100 * progress.done) / progress.total) : 0;

  const progressOf = (job) => (running === job && progress ? `${progress.done}/${progress.total}…` : null);
  const relLimit = amountLimit(relDef);
  const speedEdit = (sign) => {
    if (!busy && selectedIds.size) st.relative(relKey, sign * clampAmount(relDef, relAmount));
  };
  const count = selectedIds.size;

  return (
    <div style={S.wrap}>
      <div style={S.pad}>
        <div style={S.head}>
          <ui.Text tone="secondary" truncate title={source ? source.filename : ""}>
            {t("Source: {name}", { name: source ? source.filename : "—" })}
          </ui.Text>
          <span style={S.count}><ui.Text tone="secondary" truncate>{t("{count} selected", { count })}</ui.Text></span>
        </div>
        {clipboard && (
          <span title={t("Clipboard: {name}", { name: clipboard.sourceName })} style={S.clip}>
            <ui.Badge>{t("Copied from {name}", { name: clipboard.sourceName })}</ui.Badge>
          </span>
        )}
      </div>

      <Panel id="Copy / Paste & Sync" title={t("Copy / Paste & Sync")}>
        <ui.Stack gap={8}>
          <ui.Row gap={6} align="stretch">
            <ui.Button full disabled={busy || !activeId} onClick={() => st.copy()} title={t("Copy the active photo's settings")}>{t("Copy")}</ui.Button>
            <ui.Button full variant="primary" disabled={busy || !clipboard || !selectedIds.size || noGroups}
                 onClick={() => st.paste()} title={t("Paste clipboard to selected photos")}>
              {progressOf("paste") ?? t("Paste")}
            </ui.Button>
          </ui.Row>
          <ui.Button full disabled={busy || !syncTargets || noGroups} onClick={() => st.sync()}
               title={t("Copy the active photo to the other selected photos (Ctrl+Shift+S)")}>
            <span style={S.label}>{progressOf("sync") ? t("Syncing {progress}", { progress: progressOf("sync") }) : t("Sync to {count} photos", { count: syncTargets })}</span>
          </ui.Button>

          <ui.SegmentedControl
            value={mode}
            onChange={(m) => st.setMode(m)}
            options={[
              { value: "merge", label: t("Merge"), title: t("Apply only the checked groups") },
              { value: "replace", label: t("Replace"), title: t("Copy the entire edit recipe") },
            ]}
          />

          <ui.Section title={t("Scope")}>
            <div style={S.grid(ui.tokens.textSm)}>
              {GROUPS.map((g) => (
                <div key={g.key} style={S.cell}>
                  <ui.Checkbox
                    checked={scope.has(g.key)}
                    onChange={() => st.toggleGroup(g.key)}
                    disabled={mode === "replace"}
                    title={g.geo ? t("{group}: depends on the photo's size (see Geometry safety in Preferences)", { group: t(g.label) }) : t(g.label)}
                    label={<ui.Text tone="secondary" truncate>{t(g.label)}{g.geo ? " ⚠" : ""}</ui.Text>}
                  />
                </div>
              ))}
            </div>
            <ui.Row gap={6} wrap justify="flex-end">
              <ui.Button variant="ghost" size="sm" disabled={mode === "replace"} onClick={() => st.setScope(new Set(GROUPS.map((g) => g.key)))}>{t("All")}</ui.Button>
              <ui.Button variant="ghost" size="sm" disabled={mode === "replace"} onClick={() => st.setScope(new Set())}>{t("None")}</ui.Button>
              <ui.Button variant="ghost" size="sm" disabled={mode === "replace"} onClick={() => st.setScope(new Set(DEFAULT_GROUPS))}>{t("Default")}</ui.Button>
            </ui.Row>
          </ui.Section>
        </ui.Stack>
      </Panel>

      {s.showRelative && (
        <Panel id="Speed Edit" title={t("Speed Edit")} defaultOpen={false}>
          <ui.Stack gap={8}>
            <ui.Select
              ariaLabel={t("Speed Edit setting")}
              value={relKey}
              onChange={(v) => { setRelKey(v); setRelAmount(REL_BY_KEY.get(v).def); }}
              options={REL_PARAMS.map((p) => ({ value: p.key, label: t(p.label) }))}
            />
            <ui.Row gap={6} wrap>
              <ui.Button disabled={busy || !selectedIds.size} onClick={() => speedEdit(-1)} aria-label={t("Subtract")} title={t("Subtract from {count} selected", { count })}>−</ui.Button>
              <ui.NumberInput
                aria-label={t("Amount")}
                value={relAmount}
                onChange={(v) => setRelAmount(clampAmount(relDef, v))}
                step={relDef.step}
                min={0}
                max={relLimit}
                width="64px"
              />
              <ui.Button disabled={busy || !selectedIds.size} onClick={() => speedEdit(1)} aria-label={t("Add")} title={t("Add to {count} selected", { count })}>+</ui.Button>
              <span style={S.fill} title={t("Applies to {count} selected photos", { count })}>
                <ui.Text tone="secondary">{t("→ {count} photos", { count })}</ui.Text>
              </span>
            </ui.Row>
          </ui.Stack>
        </Panel>
      )}

      <Panel id="Auto" title={t("Auto")} defaultOpen={false}>
        <ui.Stack gap={8}>
          <ui.Row gap={6} align="stretch" wrap>
            <ui.Button style={S.pair} disabled={busy || !selectedIds.size} onClick={() => st.autoTone()} title={t("Auto-correct tone on every selected photo")}>{t("Auto Tone")}</ui.Button>
            <ui.Button style={S.pair} disabled={busy || !selectedIds.size} onClick={() => st.autoWB()} title={t("Auto white balance on every selected photo")}>{t("Auto WB")}</ui.Button>
          </ui.Row>
          <ui.Button full variant="primary" disabled={busy || !selectedIds.size} onClick={() => st.autoBoth()}
               title={t("Auto tone + white balance on the {count} selected photos", { count })}>
            <span style={S.label}>{progressOf("autoBoth") ? t("Auto {progress}", { progress: progressOf("autoBoth") }) : t(autoLabel(true, true))}</span>
          </ui.Button>
        </ui.Stack>
      </Panel>

      <Panel id="Reset" title={t("Reset")} defaultOpen={false}>
        <ui.Button full disabled={busy || !selectedIds.size} onClick={() => st.reset()}>
          {t("Reset {count} selected", { count })}
        </ui.Button>
      </Panel>

      {((busy && progress) || failures.length > 0) && (
        <div style={S.pad}>
          {busy && progress && (
            <ui.Row gap={6}>
              <div style={{ flex: 1 }}><ui.ProgressBar value={pct / 100} /></div>
              <ui.Button variant="ghost" size="sm" onClick={() => st.cancel()} title={t("Stop after the photo in progress")}>{t("Cancel")}</ui.Button>
            </ui.Row>
          )}
          {failures.length > 0 && (
            <div style={S.failures}>
              {failures.map((f, i) => (
                <ui.Text key={i} tone="secondary" truncate title={t("{filename}: {reason}", f)}>{t("{filename}: {reason}", f)}</ui.Text>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Activation ───────────────────────────────────────────────────────────────
export function activate(_api) {
  api = _api;
  React = api.react;
  store = makeStore();

  // Keep the visible mode in sync if Default mode is changed in Preferences.
  api.settings.onChange((key, value) => {
    if (key === "syncMode" && store.getState().mode !== value) {
      store.setState({ mode: value === "replace" ? "replace" : "merge" });
    }
  });

  api.registerPanel({
    id: "batch-tools.panel",
    title: "Batch",
    component: BatchPanel,
    defaultDock: { module: "library", direction: "right", order: 2, width: 280, height: 360 },
  });

  api.registerKeybinding({ id: "batch-tools.copy",  label: "Batch: Copy settings",  category: "Develop", defaultCombo: "", handler: () => store.getState().copy() });
  api.registerKeybinding({ id: "batch-tools.paste", label: "Batch: Paste settings", category: "Develop", defaultCombo: "", handler: () => store.getState().paste() });
  api.registerKeybinding({ id: "batch-tools.sync",  label: "Batch: Sync settings",  category: "Develop", defaultCombo: "Ctrl+Shift+S", handler: () => store.getState().sync() });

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
          { value: "merge", label: "Merge — only checked groups" },
          { value: "replace", label: "Replace — entire edit recipe" },
        ],
      },
      {
        key: "geometrySafety",
        label: "Geometry safety",
        type: "boolean",
        default: true,
        hint: "Skip crop, transform, masks and heal/clone on photos whose dimensions differ from the source. In Replace, those photos also keep their own settings for extension tools tied to one photo's framing.",
      },
      {
        key: "confirmAbove",
        label: "Confirm when applying to more than",
        type: "number",
        default: 10,
        min: 0,
        max: 500,
        step: 1,
        hint: "0 disables the confirmation prompt.",
      },
      {
        key: "historyLabel",
        label: "History label",
        type: "string",
        default: "Batch sync",
        placeholder: "Batch sync",
        hint: "Names the history step Sync and Paste add to each photo. Auto, Speed Edit and Reset name their steps for what they did.",
      },
      {
        key: "rememberGroups",
        label: "Remember scope selection",
        type: "boolean",
        default: true,
      },
      {
        key: "showRelative",
        label: "Show Speed Edit",
        type: "boolean",
        default: true,
      },
    ],
  });
}

export function deactivate() {
  api = null;
  React = null;
  store = null;
}
