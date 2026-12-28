/** Crawl-time contracts (PRD 5.2). Kept transport-agnostic so the engine can
 * be driven by a real fetch in the offscreen doc or a mock in tests. */

export interface FetchResult {
  /** The URL we requested. */
  readonly url: string;
  /** The URL after redirects — used for auth-wall and canonical detection. */
  readonly finalUrl: string;
  readonly status: number;
  /** Response body, or null for non-HTML / error responses. */
  readonly html: string | null;
  readonly etag: string | undefined;
  readonly lastmod: string | undefined;
  /** `X-Robots-Tag` header verbatim, when present (PRD 5.2.4). */
  readonly robotsTag?: string | undefined;
  /** The `tdm-reservation` header: "1" refuses text and data mining. */
  readonly tdmReservation?: string | undefined;
}

/** A blocked-on-auth signal surfaced to the UI (PRD 5.2.8). */
export interface AuthWall {
  readonly host: string;
  readonly kind: "session" | "basic";
}

/**
 * Cache validators from a previous crawl, sent as a conditional request so an
 * unchanged page costs a 304 with no body instead of a full download
 * (PRD 5.6.5).
 */
export interface Validators {
  readonly etag: string | undefined;
  readonly lastmod: string | undefined;
}

export type Fetcher = (url: string, validators?: Validators) => Promise<FetchResult>;

/** Extract in-page links from HTML relative to `baseUrl`. Injected so the
 * engine stays DOM-free and testable; the offscreen impl uses DOMParser. */
export type LinkExtractor = (html: string, baseUrl: string) => string[];
