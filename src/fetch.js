export const DEFAULT_BROWSER_HEADERS = {
  "user-agent":
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0 Safari/537.36",
  accept: "text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8",
  "accept-language": "en-US,en;q=0.9,zh-CN;q=0.8,zh;q=0.7",
  "cache-control": "no-cache",
};

export function buildHeaders(overrides = {}) {
  return { ...DEFAULT_BROWSER_HEADERS, ...overrides };
}

export async function fetchText(url, { fetchImpl = fetch, headers = {}, method = "GET", body } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: buildHeaders(headers),
    body,
  });
  if (!response.ok) {
    throw new Error(`Request failed for ${url} (${response.status})`);
  }
  return response.text();
}

export async function fetchJson(url, { fetchImpl = fetch, headers = {}, method = "GET", body } = {}) {
  const response = await fetchImpl(url, {
    method,
    headers: buildHeaders(headers),
    body,
  });
  if (!response.ok) {
    throw new Error(`Request failed for ${url} (${response.status})`);
  }
  return response.json();
}
