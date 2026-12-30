import fs from "node:fs";

import { ipcRenderer } from "electron";

import luaparse from "luaparse";

import type {
  Account,
  AddonConfig,
  AuraType,
  ConfigState,
  Version,
} from "@/stores/config";

import { isAddonInstalled } from "./is-addon-installed";
import { wagoRequest } from "./wago-request";
import type { WagoRequestError } from "./wago-request";

function refreshWago() {
  ipcRenderer.invoke("refreshWago");
}

interface WagoApiData {
  _id: string;
  changelog?: { format: string; text: string };
  created?: string;
  modified?: string;
  name?: string;
  regionType?: string | null;
  slug: string;
  username?: string;
  version?: number;
  versionString?: string;
}

function isWagoApiData(value: unknown): value is WagoApiData {
  if (!value || typeof value !== "object") {
    return false;
  }

  const data = value as WagoApiData;
  return typeof data.slug === "string" && typeof data._id === "string";
}

function getWagoApiData(body: unknown): WagoApiData[] | null {
  if (!Array.isArray(body) || !body.every(isWagoApiData)) {
    return null;
  }

  return body;
}

// Wago ignores every id after the first 200 of a request.
const MAX_IDS_PER_REQUEST = 200;

type FetchingUpdateCallback = (fetching: boolean) => void;
type WriteAddonDataCallback = () => void;

export async function compareSVwithWago(
  config: ConfigState,
  versionSelected: Version,
  accountSelected: Account,
  fetchingState: boolean,
  addonsInstalled: AddonConfig[],
  aurasToCompare: AuraType[],
  fetchingUpdateCallback: FetchingUpdateCallback,
  writeAddonDataCallback: WriteAddonDataCallback,
) {
  const schedule = {
    id: null,
  };
  const auras = aurasToCompare;
  const sharedConfig = config; // addon loops below shadow config
  const MINUTES_30 = 1000 * 60 * 30;
  const MINUTES_60 = 1000 * 60 * 60;

  let fetching = fetchingState;

  const scheduleRefreshWago = (timeout: number) => {
    if (schedule.id) {
      clearTimeout(schedule.id);
    }

    schedule.id = setTimeout(refreshWago, timeout);
  };

  if (!versionSelected || !accountSelected) {
    return;
  }
  const addonConfigs = addonsInstalled;

  if (fetching) {
    // prevent spamming UIButton
    fetchingUpdateCallback(fetching);
    return;
  }

  fetching = true; // show animation
  fetchingUpdateCallback(fetching);
  scheduleRefreshWago(0); // cancel next 1h schedule

  let fileAuraData = [];

  const readFile = (path: string): string => {
    try {
      return fs.readFileSync(path, "utf-8");
    } catch (err) {
      console.error(`Error reading file ${path}`, err);
      return "";
    }
  };

  const parseLua = (data: string) => {
    try {
      return luaparse.parse(data, {
        comments: false,
        scope: true,
        locations: true,
        luaVersion: "5.1",
      });
    } catch (err) {
      console.error("Error parsing Lua data", err);
      return null;
    }
  };

  for (const conf of addonConfigs) {
    if (!conf.svPathFunction) {
      continue;
    }

    const svPath = conf.svPathFunction(
      config,
      versionSelected,
      accountSelected,
    );

    if (typeof svPath !== "string") {
      continue;
    }

    const data = readFile(svPath);
    const savedData = parseLua(data);

    if (!savedData) {
      fetching = false;
      fetchingUpdateCallback(fetching);
      scheduleRefreshWago(MINUTES_30);
      return;
    }

    let parsedData;

    try {
      parsedData = conf.parseFunction(savedData, conf);
    } catch (error) {
      console.error(`Error parsing ${conf.addonName} saved variables`, error);
      fetching = false;
      fetchingUpdateCallback(fetching);
      scheduleRefreshWago(MINUTES_30);
      return;
    }

    if (parsedData.status !== "valid") {
      fetching = false;
      fetchingUpdateCallback(fetching);
      scheduleRefreshWago(MINUTES_30);
      return;
    }

    fileAuraData = [...fileAuraData, ...parsedData.auras];
  }

  // clean up auras
  const slugs = Array.from({ length: fileAuraData.length });

  for (const foundAura of fileAuraData) {
    const { slug } = foundAura;

    const existingAura = auras.find((aura) => aura.slug === slug);

    if (!existingAura) {
      // new "slug" found, add it to the list of auras
      auras.push(foundAura);
    } else {
      const innerIndex = auras.findIndex((aura) => aura.slug === slug);

      if (innerIndex !== -1 && typeof existingAura.ids === "undefined") {
        existingAura.ids = [];
      }

      if (typeof existingAura.uids === "undefined") {
        existingAura.uids = [];
      }

      if (typeof existingAura.regionType === "undefined") {
        existingAura.regionType = null;
      }

      // add aura id to "ids" if necessary
      if (!existingAura.ids.includes(foundAura.id)) {
        existingAura.ids.push(foundAura.id);
      }

      // add aura uid to "uids" if necessary
      if (foundAura.uid && !existingAura.uids.includes(foundAura.uid)) {
        existingAura.uids.push(foundAura.uid);
      }

      // update ignore flags
      existingAura.ignoreWagoUpdate = foundAura.ignoreWagoUpdate;

      // update version
      existingAura.version = foundAura.version;
      existingAura.semver = foundAura.semver;

      // wipe encoded if ignored (force re-fetching it on unignore)
      if (foundAura.ignoreWagoUpdate) {
        existingAura.encoded = null;
      }

      // ensure config
      existingAura.auraType = foundAura.auraType;
      existingAura.auraTypeDisplay = foundAura.auraTypeDisplay;
      existingAura.addonConfig = foundAura.addonConfig;
    }

    if (!slugs.includes(slug)) {
      slugs.push(slug);
    }
  }

  // remove orphans
  for (let index = auras.length - 1; index > -1; index -= 1) {
    if (!slugs.includes(auras[index].slug)) {
      auras.splice(index, 1);
    }
  }

  // Get each encoded string
  const metadataRequests: Promise<void>[] = [];
  const promisesWagoDataCallsComplete: Promise<{
    id: string;
    encoded: string;
  }>[] = [];
  const receivedByAddon = new Map<string, Set<string>>();

  const logRequestError = (error: Partial<WagoRequestError>) => {
    console.error(
      error.url,
      error.message,
      `HTTP status code: ${error.statusCode ?? "Unknown"}`,
    );
  };

  const checkAuras = async (config: AddonConfig, ids: string[]) => {
    try {
      const body = await wagoRequest<unknown>(sharedConfig, versionSelected, {
        url: config.wagoAPI,
        responseType: "json",
        json: { ids },
        retry: { limit: 0 },
      });
      const wagoApiData = getWagoApiData(body);

      if (!wagoApiData) {
        throw new Error(
          `Invalid Wago metadata response for ${config.addonName}`,
        );
      }

      return wagoApiData;
    } catch (error) {
      if ((error as Partial<WagoRequestError>).statusCode !== 404) {
        throw error;
      }

      logRequestError(error);
      return [];
    }
  };

  addonConfigs.forEach((config) => {
    // Make a list of unique auras to fetch
    const fetchAuras = auras
      .filter(
        (aura) =>
          !(
            config.ignoreOwnAuras &&
            !!aura.author &&
            aura.author === config.wagoUsername
          ) && aura.addonConfig.addonName === config.addonName,
      )
      .map((aura) => aura.slug);

    // Test if list is empty
    if (fetchAuras.length === 0) {
      console.log("No auras to fetch");
      return;
    }

    // Get data from Wago api
    const batches: Promise<WagoApiData[]>[] = [];

    for (let i = 0; i < fetchAuras.length; i += MAX_IDS_PER_REQUEST) {
      batches.push(
        checkAuras(config, fetchAuras.slice(i, i + MAX_IDS_PER_REQUEST)),
      );
    }

    // Auras missing from the result are pruned, so every batch has to succeed.
    const promise = Promise.all(batches).then((responses) => {
      const wagoApiData = responses.flat();
      const received = new Set<string>();

      // metadata received from Wago API
      wagoApiData.forEach((wagoData) => {
        received.add(wagoData.slug);
        received.add(wagoData._id);

        auras.forEach((aura) => {
          if (
            aura.addonConfig.addonName === config.addonName &&
            (aura.slug === wagoData.slug || aura.slug === wagoData._id)
          ) {
            aura.name = wagoData.name;
            aura.author = wagoData.username;
            aura.created = new Date(wagoData.created);
            aura.wagoSemver = wagoData.versionString;
            aura.changelog = wagoData.changelog;
            aura.modified = new Date(wagoData.modified);
            aura.regionType = wagoData.regionType;
            aura.wagoid = wagoData._id;
            aura.source = "Wago";

            if (
              !aura.ignoreWagoUpdate &&
              wagoData.version > aura.version &&
              (aura.wagoVersion === null ||
                wagoData.version > aura.wagoVersion ||
                aura.encoded === null) &&
              !(
                config.ignoreOwnAuras &&
                wagoData.username === config.wagoUsername
              )
            ) {
              promisesWagoDataCallsComplete.push(
                wagoRequest<string>(sharedConfig, versionSelected, {
                  url: `https://data.wago.io/api/raw/encoded?id=${wagoData._id}`,
                  responseType: "text",
                  retry: { limit: 0 },
                }).then((encoded) => ({ id: wagoData._id, encoded })),
              );
            }
            aura.wagoVersion = wagoData.version;
          }
        });
      });

      receivedByAddon.set(config.addonName, received);
    });

    metadataRequests.push(promise);
  });

  if (metadataRequests.length === 0) {
    // No data for any addon available. Nothing to update.
    try {
      if (
        isAddonInstalled(config, "WeakAuras") ||
        isAddonInstalled(config, "Plater")
      ) {
        writeAddonDataCallback();
      }
    } finally {
      fetching = false;
      fetchingUpdateCallback(fetching);

      accountSelected.lastWagoUpdate = new Date();

      scheduleRefreshWago(MINUTES_60);
    }
    return;
  }

  const handlePromises = async () => {
    console.log("promisesWagoCallsComplete");
    let nextRefresh = MINUTES_60;

    try {
      const results = await Promise.allSettled(metadataRequests);

      results.forEach((result) => {
        if (result.status === "rejected") {
          nextRefresh = MINUTES_30;
          logRequestError(result.reason);
        }
      });
    } catch (error) {
      console.error("Error handling promisesWagoCallsComplete:", error);
      nextRefresh = MINUTES_30;
    }

    try {
      const promisesResolved = promisesWagoDataCallsComplete.map((promise) =>
        promise.catch((error: Partial<WagoRequestError>) => {
          if (error.statusCode !== 404) {
            nextRefresh = MINUTES_30;
          }
          logRequestError(error);
          return null;
        }),
      );

      const wagoEncodedStrings = await Promise.all(promisesResolved);
      console.log("promisesWagoDataCallsComplete");

      wagoEncodedStrings.forEach((result) => {
        if (!result) return;

        auras.forEach((aura) => {
          if (aura.wagoid === result.id) {
            aura.encoded = result.encoded;
          }
        });
      });

      for (let i = auras.length - 1; i >= 0; i--) {
        const addonName = auras[i]?.addonConfig?.addonName;

        if (
          addonName &&
          receivedByAddon.has(addonName) &&
          !receivedByAddon.get(addonName)?.has(auras[i].slug)
        ) {
          auras.splice(i, 1);
        }
      }
    } catch (error) {
      console.error("Error resolving promisesWagoDataCallsComplete:", error);
      nextRefresh = MINUTES_30;
    }

    try {
      writeAddonDataCallback();
    } finally {
      fetching = false;
      fetchingUpdateCallback(fetching);
      accountSelected.lastWagoUpdate = new Date();
      scheduleRefreshWago(nextRefresh);
    }
  };

  handlePromises();
}
