// A stand-in for api.i18n: a language and that language's locale file. It
// fills `{name}` placeholders and picks a plural form by `count`, as the app
// does, and records every key the extension asks for.

import { readFileSync } from "node:fs";

export const locale = (code) =>
  JSON.parse(readFileSync(new URL(`../../locales/${code}.json`, import.meta.url), "utf8"));

const fill = (text, values) =>
  text.replace(/\{(\w+)\}/g, (token, name) => (values?.[name] === undefined ? token : String(values[name])));

export function fakeI18n({ language = "en", messages = locale("en") } = {}) {
  const asked = new Set();
  const rules = new Intl.PluralRules(language);
  const t = (key, values) => {
    asked.add(key);
    const message = messages[key] ?? key;
    const text = typeof message === "string" ? message : message[rules.select(Number(values?.count))] ?? message.other;
    return fill(text, values);
  };
  const i18n = { t, useT: () => t, language: () => language, useLanguage: () => language, onChange: () => () => {} };
  return { i18n, asked };
}
