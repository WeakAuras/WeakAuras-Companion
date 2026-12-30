import fs from "node:fs";
import path from "node:path";

import { buildAddonData } from "@/libs/addon-data";
import { backup } from "@/libs/backup";
import { grabVersionFromInstalledAddons } from "@/libs/grab-wa-version";
import { matchFolderNameInsensitive } from "@/libs/utilities";
import type { StashStore } from "@/stores/auras";
import type { AddonConfig, AuraType, ConfigState } from "@/stores/config";

export function writeAddonData(
  config: ConfigState,
  addonsInstalled: AddonConfig[],
  aurasWithData: AuraType[],
  stash: StashStore,
) {
  console.log("writeAddonData");

  if (config.wowpath.validated && config.wowpath.version !== "") {
    const addonPath = ["Interface", "AddOns", "WeakAurasCompanion"];
    let addonFolder = path.join(config.wowpath.value, config.wowpath.version);

    while (addonPath.length) {
      const check = addonPath.shift();
      const folder = matchFolderNameInsensitive(
        addonFolder,
        check,
        addonPath.length === 0,
      );

      if (folder) {
        addonFolder = path.join(addonFolder, folder);
      } else {
        throw new Error("errorCantCreateAddon");
      }
    }
    const addonNames = addonsInstalled.map(({ addonName }) => addonName);
    const stopmotionPath = path.join(addonFolder, "animations");
    const LuaOutput = buildAddonData(
      addonNames,
      aurasWithData,
      stash.auras,
      fs.existsSync(stopmotionPath) ? fs.readdirSync(stopmotionPath) : [],
    );

    // Get Interface version from WeakAuras or Plater (whichever is installed)
    const tocVersion = grabVersionFromInstalledAddons(
      config.wowpath.value,
      config.wowpath.version,
    );
    const tocVersionString = tocVersion.join(", ");
    console.log("Using Interface version:", tocVersionString);

    const templateData = `## Interface: ${tocVersionString}
## Title: WeakAuras Companion
## Author: The WeakAuras Team
## Version: ${__APP_VERSION__}
## IconTexture: Interface\\AddOns\\WeakAuras\\Media\\Textures\\icon.blp
## Notes: Keep your WeakAuras and Plater scripts updated!
## X-Category: Interface Enhancements
## DefaultState: Enabled
## LoadOnDemand: 0
## OptionalDeps: ${addonNames.join(", ")}

data.lua
init.lua`;

    const fileNames = [
      "WeakAurasCompanion.toc",
      "WeakAurasCompanion-Vanilla.toc",
      "WeakAurasCompanion-Mainline.toc",
      "WeakAurasCompanion-Cata.toc",
      "WeakAurasCompanion-Mists.toc",
      "data.lua",
    ];

    fileNames.forEach((fileName) => {
      const fileData = fileName === "data.lua" ? LuaOutput : templateData;
      const filePath = path.join(addonFolder, fileName);

      fs.writeFile(filePath, fileData, (err) => {
        if (err) {
          throw new Error("errorFileSave");
        }
      });
    });

    const initTemplateData = `-- file generated automatically
local loadedFrame = CreateFrame("FRAME")
loadedFrame:RegisterEvent("ADDON_LOADED")
loadedFrame:SetScript("OnEvent", function(_, _, addonName)
  if addonName == "WeakAurasCompanion" then
    if WeakAuras and WeakAuras.AddCompanionData and WeakAurasCompanionData then
      local WeakAurasData = WeakAurasCompanionData.WeakAuras
      if WeakAurasData then
        WeakAuras.AddCompanionData(WeakAurasData)
        WeakAuras.StopMotion.texture_types["WeakAuras Companion"] = WeakAuras.StopMotion.texture_types["WeakAuras Companion"] or {}
        local CompanionTextures = WeakAuras.StopMotion.texture_types["WeakAuras Companion"]
        for fileName, name in pairs(WeakAurasData.stopmotionFiles) do
          CompanionTextures["Interface\\\\AddOns\\\\WeakAurasCompanion\\\\animations\\\\" .. fileName] = name
        end
      end
    end

    if Plater and Plater.AddCompanionData and WeakAurasCompanionData and WeakAurasCompanionData.Plater then
      Plater.AddCompanionData(WeakAurasCompanionData.Plater)
    end
  end
end)
`;

    const filePath = path.join(addonFolder, "init.lua");

    fs.writeFile(filePath, initTemplateData, (err) => {
      if (err) {
        throw new Error("errorFileSave");
      }
    });
  }
  void backup(config, addonsInstalled).catch((error) =>
    console.error("Backup failed:", error),
  );
}
