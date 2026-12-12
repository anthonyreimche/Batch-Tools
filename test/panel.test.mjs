import test from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { fakeI18n } from "./support/i18n.mjs";

// The panel is JSX, so it is bundled the way `npm run build` does and driven
// with a React stand-in that records elements instead of rendering them.
const bundled = await build({
  entryPoints: [fileURLToPath(new URL("../src/index.jsx", import.meta.url))],
  bundle: true,
  write: false,
  format: "esm",
  jsxFactory: "h",
  jsxFragment: "React.Fragment",
});
const ext = await import(`data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].text).toString("base64")}`);

function fakeStore(init) {
  let state = init;
  const hook = (select) => select(state);
  hook.getState = () => state;
  hook.setState = (patch) => { state = { ...state, ...(typeof patch === "function" ? patch(state) : patch) }; };
  return hook;
}

const marker = (name) => Object.defineProperty(() => null, "name", { value: name });
const ui = Object.fromEntries(
  ["Button", "Row", "Stack", "Section", "Badge", "SegmentedControl", "Select", "NumberInput", "ProgressBar", "Text", "Checkbox"]
    .map((n) => [n, marker(n)]),
);

ui.tokens = { textSm: "var(--sl-text-sm)" };

const notices = [];
ui.notify = (notice) => {
  const n = { states: [typeof notice === "string" ? { message: notice } : { ...notice }] };
  notices.push(n);
  return { update: (next) => n.states.push({ ...n.states.at(-1), ...next }), close: () => {} };
};
const lastNotice = () => notices.at(-1)?.states.at(-1);

const autoCalls = [];
let autoResult = async () => ({});
const commits = [];
const Panel = marker("Panel");

const panels = [];
const keybindings = [];
const created = [];
const settingsWrites = [];
const bagPatches = [];
const bags = {};
const settingsForms = [];
// useState in call order: an override for a slot replaces its initial value,
// and every setter call is recorded as [slot, value].
const stateOverrides = new Map();
const stateSets = [];
let stateSlot = 0;
const LENS = "com.safelight.lens-correction";
const api = {
  react: {
    Fragment: Symbol("Fragment"),
    createElement: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState: (init) => {
      const slot = stateSlot++;
      const value = stateOverrides.has(slot) ? stateOverrides.get(slot) : typeof init === "function" ? init() : init;
      return [value, (v) => stateSets.push([slot, v])];
    },
    useEffect: () => {},
  },
  ui,
  i18n: fakeI18n().i18n,
  components: { Panel },
  pipelines: { paramKeys: () => [], effectiveId: () => null },
  settings: { get: (_k, fallback) => fallback, set: (k, v) => settingsWrites.push([k, v]), onChange: () => () => {} },
  params: { get: (k) => (k.endsWith(".distModel") ? { computed: true } : undefined), list: () => [] },
  presets: { fields: () => [] },
  stores: {
    create: (fn) => {
      const hook = fakeStore({});
      hook.setState(fn(hook.setState, hook.getState));
      created.push(hook);
      return hook;
    },
    useCatalogStore: fakeStore({
      photos: [{ id: "a", filename: "A.CR3", width: 6000, height: 4000 }],
      selectedIds: new Set(["a"]),
      activePhotoId: "a",
    }),
    useDevelopStore: fakeStore({
      photoId: "a",
      params: {},
      paramBag: { "x.amount": 2 },
      loadEdit: async (id) => api.stores.useDevelopStore.setState({ photoId: id, ...(bags[id] ? { paramBag: bags[id] } : {}) }),
      setDynParams: (patch) => bagPatches.push(patch),
      commitEdit: async (label) => { commits.push({ label, params: api.stores.useDevelopStore.getState().params }); },
    }),
  },
  develop: {
    autoAdjust: {
      forPhoto: async (id, options) => { autoCalls.push([id, options]); return autoResult(id, options); },
    },
  },
  registerPanel: (p) => panels.push(p),
  registerKeybinding: (k) => keybindings.push(k),
  registerSettings: (form) => settingsForms.push(form),
};

ext.activate(api);
const store = created[0];
const renderPanel = panels[0].component;
const BatchPanel = () => { stateSlot = 0; return renderPanel(); };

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

test("Copy and Paste ship unbound, so they don't shadow the app's own Copy/Paste settings keys", () => {
  const byId = Object.fromEntries(keybindings.map((k) => [k.id, k.defaultCombo]));
  assert.equal(byId["batch-tools.copy"], "");
  assert.equal(byId["batch-tools.paste"], "");
  assert.equal(byId["batch-tools.sync"], "Ctrl+Shift+S");
});

test("no button advertises the old Copy/Paste keys", () => {
  const titles = all(BatchPanel(), (n) => typeof n.props.title === "string").map((n) => n.props.title);
  assert.ok(titles.includes("Copy the active photo's settings"));
  assert.ok(titles.includes("Paste clipboard to selected photos"));
  for (const t of titles) assert.doesNotMatch(t, /Ctrl\+Shift\+[CV]/);
});

test("the panel's text stays selectable", () => {
  assert.equal(BatchPanel().props.style.userSelect, undefined);
});

test("sections are the app's collapsible panels; only Copy / Paste & Sync starts open", () => {
  const sections = all(BatchPanel(), (n) => n.type === Panel).map((n) => [n.props.title, n.props.defaultOpen]);
  assert.deepEqual(sections, [
    ["Copy / Paste & Sync", undefined],
    ["Speed Edit", false],
    ["Auto", false],
    ["Reset", false],
  ]);
});

const scopeSection = (tree) => all(tree, (n) => n.type === ui.Section)[0];
const scopeButtons = (tree) => all(scopeSection(tree).props.children, (n) => n.type === ui.Button);

test("the Scope header holds only its title, so it stays one line like every other section header", () => {
  const scope = scopeSection(BatchPanel());
  assert.equal(scope.props.title, "Scope");
  assert.equal(scope.props.right, undefined);
});

test("All / None / Default sit in a wrapping row under the scope groups", () => {
  const scope = scopeSection(BatchPanel());
  const kids = [scope.props.children].flat().filter(Boolean);
  assert.ok(kids[0].props.style?.gridTemplateColumns, "the groups come first");
  const row = kids.at(-1);
  assert.equal(row.type, ui.Row);
  assert.equal(row.props.wrap, true);
  assert.deepEqual(all(row, (n) => n.type === ui.Button).map(text), ["All", "None", "Default"]);
  for (const b of all(row, (n) => n.type === ui.Button)) {
    assert.equal(b.props.variant, "ghost");
    assert.equal(b.props.size, "sm");
  }
});

test("All / None / Default are disabled in Replace, which ignores the scope", () => {
  store.getState().setMode("replace");
  try {
    for (const b of scopeButtons(BatchPanel())) assert.equal(b.props.disabled, true, text(b));
  } finally {
    store.getState().setMode("merge");
  }
  for (const b of scopeButtons(BatchPanel())) assert.equal(b.props.disabled, false, text(b));
});

test("the clipboard shows as a kit badge with the source name in its tooltip", () => {
  store.setState({ clipboard: { sourceName: "A.CR3", params: {}, paramBag: {} } });
  try {
    const tree = BatchPanel();
    const [badge] = all(tree, (n) => n.type === ui.Badge);
    assert.ok(badge);
    assert.equal(text(badge), "Copied from A.CR3");
    assert.doesNotMatch(text(tree), /\p{Extended_Pictographic}/u, "no colour emoji (#369)");
    assert.ok(all(tree, (n) => n.props.title === "Clipboard: A.CR3" && all(n, (c) => c === badge).length).length);
  } finally {
    store.setState({ clipboard: null });
  }
});

test("no inline type sizes: plain text is the kit's Text, which follows Larger text", () => {
  const tree = BatchPanel();
  assert.deepEqual(all(tree, (n) => n.props.style && (n.props.style.fontSize || n.props.style.textTransform)), []);
  const texts = all(tree, (n) => n.type === ui.Text).map(text);
  assert.ok(texts.includes("Source: A.CR3"));
  assert.ok(texts.includes("1 selected"));
  assert.ok(texts.includes("Basic tone"));
  assert.ok(texts.includes("→ 1 photo"));
});

function resetRun(params = {}) {
  autoCalls.length = 0;
  commits.length = 0;
  notices.length = 0;
  api.stores.useDevelopStore.setState({ photoId: "a", params });
}

test("Auto Tone runs the app's own per-photo auto adjust and commits what it settles on", async () => {
  resetRun({ exposure: 0, tint: 4 });
  autoResult = async () => ({ exposure: 0.75, whites: 12 });
  await store.getState().autoTone();
  assert.deepEqual(autoCalls, [["a", { tone: true, whiteBalance: false, params: { exposure: 0, tint: 4 }, paramBag: { "x.amount": 2 } }]]);
  assert.deepEqual(commits, [{ label: "Auto Tone", params: { exposure: 0.75, tint: 4, whites: 12 } }]);
});

test("Auto WB asks only for white balance; Tone + WB asks for both", async () => {
  resetRun({ temperature: 5200, tint: 0 });
  autoResult = async () => ({ temperature: 4800, tint: 6 });
  await store.getState().autoWB();
  assert.deepEqual(autoCalls.map(([, o]) => [o.tone, o.whiteBalance]), [[false, true]]);
  assert.deepEqual(commits.map((c) => c.label), ["Auto White Balance"]);
  resetRun({ temperature: 5200, tint: 0 });
  await store.getState().autoBoth();
  assert.deepEqual(autoCalls.map(([, o]) => [o.tone, o.whiteBalance]), [[true, true]]);
  assert.deepEqual(commits.map((c) => c.label), ["Auto Tone + WB"]);
});

test("Auto commits nothing when the photo is already where auto settles", async () => {
  resetRun({ exposure: 0.5, whites: 3 });
  autoResult = async () => ({ exposure: 0.5, whites: 3 });
  await store.getState().autoTone();
  assert.deepEqual(commits, []);
});

test("a photo auto can't render is reported by name and left unchanged", async () => {
  resetRun({ exposure: 0 });
  autoResult = async () => null;
  await store.getState().autoTone();
  assert.deepEqual(commits, []);
  assert.deepEqual(store.getState().failures, [{ filename: "A.CR3", reason: "Couldn't render the photo to measure it." }]);
  assert.equal(lastNotice().tone, "warning");
});

test("a run's progress and outcome go to a notice, not a panel status line", async () => {
  resetRun({ exposure: 0 });
  autoResult = async () => ({ exposure: 1 });
  await store.getState().autoTone();
  assert.equal(notices.length, 1);
  assert.ok(notices[0].states.some((s) => s.progress === 1));
  assert.deepEqual(lastNotice(), { ...lastNotice(), message: "Done: 1/1.", tone: "success", progress: null });
  assert.doesNotMatch(text(BatchPanel()), /Done:/);
});

test("Copy confirms through a notice", async () => {
  resetRun({ exposure: 0 });
  await store.getState().copy();
  assert.equal(lastNotice().message, "Copied settings from A.CR3.");
  store.setState({ clipboard: null });
});

const buttonTexts = (tree) => all(tree, (n) => n.type === ui.Button).map(text);
const catalog = api.stores.useCatalogStore;
function withTwoPhotos() {
  catalog.setState({
    photos: [{ id: "a", filename: "A.CR3", width: 6000, height: 4000 }, { id: "b", filename: "B.NEF", width: 6000, height: 4000 }],
    selectedIds: new Set(["a", "b"]),
  });
}
function withOnePhoto() {
  catalog.setState({ photos: [{ id: "a", filename: "A.CR3", width: 6000, height: 4000 }], selectedIds: new Set(["a"]) });
}

test("a run's progress shows on its own button, not on every action button", async () => {
  withTwoPhotos();
  resetRun({ exposure: 0 });
  let release;
  const held = new Promise((r) => { release = r; });
  autoResult = async (id) => { if (id === "b") await held; return { exposure: 1 }; };
  const running = store.getState().autoBoth();
  try {
    while (!store.getState().progress) await new Promise((r) => setTimeout(r, 0));
    const labels = buttonTexts(BatchPanel());
    assert.ok(labels.includes("Paste"), labels.join(" | "));
    assert.ok(labels.includes("Sync to 1 photo"), labels.join(" | "));
    assert.ok(labels.includes("Auto 1/2…"), labels.join(" | "));
  } finally {
    release();
    await running;
    withOnePhoto();
  }
});

test("switching Merge/Replace in the panel leaves the Default mode preference alone", () => {
  settingsWrites.length = 0;
  store.getState().setMode("replace");
  assert.equal(store.getState().mode, "replace");
  assert.deepEqual(settingsWrites.filter(([k]) => k === "syncMode"), []);
  store.getState().setMode("merge");
});

test("each scope group is a kit checkbox with its full name in a tooltip", () => {
  const tree = BatchPanel();
  assert.deepEqual(all(tree, (n) => n.type === "input"), []);
  const boxes = all(tree, (n) => n.type === ui.Checkbox);
  assert.equal(boxes.length, 12);
  for (const b of boxes) {
    const name = text(b.props.label);
    assert.ok(name.length > 0);
    assert.ok(b.props.title.startsWith(name.replace(" ⚠", "")), `${b.props.title} names ${name}`);
  }
  const lens = boxes.find((b) => text(b.props.label) === "Lens corrections");
  assert.equal(lens.props.title, "Lens corrections");
});

test("the Speed Edit controls have accessible names, and the amount is bounded to the parameter's range", () => {
  const tree = BatchPanel();
  const [select] = all(tree, (n) => n.type === ui.Select);
  const [amount] = all(tree, (n) => n.type === ui.NumberInput);
  assert.ok(select.props.ariaLabel);
  assert.ok(amount.props["aria-label"]);
  assert.equal(amount.props.min, 0);
  assert.equal(amount.props.max, 10);
});

test("a Speed Edit history entry names what the clamp actually changed", async () => {
  resetRun({ exposure: 4.5 });
  await store.getState().relative("exposure", 10);
  assert.deepEqual(commits, [{ label: "Exposure (EV) +0.5", params: { exposure: 5 } }]);
});

test("the panel leaves no empty block under Reset when nothing is running or failed", () => {
  store.setState({ busy: false, progress: null, failures: [] });
  const kids = BatchPanel().props.children.flat().filter(Boolean);
  assert.equal(kids.at(-1).type, Panel);
  assert.equal(kids.at(-1).props.title, "Reset");
});

test("the header's source and count are both block kit text, so they share a line box", () => {
  const texts = all(BatchPanel(), (n) => n.type === ui.Text);
  const count = texts.find((t) => text(t) === "1 selected");
  const src = texts.find((t) => text(t) === "Source: A.CR3");
  assert.equal(count.props.truncate, true);
  assert.equal(src.props.truncate, true);
});

const GROUP_KEYS_DEFAULT = [...store.getState().scope];

test("Sync with Lens corrections checked carries the source's lens intent, never its computed values", async () => {
  withTwoPhotos();
  resetRun({ exposure: 0 });
  bagPatches.length = 0;
  bags.a = { [`${LENS}:state`]: { mode: "off" }, [`${LENS}.distortion.distModel`]: 0, [`${LENS}.ca.tcaKR`]: 1.0003053 };
  bags.b = { [`${LENS}.distortion.distModel`]: 3, [`${LENS}.ca.tcaKR`]: 1 };
  api.stores.useDevelopStore.setState({ photoId: "a", paramBag: bags.a });
  try {
    store.getState().setScope(new Set(["lens"]));
    await store.getState().sync();
    assert.deepEqual(bagPatches, [{ [`${LENS}:state`]: { mode: "off" } }]);
  } finally {
    store.getState().setScope(new Set(GROUP_KEYS_DEFAULT));
    delete bags.a; delete bags.b;
    api.stores.useDevelopStore.setState({ paramBag: { "x.amount": 2 } });
    withOnePhoto();
  }
});

test("the full-width Sync and Auto Tone + WB labels stay on one line in a narrow dock", () => {
  const spans = all(BatchPanel(), (n) => n.type === "span" && n.props.style?.whiteSpace === "nowrap").map(text);
  assert.ok(spans.includes("Sync to 0 photos"), spans.join(" | "));
  assert.ok(spans.includes("Auto Tone + WB"), spans.join(" | "));
});

test("the Auto Tone + WB label is short enough for a narrow dock: the count is in its tooltip", () => {
  const [btn] = all(BatchPanel(), (n) => n.type === ui.Button && /Auto Tone \+ WB/.test(text(n)));
  assert.equal(text(btn), "Auto Tone + WB");
});

test("buttons sharing a row stretch to one height, so a wrapped label or a borderless primary doesn't leave them uneven", () => {
  const tree = BatchPanel();
  const rowOf = (label) => all(tree, (n) => n.type === ui.Row && all(n, (c) => c.type === ui.Button && text(c) === label).length)[0];
  assert.equal(rowOf("Auto Tone").props.align, "stretch");
  assert.equal(rowOf("Copy").props.align, "stretch");
});

test("Auto Tone and Auto WB move onto lines of their own before either label wraps, then fill the width", () => {
  const tree = BatchPanel();
  const [row] = all(tree, (n) => n.type === ui.Row && all(n, (c) => c.type === ui.Button && text(c) === "Auto Tone").length);
  assert.equal(row.props.wrap, true);
  for (const label of ["Auto Tone", "Auto WB"]) {
    const [btn] = all(row, (n) => n.type === ui.Button && text(n) === label);
    assert.equal(btn.props.style?.minWidth, "max-content", label);
    assert.equal(btn.props.style?.flex, "1 1 0", label);
  }
});

const AMOUNT_SLOT = 2;

test("the scope grid's column width grows with the text size, so Larger text falls to one column before a label clips", () => {
  const [grid] = all(BatchPanel(), (n) => n.type === "div" && n.props.style?.gridTemplateColumns);
  assert.match(grid.props.style.gridTemplateColumns, /var\(--sl-text-sm\)/);
});

test("the Speed Edit count wraps under the buttons rather than clipping, with the count in its tooltip", () => {
  const tree = BatchPanel();
  const [count] = all(tree, (n) => n.type === "span" && text(n) === "→ 1 photo");
  assert.equal(count.props.title, "Applies to 1 selected photo");
  const [label] = all(count, (n) => n.type === ui.Text);
  assert.notEqual(label.props.truncate, true);
  const [row] = all(tree, (n) => n.type === ui.Row && all(n, (c) => c === count).length);
  assert.equal(row.props.wrap, true);
});

test("the Auto Tone + WB button's tooltip names how many photos it runs on", () => {
  const [btn] = all(BatchPanel(), (n) => n.type === ui.Button && /Auto Tone \+ WB/.test(text(n)));
  assert.match(btn.props.title, /1 selected photo\b/);
});

test("the Speed Edit amount keeps to the parameter's range as it's typed", () => {
  const [amount] = all(BatchPanel(), (n) => n.type === ui.NumberInput);
  stateSets.length = 0;
  amount.props.onChange(25);
  amount.props.onChange(-3);
  amount.props.onChange(2.5);
  assert.deepEqual(stateSets.filter(([slot]) => slot === AMOUNT_SLOT).map(([, v]) => v), [10, 0, 2.5]);
});

test("pressing + with an amount of 0 says so rather than doing nothing", async () => {
  resetRun({ exposure: 0 });
  stateOverrides.set(AMOUNT_SLOT, 0);
  try {
    const [add] = all(BatchPanel(), (n) => n.type === ui.Button && n.props["aria-label"] === "Add");
    add.props.onClick();
    while (store.getState().busy) await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual(commits, []);
    assert.equal(lastNotice()?.message, "Amount is 0.");
  } finally {
    stateOverrides.clear();
  }
});

test("Paste is disabled in Merge with no group checked, as Sync is", () => {
  store.setState({ clipboard: { sourceName: "A.CR3", params: {}, paramBag: {} } });
  try {
    store.getState().setScope(new Set());
    const [paste] = all(BatchPanel(), (n) => n.type === ui.Button && text(n) === "Paste");
    assert.equal(paste.props.disabled, true);
    store.getState().setMode("replace");
    const [pasteReplace] = all(BatchPanel(), (n) => n.type === ui.Button && text(n) === "Paste");
    assert.equal(pasteReplace.props.disabled, false);
  } finally {
    store.getState().setMode("merge");
    store.getState().setScope(new Set(GROUP_KEYS_DEFAULT));
    store.setState({ clipboard: null });
  }
});

test("the History label hint says it names the Sync and Paste steps only", () => {
  const field = settingsForms[0].fields.find((f) => f.key === "historyLabel");
  assert.match(field.hint, /Sync/);
  assert.match(field.hint, /Paste/);
});

test("the Geometry safety hint says Replace keeps a different-size photo's own per-image extension settings", () => {
  const field = settingsForms[0].fields.find((f) => f.key === "geometrySafety");
  assert.match(field.hint, /Replace/);
  assert.match(field.hint, /extension/);
});
