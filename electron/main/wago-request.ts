import got, { RequestError } from "got";

import type { WagoRequest, WagoResponse } from "../../src/libs/wago-request";

export async function sendWagoRequest({
  url,
  responseType,
  json,
  ...options
}: WagoRequest): Promise<WagoResponse> {
  try {
    const request = got(url, {
      ...options,
      ...(json === undefined ? {} : { method: "POST", json }),
      http2: true,
      timeout: { request: 30000 },
    });

    return {
      ok: true,
      body: await (responseType === "json" ? request.json() : request.text()),
    };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : String(error),
      statusCode:
        error instanceof RequestError ? error.response?.statusCode : undefined,
    };
  }
}
