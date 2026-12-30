// Klipy GIF API, see https://docs.klipy.com/gifs-api

// The key ends up in the released app, so it is not a secret.
const apiKey = import.meta.env.VITE_KLIPY_API_KEY;

export const isKlipyAvailable = Boolean(apiKey);

interface KlipyFile {
  gif: { url: string };
}

export interface KlipyGif {
  slug: string;
  title: string;
  file: { md: KlipyFile; sm: KlipyFile };
}

export interface KlipyCategory {
  category: string;
  query: string;
  preview_url: string;
}

export interface KlipySearchPage {
  data: KlipyGif[];
  has_next: boolean;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(
    `https://api.klipy.com/api/v1/${apiKey}/gifs/${path}`,
    init,
  );

  if (!response.ok) {
    throw new Error(`Klipy request failed: HTTP ${response.status}`);
  }

  const body = await response.json();
  return body.data;
}

/** Turns an app language such as "zh-cn" into the "zh_CN" form Klipy expects. */
export function toKlipyLocale(lang: string): string {
  const { language, region } = new Intl.Locale(lang).maximize();
  return `${language}_${region}`;
}

export function searchGifs(
  query: string,
  page: number,
  lang: string,
): Promise<KlipySearchPage> {
  const params = new URLSearchParams({
    q: query,
    page: String(page),
    per_page: "32",
    locale: toKlipyLocale(lang),
    format_filter: "gif",
  });
  return request(`search?${params}`);
}

export async function getCategories(lang: string): Promise<KlipyCategory[]> {
  const params = new URLSearchParams({ locale: toKlipyLocale(lang) });
  const data = await request<{ categories: KlipyCategory[] }>(
    `categories?${params}`,
  );
  return data.categories;
}

/** Tells Klipy that a search result was used. */
export function registerShare(slug: string, query: string): Promise<void> {
  return request(`share/${encodeURIComponent(slug)}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ q: query }),
  });
}
