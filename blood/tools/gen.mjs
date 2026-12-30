// Writes strings.blood from ../i18n, assets.blood from ../src/assets, and version.blood and the
// version in package.blood from ../package.json.
// Run it after changing any of them: node blood/tools/gen.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dirname, "..", "..");
const app = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
// English comes first, since the app falls back to the first column.
const langs = [
  "en",
  ...app.config["supported-locales"].filter((lang) => lang !== "en"),
];

function quote(text) {
  if (/\$/.test(text)) throw new Error(`"$" needs escaping: ${text}`);
  return `"${text.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}

const tables = langs.map((lang) =>
  JSON.parse(readFileSync(join(root, "i18n", `${lang}.json`), "utf8")),
);

// "5 minutes ago", in the plural forms each language has.
for (const [i, lang] of langs.entries()) {
  const format = new Intl.RelativeTimeFormat(lang);
  const samples = lang === "ru" ? [1, 2, 5] : [1, 2];
  for (const unit of ["second", "minute", "hour", "day", "month", "year"]) {
    tables[i][`ago.${unit}`] = samples
      .map((n) => format.format(-n, unit).replace(String(n), "{n}"))
      .join(" | ");
  }
}

// Texts only this app has.
const own = {
  "app.config.change": {
    "en": "Change",
    "de": "Ändern",
    "es": "Cambiar",
    "fr": "Modifier",
    "ru": "Изменить",
    "tr": "Değiştir",
    "zh-cn": "更改",
  },
  "app.updatedAuraList.clear": {
    "en": "Clear list",
    "de": "Liste leeren",
    "es": "Vaciar la lista",
    "fr": "Vider la liste",
    "ru": "Очистить список",
    "tr": "Listeyi temizle",
    "zh-cn": "清空列表",
  },
  "gifpicker.nothing": {
    "en": "No GIFs found",
    "de": "Keine GIFs gefunden",
    "es": "No se encontraron GIF",
    "fr": "Aucun GIF trouvé",
    "ru": "GIF не найдены",
    "tr": "GIF bulunamadı",
    "zh-cn": "未找到 GIF",
  },
};
for (const [key, texts] of Object.entries(own)) {
  langs.forEach((lang, i) => (tables[i][key] = texts[lang] ?? ""));
}

const keys = Object.keys(tables[0]).sort();
const rows = keys.map((key) => {
  const cells = tables.map((table) => quote(table[key] ?? ""));
  return `    (${quote(key)}, [${cells.join(", ")}]),`;
});

writeFileSync(
  join(root, "blood", "strings.blood"),
  `/// Generated from ../i18n by tools/gen.mjs. Change the JSON files, not this one.
namespace companion.strings

/// The columns of [[ROWS]].
pub const LANGS: [str; ${langs.length}] = [${langs.map(quote).join(", ")}]

/// Every text by key, sorted. An empty cell means there is no translation yet.
pub const ROWS: [(str, [str; ${langs.length}]); ${rows.length}] = [
${rows.join("\n")}
]
`,
);

const images = {
  LOGO: "weakauras.png",
  WAGO: "wago_plain.png",
  HELP_UPDATE: "ingame.png",
  HELP_SKIP: "ingame2.png",
};
const consts = Object.entries(images).map(([name, file]) => {
  const data = readFileSync(join(root, "src", "assets", file)).toString(
    "base64",
  );
  return `/// \`${file}\`, as Base64.\npub const ${name}: str = "${data}"\n`;
});
writeFileSync(
  join(root, "blood", "assets.blood"),
  `/// Generated from ../src/assets by tools/gen.mjs.
namespace companion.assets

${consts.join("\n")}`,
);

writeFileSync(
  join(root, "blood", "version.blood"),
  `/// Generated from ../package.json by tools/gen.mjs.
namespace companion.version

pub const APP: str = ${quote(app.version)}
`,
);
const manifest = join(root, "blood", "package.blood");
writeFileSync(
  manifest,
  readFileSync(manifest, "utf8").replace(
    /^ {4}version: ".*"$/m,
    () => `    version: ${quote(app.version)}`,
  ),
);
