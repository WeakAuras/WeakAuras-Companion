import {
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vite-plus/test";

const fetchMock = vi.fn();

function respond(body: unknown, status = 200) {
  fetchMock.mockResolvedValueOnce(
    new Response(JSON.stringify(body), { status }),
  );
}

async function loadKlipy(key = "test-key") {
  vi.stubEnv("VITE_KLIPY_API_KEY", key);
  vi.resetModules();
  return import("./klipy");
}

describe("klipy", () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  test("is unavailable without an API key", async () => {
    expect((await loadKlipy("")).isKlipyAvailable).toBe(false);
    expect((await loadKlipy()).isKlipyAvailable).toBe(true);
  });

  test("converts app languages to Klipy locales", async () => {
    const { toKlipyLocale } = await loadKlipy();

    expect(
      ["en", "es", "de", "fr", "ru", "tr", "zh-cn"].map(toKlipyLocale),
    ).toEqual(["en_US", "es_ES", "de_DE", "fr_FR", "ru_RU", "tr_TR", "zh_CN"]);
  });

  test("escapes the search query and returns the page", async () => {
    const { searchGifs } = await loadKlipy();
    const page = { data: [], has_next: false };
    respond({ result: true, data: page });

    await expect(searchGifs("cats & dogs", 2, "de")).resolves.toEqual(page);

    const url = new URL(fetchMock.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe(
      "https://api.klipy.com/api/v1/test-key/gifs/search",
    );
    expect(url.searchParams.get("q")).toBe("cats & dogs");
    expect(url.searchParams.get("page")).toBe("2");
    expect(url.searchParams.get("locale")).toBe("de_DE");
  });

  test("rejects failed requests without exposing the URL", async () => {
    const { getCategories } = await loadKlipy();
    respond({ result: false }, 404);

    await expect(getCategories("en")).rejects.toThrow(
      "Klipy request failed: HTTP 404",
    );
  });
});
