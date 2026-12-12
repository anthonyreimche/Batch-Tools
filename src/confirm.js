// The confirmations Batch Tools asks for, worded in one place. They go through
// the app's own dialogue (`api.ui.confirmDialog`): a native window.confirm can
// leave Electron unaware the window has focus again and freeze all input.
//
// `t` is api.i18n.t; without it the English is filled in, with English's
// singular for one photo, as locales/en.json gives it.

import { fill } from "./batch.js";

const english = (key, values) => fill(values?.count === 1 ? key.replace("{count} photos", "{count} photo") : key, values);

export const confirmApply = (ui, count, t = english) => ui.confirmDialog({
  title: t("Apply settings"),
  message: t("Apply settings to {count} photos?", { count }),
  confirmLabel: t("Apply"),
});

export const confirmReset = (ui, count, t = english) => ui.confirmDialog({
  title: t("Reset edits"),
  message: t("Reset edits on {count} photos? Each photo returns to its original state. You can undo this from its edit history.", { count }),
  confirmLabel: t("Reset"),
  variant: "danger",
});

export const confirmAuto = (ui, count, t = english) => ui.confirmDialog({
  title: t("Auto-correct photos"),
  message: t("Auto-correct {count} photos? Each is rendered a few times, so this may take a moment.", { count }),
  confirmLabel: t("Auto-correct"),
});
