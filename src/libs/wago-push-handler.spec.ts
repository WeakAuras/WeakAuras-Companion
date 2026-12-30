import { beforeEach, describe, expect, test, vi } from "vite-plus/test";

import hash from "./hash";

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock("electron", () => ({
  ipcRenderer: { invoke: invokeMock },
}));

describe("wagoPushHandler", () => {
  beforeEach(() => {
    vi.resetModules();
    invokeMock.mockReset();
  });

  test("sends the account headers when fetching metadata and encoded data", async () => {
    const { wagoPushHandler } = await import("./wago-push-handler");

    invokeMock
      .mockResolvedValueOnce({
        ok: true,
        body: [
          {
            _id: "wago-id",
            changelog: "notes",
            name: "Aura Name",
            slug: "test-slug",
            type: "WEAKAURA",
            username: "author",
            version: 123,
            versionString: "123.0.0",
          },
        ],
      })
      .mockResolvedValueOnce({
        ok: true,
        body: "encoded-data",
      });

    const stash = {
      add: vi.fn(),
      auras: [],
    };

    await wagoPushHandler(
      { wagoApiKey: "api-key" } as any,
      "test-slug",
      stash as any,
      { account: "AccountName" } as any,
    );

    const expectedIdentifier = hash.hashFnv32a("AccountName", true).toString();

    const headers = {
      "Identifier": expectedIdentifier,
      "User-Agent": expect.stringContaining("WeakAuras Companion"),
      "api-key": "api-key",
    };

    expect(invokeMock).toHaveBeenNthCalledWith(1, "wagoRequest", {
      url: "https://data.wago.io/api/check/?ids=test-slug",
      responseType: "json",
      headers,
    });
    expect(invokeMock).toHaveBeenNthCalledWith(2, "wagoRequest", {
      url: "https://data.wago.io/api/raw/encoded?id=wago-id",
      responseType: "text",
      headers,
    });

    expect(stash.add).toHaveBeenCalledWith(
      expect.objectContaining({
        author: "author",
        auraType: "WeakAuras",
        encoded: "encoded-data",
        name: "Aura Name",
        slug: "test-slug",
        source: "Wago",
        versionNote: "notes",
        wagoSemver: "123.0.0",
        wagoVersion: 123,
      }),
    );
  });

  test("skips requests when aura already exists in stash", async () => {
    const { wagoPushHandler } = await import("./wago-push-handler");

    await wagoPushHandler(
      { wagoApiKey: "api-key" } as any,
      "test-slug",
      {
        add: vi.fn(),
        auras: [{ slug: "test-slug" }],
      } as any,
      { account: "AccountName" } as any,
    );

    expect(invokeMock).not.toHaveBeenCalled();
  });
});
