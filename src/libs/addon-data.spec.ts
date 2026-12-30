import luaparse from "luaparse";
import { describe, expect, it } from "vite-plus/test";

import type { AuraType } from "@/stores/config";

import { buildAddonData } from "./addon-data";

const injection =
  'x]=] }}}} print("injected") local _ = {{{{ a = [=[ " }}}} print("injected") --\\';

function createAura(overrides: Partial<AuraType> = {}) {
  return {
    slug: "slug",
    name: "Name",
    author: "Author",
    encoded: "!WA:2!abc(123)",
    wagoVersion: 2,
    wagoSemver: "1.0.1",
    source: "Wago",
    auraType: "WeakAuras",
    ...overrides,
  } as AuraType;
}

function toValue(node: any): any {
  if (node.type !== "TableConstructorExpression") return node.value;

  return Object.fromEntries(
    node.fields.map((field: any) => [
      field.type === "TableKeyString" ? field.key.name : field.key.value,
      toValue(field.value),
    ]),
  );
}

// Fails if the file is not valid Lua or holds more than the one assignment.
function parse(lua: string) {
  const { body } = luaparse.parse(lua, { luaVersion: "5.1" }) as any;

  expect(body).toHaveLength(1);
  expect(body[0].type).toBe("AssignmentStatement");
  expect(body[0].variables[0].name).toBe("WeakAurasCompanionData");

  return toValue(body[0].init[0]);
}

describe("buildAddonData", () => {
  it("writes auras, stash and stopmotion files for each addon", () => {
    const data = parse(
      buildAddonData(
        ["WeakAuras", "Plater"],
        [createAura(), createAura({ slug: "plater", auraType: "Plater" })],
        [createAura({ slug: "stashed" })],
        ["Fire GIF.x4y4f16w64h64W256H256.tga", "ignored.txt"],
      ),
    );
    const fields = {
      name: "Name",
      author: "Author",
      encoded: "!WA:2!abc(123)",
      wagoVersion: "2",
      wagoSemver: "1.0.1",
      source: "Wago",
    };

    expect(data).toEqual({
      WeakAuras: {
        slugs: { slug: fields },
        stash: { stashed: fields },
        stopmotionFiles: { "Fire GIF.x4y4f16w64h64W256H256.tga": "Fire" },
      },
      Plater: { slugs: { plater: fields }, stash: {} },
    });
  });

  it.each(["slug", "name", "author", "encoded", "wagoSemver", "source"])(
    "keeps code in %s as text",
    (field) => {
      const aura = createAura({ [field]: injection });
      const { slugs, stash } = parse(
        buildAddonData(["WeakAuras"], [aura], [aura], []),
      ).WeakAuras;

      for (const auras of [slugs, stash]) {
        const [[slug, values]] = Object.entries<any>(auras);
        expect({ slug, ...values }[field]).toBe(injection);
      }
    },
  );

  it.each(["bbcode", "markdown"])("keeps code in a %s changelog", (format) => {
    const text = 'Use s:find([=[foo]=])\nand "quotes"\r\n]=] }}}} print(1) --';
    const aura = createAura({ changelog: { format, text } });
    const data = parse(buildAddonData(["WeakAuras"], [aura], [], []));

    expect(data.WeakAuras.slugs.slug.versionNote).toBe(
      'Use s:find([=[foo]=])\nand "quotes"\n]=] }}}} print(1) --',
    );
  });

  it("keeps code in stopmotion file names as text", () => {
    const fileName = "a]=] }}}} print(1) --.x1y1f1w1h1W1H1.tga";
    const data = parse(buildAddonData(["WeakAuras"], [], [], [fileName]));

    expect(data.WeakAuras.stopmotionFiles).toEqual({
      [fileName]: "a]=] }}}} print(1) --",
    });
  });
});
