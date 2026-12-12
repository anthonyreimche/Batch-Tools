# Safelight Batch Tools

Batch editing panel for [Safelight](https://github.com/anthonyreimche/SafeLight). Adds a **Batch Tools** panel (Library module, right rail; also available from the View menu in Develop) built around an adjustments clipboard: copy from one photo, paste onto many.

The panel is organized into collapsible sections. While a batch runs, **Cancel** next to the progress bar stops it after the photo in progress. Progress and the outcome of each run also show as a notice in the app, so a run started from a shortcut reports back with the panel closed. When photos fail, the panel lists each one by filename with the reason.

Needs Safelight 3.2.11 or later.

## Copy / Paste & Sync

The core workflow is an **adjustments clipboard**:

- **Copy** — snapshots the active photo's develop settings into the clipboard. The clipboard survives switching photos, so you can copy from one image, browse, then paste onto many others. A `📋` chip shows what's on the clipboard.
- **Paste** — applies the clipboard to **every selected photo** through the current scope + mode.
- **Sync** (`Ctrl+Shift+S`) — copies the **active** photo's *live* settings to the other selected photos (no clipboard needed).

**Mode** (segmented toggle):

- **Merge** — applies only the checked **scope** groups, leaving everything else on the target untouched.
- **Replace** — copies the source's entire edit recipe, other extensions' settings included, apart from its processing version and the values extensions work out for each photo (the scope list and its All / None / Default buttons are ignored and dim out). One gap: Safelight doesn't yet say whether a value an extension keeps for a render pass is worked out for the photo, so such values are copied, apart from Lens Correction's, which stay the target's. A setting the source doesn't have goes back to its default on the target. With Geometry safety on, a target whose size differs keeps its own crop/transform, masks, heal/clone and the settings of extension tools tied to one photo's framing. Only those tools' own settings stay: an extension that also has global adjustments (a tonal tool with a per-image view, say) still gets the source's adjustments.

**Scope** — choose which parameter groups Paste and Sync write: basic tone, white balance, tone curve, HSL, colour grading, detail, lens corrections, effects, display transform, and the geometry-dependent groups crop/transform, masks, and heal/clone (marked `⚠`). Lens corrections are the Lens Correction extension's settings (its mode, profile choice and sliders), in Merge and Replace alike; the profile values it works out from each photo's own lens (distortion, chromatic aberration and vignetting terms) aren't copied, so each target keeps its own lens's, and a target that has no lens settings of its own follows the extension's default. Lens Correction works those values out again only for the photo open in Develop, so a target whose lens profile takes a moment to load (a RAW's embedded corrections, say) can be stored with its old amounts: it gets the new sliders, but its thumbnail and export show the old distortion and defringe until you open it in Develop, which brings them up to date. Use **All / None / Default** to set quickly. Each target gets its own undoable history entry. The Display transform group is on by default, so a Merge sync from a photo that follows the default (no pick of its own) also sets the targets back to following the default — untick the group to keep the targets' own picks. The group also carries every setting of the transform the source renders with (its pick, or the default when it has none), so a target that gets the pick gets the source's values for all of them: a setting the source never changed goes back to its default on the target, even one the target had tuned. A target's other extension settings are left as they are. This needs a Safelight that lists transform settings (`api.pipelines.paramKeys`); older builds carry the pick alone.

## Auto

Batch versions of the per-photo **Auto Tone** and **Auto White Balance** found in the Develop Basic/White Balance panels — applied across the whole selection:

- **Auto Tone** — sets exposure, highlights, shadows, whites and blacks for a full, unclipped tonal range (contrast is left alone).
- **Auto WB** — grey-world white balance: sets temperature and tint.
- **Auto Tone + WB** — both in one pass.

Each photo goes through the app's own per-photo auto adjust (`api.develop.autoAdjust.forPhoto`): the Develop Auto buttons' steps, measured on headless renders of that photo with its own extension settings rather than on the live view, so on some photos (a RAW with lens correction, for one) the values can differ a little from the buttons'. The values it settles on are committed as one undoable history entry (none when nothing changes). A photo that can't be rendered is reported as failed and left as it was. Large selections honour the "Confirm when applying to more than" threshold, since each photo is rendered several times.

## Speed Edit

Batch nudge: pick a parameter (exposure, contrast, temperature, …), set an amount, and press **−** / **+** to add or subtract that amount on every selected photo, clamped to the sliders' ranges (temperature moves in Kelvin, 2000–50000 K; tint ±150). The amount stays within the parameter's range as you type. Existing edits are preserved, and the value is only applied when you press a button (not while you type).

## Reset

Resets all selected photos to original (undoable per photo).

## Keyboard shortcuts

| Action | Shortcut |
|---|---|
| Copy settings | unbound (set in Preferences ▸ Shortcuts) |
| Paste settings | unbound (set in Preferences ▸ Shortcuts) |
| Sync settings | `Ctrl+Shift+S` |

All three are rebindable under **Preferences ▸ Shortcuts** and work in both Library and Develop.

## Settings (Preferences ▸ Extensions ▸ Batch Tools)

| Setting | Default | Effect |
|---|---|---|
| Default mode | merge | The mode the panel starts in; the panel's toggle switches it for the session without changing this |
| Geometry safety | on | Skips crop/transform/masks/heal on targets whose pixel dimensions differ from the source; in Replace those targets also keep their own settings for extension tools tied to one photo's framing |
| Confirm when applying to more than | 10 | Confirmation prompt threshold (0 = off) |
| History label | "Batch sync" | Names the history step Sync and Paste add to each photo ("Batch sync", "Batch sync (paste)"); Auto, Speed Edit and Reset name their steps for what they did ("Auto Tone + WB", "Exposure (EV) +0.5", "Reset") |
| Remember scope selection | on | Persists the scope checkboxes across sessions |
| Show Speed Edit | on | Toggles the Speed Edit section |

## Languages

From 1.5.0, on Safelight 3.2.11 or newer, the panel, its notices and confirmations, its shortcuts and Preferences ▸ Batch Tools follow Safelight's language: English, French, German, Simplified Chinese and Traditional Chinese. The translations are in `locales/`, keyed by the English text. History step names (the History label, "Auto Tone + WB", "Exposure (EV) +0.5") stay in English, because they are saved with the edit.

## Install

Extensions panel → enter `anthonyreimche/Batch-Tools` (or the repo URL).

## Build

```
npm install
npm run build   # src/index.jsx → dist/index.js (committed)
npm test        # the engine modules and the panel (Node's built-in test runner)
```

React is taken from `api.react` at activate time and is not bundled. The panel is built from the app's kit (`api.ui`, including its `Text`, and `api.components.Panel`), so it follows every theme and Larger text, and its few inline styles are layout only, since the app's compiled Tailwind classes don't cover extensions.

## Notes

- The clipboard, scope and mode live in a small shared store (`api.stores.create`), so the panel buttons and the global keyboard shortcuts always agree.
- The engine drives the develop store (`loadEdit → commitEdit`) per photo, so persistence, undo history and cross-window broadcast behave exactly like manual edits. The original develop session is restored when a batch finishes (including after a Copy).
- Replace copies the source's whole recipe except its processing version and its computed extension values (see the Replace gap above for render-pass values). Each target keeps its own, as Safelight's built-in paste does, so syncing never changes how an older photo is processed.
- Grid thumbnails refresh immediately after each photo's commit: core's `commitEdit` regenerates the edited thumbnail, and (since Safelight 2.5.0) carries that photo's own `paramBag`, so a batch edit/reset on photos other than the active one no longer renders their thumbnails with the active photo's extension-stage params.
