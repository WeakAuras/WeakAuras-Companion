import { ipcRenderer } from "electron";

import type { ConfigState, Version } from "@/stores/config";

import hash from "./hash";

export const wagoRequestChannel = "wagoRequest";

interface WagoRequestOptions {
  url: string;
  responseType: "json" | "text";
  /** Sent as the body of a POST request. */
  json?: unknown;
  retry?: { limit: number };
}

export interface WagoRequest extends WagoRequestOptions {
  headers: Record<string, string>;
}

// Electron only keeps the message of an error that a handler throws, so
// failures are returned as data.
export type WagoResponse =
  | { ok: true; body: unknown }
  | { ok: false; message: string; statusCode?: number };

export class WagoRequestError extends Error {
  constructor(
    message: string,
    readonly url: string,
    readonly statusCode?: number,
  ) {
    super(message);
  }
}

/**
 * Sends the request from the main process. got needs Node.js timers, which the
 * renderer does not have.
 */
export async function wagoRequest<T>(
  config: ConfigState,
  version: Version | undefined,
  options: WagoRequestOptions,
): Promise<T> {
  const request: WagoRequest = {
    ...options,
    headers: {
      "Identifier": version
        ? hash.hashFnv32a(version.account, true).toString()
        : "",
      "api-key": config.wagoApiKey || "",
      "User-Agent": `WeakAuras Companion ${__APP_VERSION__}`,
    },
  };
  const response: WagoResponse = await ipcRenderer.invoke(
    wagoRequestChannel,
    request,
  );

  if (response.ok === false) {
    throw new WagoRequestError(
      response.message,
      options.url,
      response.statusCode,
    );
  }

  return response.body as T;
}
