// Batch Tools in the interface's language (Safelight 3.2.11, #326). Its text is
// keyed by the English: the panel, its notices and its confirmations read it
// through api.i18n, and what it registers (the panel's title, its shortcuts,
// Preferences ▸ Batch Tools) Safelight translates under the same keys. Every
// locale file translates every key the extension shows; en.json holds only the
// English plural forms. History step names stay English: they are saved with
// the edit, and the History label's placeholder is the default step name.

import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { fakeI18n, locale } from "./support/i18n.mjs";

const manifest = JSON.parse(readFileSync(new URL("../safelight.json", import.meta.url), "utf8"));
const TRANSLATIONS = manifest.languages.available.filter((code) => code !== "en");

const bundled = await build({
  entryPoints: [fileURLToPath(new URL("../src/index.jsx", import.meta.url))],
  bundle: true,
  write: false,
  format: "esm",
  jsxFactory: "h",
  jsxFragment: "React.Fragment",
});
const source = bundled.outputFiles[0].text;
const ext = await import(`data:text/javascript;base64,${Buffer.from(source).toString("base64")}`);

function fakeStore(init) {
  let state = init;
  const hook = (select) => select(state);
  hook.getState = () => state;
  hook.setState = (patch) => { state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) }; };
  return hook;
}

const marker = (name) => Object.defineProperty(() => null, "name", { value: name });

/** The extension activated on a stand-in app in `language`, drawing its panel
 *  as a tree of recorded elements. */
function rig({ language = "en", settings = {} } = {}) {
  const { i18n, asked } = fakeI18n({ language, messages: locale(language) });
  const ui = Object.fromEntries(
    ["Button", "Row", "Stack", "Section", "Badge", "SegmentedControl", "Select", "NumberInput", "ProgressBar", "Text", "Checkbox"]
      .map((n) => [n, marker(n)]),
  );
  ui.tokens = { textSm: "var(--sl-text-sm)" };
  const notices = [];
  ui.notify = (notice) => {
    const n = { states: [{ ...notice }] };
    notices.push(n);
    return { update: (next) => n.states.push({ ...n.states.at(-1), ...next }), close: () => {} };
  };
  const dialogs = [];
  ui.confirmDialog = async (options) => { dialogs.push(options); return false; };
  const Panel = marker("Panel");
  const created = [];
  const panels = [];
  const keybindings = [];
  const forms = [];
  const commits = [];
  const api = {
    react: {
      Fragment: Symbol("Fragment"),
      createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
      useState: (init) => [typeof init === "function" ? init() : init, () => {}],
      useEffect: () => {},
    },
    ui,
    i18n,
    components: { Panel },
    pipelines: { paramKeys: () => [], effectiveId: () => null },
    settings: { get: (k, fallback) => (k in settings ? settings[k] : fallback), set: () => {}, onChange: () => () => {} },
    params: { get: () => undefined, list: () => [] },
    presets: { fields: () => [] },
    stores: {
      create: (fn) => {
        const hook = fakeStore({});
        hook.setState(fn(hook.setState, hook.getState));
        created.push(hook);
        return hook;
      },
      useCatalogStore: fakeStore({
        photos: [{ id: "a", filename: "A.CR3", width: 6000, height: 4000 }, { id: "b", filename: "B.NEF", width: 6000, height: 4000 }],
        selectedIds: new Set(["a"]),
        activePhotoId: "a",
      }),
      useDevelopStore: fakeStore({
        photoId: "a",
        params: {},
        paramBag: {},
        loadEdit: async (id) => api.stores.useDevelopStore.setState({ photoId: id }),
        setDynParams: () => {},
        commitEdit: async (label) => void commits.push(label),
        reset: async () => {},
      }),
    },
    develop: { autoAdjust: { forPhoto: async () => ({ exposure: 1 }) } },
    registerPanel: (p) => panels.push(p),
    registerKeybinding: (k) => keybindings.push(k),
    registerSettings: (form) => forms.push(form),
  };
  ext.activate(api);
  const store = created[0];
  const panel = () => panels[0].component();
  return { api, asked, store, panel, panels, keybindings, forms, notices, dialogs, commits, Panel, ui };
}

function walk(node, visit) {
  if (Array.isArray(node)) return node.forEach((n) => walk(n, visit));
  if (!node || typeof node !== "object") return;
  visit(node);
  walk(node.props.children, visit);
  for (const [k, v] of Object.entries(node.props)) if (k !== "children" && v && typeof v === "object" && v.type) walk(v, visit);
}
const all = (tree, pred) => { const out = []; walk(tree, (n) => { if (pred(n)) out.push(n); }); return out; };
const text = (node) => {
  if (Array.isArray(node)) return node.map(text).join("");
  if (node == null || node === false || node === true) return "";
  if (typeof node !== "object") return String(node);
  return text(node.props.children);
};

/** Every `t("…")` literal in the source: the text of paths the stand-in doesn't reach. */
function literalKeys() {
  const keys = new Set();
  for (const file of readdirSync(new URL("../src/", import.meta.url)).filter((f) => /\.jsx?$/.test(f))) {
    const code = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    for (const m of code.matchAll(/\bt\(\s*"((?:[^"\\]|\\.)*)"/g)) keys.add(JSON.parse(`"${m[1]}"`));
  }
  return keys;
}

/** Every key Batch Tools shows: what it registers, the source's literals, and
 *  what its panel and every run ask for. */
async function shownKeys() {
  const keys = new Set([manifest.name, ...literalKeys()]);
  const r = rig();
  for (const p of r.panels) keys.add(p.title);
  for (const k of r.keybindings) keys.add(k.label);
  for (const form of r.forms) {
    keys.add(form.title);
    for (const f of form.fields) {
      keys.add(f.label);
      if (f.hint) keys.add(f.hint);
      for (const o of f.options ?? []) keys.add(o.label);
    }
  }
  r.panel();
  r.store.setState({ clipboard: { sourceName: "A.CR3", params: {}, paramBag: {} }, failures: [{ filename: "A.CR3", reason: "x" }] });
  r.panel();
  for (const running of ["paste", "sync", "autoBoth"]) {
    r.store.setState({ busy: true, running, progress: { done: 1, total: 2 } });
    r.panel();
  }
  r.api.stores.useCatalogStore.setState({ selectedIds: new Set() });
  const s = r.store.getState();
  for (const run of [s.paste, s.sync, s.reset, s.autoTone, s.autoWB, s.autoBoth, () => s.relative("exposure", 1)]) {
    r.store.setState({ busy: false });
    await run();
  }
  for (const k of r.asked) keys.add(k);
  return keys;
}

const placeholders = (message) => {
  const texts = typeof message === "string" ? [message] : Object.values(message);
  return [...new Set(texts.flatMap((t) => [...t.matchAll(/\{(\w+)\}/g)].map((m) => m[1])))].sort();
};

test("declares the languages it ships, and needs the Safelight that reads them", () => {
  const files = readdirSync(new URL("../locales/", import.meta.url)).map((f) => f.replace(/\.json$/, "")).sort();
  assert.deepEqual([...manifest.languages.available].sort(), files);
  assert.equal(manifest.minAppVersion, "3.2.11");
});

test("translates every key it shows, in every language, with the same placeholders", async () => {
  const keys = [...(await shownKeys())].sort();
  for (const code of TRANSLATIONS) {
    const table = locale(code);
    assert.deepEqual(keys.filter((k) => !(k in table)), [], `${code} is missing`);
    assert.deepEqual(Object.keys(table).filter((k) => !keys.includes(k)), [], `${code} has unused`);
    for (const k of keys) assert.deepEqual(placeholders(table[k]), placeholders(k), `${code} ${k}`);
  }
  const en = locale("en");
  assert.deepEqual(Object.keys(en).filter((k) => !keys.includes(k)), [], "en has unused");
  for (const [k, message] of Object.entries(en)) {
    assert.equal(typeof message, "object", `en ${k} is a plural message`);
    assert.deepEqual(placeholders(message), placeholders(k), `en ${k}`);
  }
});

test("the panel reads in the language in use, its counts in that language's plural", () => {
  const fr = locale("fr");
  const r = rig({ language: "fr" });
  const tree = r.panel();
  assert.deepEqual(all(tree, (n) => n.type === r.Panel).map((n) => [n.props.id, n.props.title]), [
    ["Copy / Paste & Sync", fr["Copy / Paste & Sync"]],
    ["Speed Edit", fr["Speed Edit"]],
    ["Auto", fr.Auto],
    ["Reset", fr.Reset],
  ]);
  const buttons = all(tree, (n) => n.type === r.ui.Button).map(text);
  assert.ok(buttons.includes("Synchroniser vers 0 photo"), buttons.join(" | "));
  assert.ok(buttons.includes("Réinitialiser 1 photo sélectionnée"), buttons.join(" | "));
  const groups = all(tree, (n) => n.type === r.ui.Checkbox).map((b) => text(b.props.label));
  assert.ok(groups.includes(fr["White balance"]));
  assert.ok(!groups.includes("White balance"));
});

test("a run's notice is in the language in use, and its history step stays English", async () => {
  const r = rig({ language: "de" });
  await r.store.getState().autoTone();
  assert.deepEqual(r.commits, ["Auto Tone"]);
  assert.equal(r.notices.at(-1).states.at(-1).message, "Fertig: 1/1.");
});

test("a confirmation is in the language in use, its count in that language's plural", async () => {
  const r = rig({ language: "zh-Hant", settings: { confirmAbove: 1 } });
  r.api.stores.useCatalogStore.setState({ selectedIds: new Set(["a", "b"]) });
  await r.store.getState().autoTone();
  assert.equal(r.dialogs[0].message, "自動校正 2 張相片？每張都會彩現數次，可能需要一些時間。");
  assert.equal(r.notices.at(-1).states.at(-1).message, "已取消。");
});
