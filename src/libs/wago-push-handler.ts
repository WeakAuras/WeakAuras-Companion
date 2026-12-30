import type { StashStore } from "@/stores/auras";
import type { ConfigState, Version } from "@/stores/config";

import { wagoRequest } from "./wago-request";

interface WagoApiData {
  _id: string;
  changelog?: any;
  name?: string;
  slug: string;
  type?: string;
  username?: string;
  version?: number;
  versionString?: string;
}

export async function wagoPushHandler(
  config: ConfigState,
  slug: string,
  stash: StashStore,
  versionSelected: Version,
) {
  const existingAuraIndex = stash.auras.findIndex((aura) => aura.slug === slug);

  if (existingAuraIndex === -1) {
    try {
      const data = await wagoRequest<WagoApiData[]>(config, versionSelected, {
        url: `https://data.wago.io/api/check/?ids=${slug}`,
        responseType: "json",
      });

      for (const wagoData of data) {
        const aura = {
          slug: wagoData.slug,
          name: wagoData.name,
          author: wagoData.username,
          wagoVersion: wagoData.version,
          wagoSemver: wagoData.versionString,
          versionNote: wagoData.changelog,
          encoded: null,
          auraType:
            wagoData.type === "WEAKAURA"
              ? "WeakAuras"
              : wagoData.type === "PLATER"
                ? "Plater"
                : undefined,
          wagoid: wagoData._id,
          source: "Wago",
        };

        aura.encoded = await wagoRequest<string>(config, versionSelected, {
          url: `https://data.wago.io/api/raw/encoded?id=${wagoData._id}`,
          responseType: "text",
        });
        stash.add(aura);
      }
    } catch (error) {
      console.log(error);
    }
  }
}
