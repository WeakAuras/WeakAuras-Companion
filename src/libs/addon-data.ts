import type { AuraType } from "@/stores/config";

import sanitize from "./sanitize";

const auraFields = [
  "name",
  "author",
  "encoded",
  "wagoVersion",
  "wagoSemver",
  "source",
  // "logo" -- keep that for a future WeakAuras release
] as const;

const stopmotionFileRegex =
  /^(.*?)(?: GIF)?\.x\d+y\d+f\d+w\d+h\d+W\d+H\d+\.tga$/;

// Aura authors control most of these values. Without escaping, they could add
// their own code to data.lua, which runs outside the WeakAuras sandbox.
function luaString(value: unknown) {
  const escaped = String(value)
    .replace(/[\\"]/g, "\\$&")
    .replace(/\r\n?|\n/g, "\\n");

  return `"${escaped}"`;
}

function versionNote({ changelog }: AuraType) {
  if (changelog?.format === "bbcode") return sanitize.bbcode(changelog.text);
  if (changelog?.format === "markdown")
    return sanitize.markdown(changelog.text);
  return undefined;
}

function luaAuras(auras: AuraType[], addonName: string) {
  return auras
    .filter((aura) => aura.auraType === addonName)
    .map((aura) => {
      const fields = auraFields
        .filter((field) => aura[field])
        .map((field) => `        ${field} = ${luaString(aura[field])},\n`);
      const note = versionNote(aura);

      if (note !== undefined) {
        fields.push(`        versionNote = ${luaString(note)},\n`);
      }

      return `      [${luaString(aura.slug)}] = {\n${fields.join("")}      },\n`;
    })
    .join("");
}

function luaStopmotionFiles(fileNames: string[]) {
  return fileNames
    .map((fileName) => fileName.match(stopmotionFileRegex))
    .filter((match) => match !== null)
    .map(
      ([fileName, title]) =>
        `      [${luaString(fileName)}] = ${luaString(title)},\n`,
    )
    .join("");
}

export function buildAddonData(
  addonNames: string[],
  auras: AuraType[],
  stashAuras: AuraType[],
  stopmotionFiles: string[],
) {
  let lua = "-- file generated automatically\nWeakAurasCompanionData = {\n";

  for (const addonName of addonNames) {
    lua += `  ${addonName} = {\n`;
    lua += `    slugs = {\n${luaAuras(auras, addonName)}    },\n`;
    lua += `    stash = {\n${luaAuras(stashAuras, addonName)}    },\n`;

    if (addonName === "WeakAuras") {
      lua += `    stopmotionFiles = {\n${luaStopmotionFiles(stopmotionFiles)}    },\n`;
    }

    lua += "  },\n";
  }

  return `${lua}}`;
}
