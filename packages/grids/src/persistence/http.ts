import { LayoutError, type LayoutRemote } from "./store.js"

/** `HeadersInit`, spelled so that it also exists without the DOM's types. */
type Headed = NonNullable<RequestInit["headers"]>

export interface HttpRemoteOptions {
  /** The address for a key. A string gets the encoded key appended. */
  readonly url: string | ((key: string) => string)
  /** Sent with every request. A function runs each time, for fresh tokens. */
  readonly headers?: Headed | (() => Headed | Promise<Headed>) | undefined
  readonly credentials?: RequestInit["credentials"] | undefined
  /** Default: the global `fetch`. */
  readonly fetch?: typeof fetch | undefined
}

/** Browsers cap the total body of requests that outlive the page at 64 KiB. */
const KEEPALIVE_LIMIT = 60_000

function check(response: Response): Response {
  const { ok, status } = response

  if (ok) return response

  // Following one would turn our PUT into a GET, and call the page it leads to,
  // usually a login form, a successful save.
  if (response.type === "opaqueredirect" || (status >= 300 && status < 400)) {
    throw new LayoutError("refused", "the layout server redirected the request")
  }

  const message = `the layout server answered ${status}`

  if (status === 409 || status === 412) {
    throw new LayoutError("conflict", message)
  }

  const passing = status >= 500 || status === 408 || status === 429

  throw new LayoutError(passing ? "unavailable" : "refused", message)
}

function revisionOf(response: Response): { revision?: string } {
  const revision = response.headers.get("etag")

  return revision ? { revision } : {}
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text()

  try {
    return JSON.parse(text) as unknown
  } catch {
    // The parser's own message quotes the body, which may be private.
    throw new LayoutError("invalid", "the layout server did not answer in JSON")
  }
}

const expectation = (
  revision: string | null | undefined,
): Record<string, string> => {
  if (revision === undefined) return {}

  return revision === null ? { "If-None-Match": "*" } : { "If-Match": revision }
}

const bytesIn = (text: string): number => new TextEncoder().encode(text).length

/**
 * Layouts over plain HTTP: `GET` and `PUT` of a JSON record per key.
 *
 * 404 means nothing is stored. If the server sends an `ETag`, saves carry it back
 * as `If-Match`, first saves send `If-None-Match: *`, and a 409 or 412 answer is
 * reported as a conflict.
 */
export function httpRemote(options: HttpRemoteOptions): LayoutRemote {
  const { url, headers, credentials } = options
  // A relative address means the one on this page, wherever people go next.
  const { document } = globalThis as { document?: { baseURI: string } }
  const base = document?.baseURI
  const address = (key: string): string => {
    const target =
      typeof url === "function" ? url(key) : url + encodeURIComponent(key)

    return base === undefined ? target : new URL(target, base).href
  }

  const request = async (
    key: string,
    init: RequestInit,
    extra: Record<string, string>,
  ): Promise<Response> => {
    const shared = typeof headers === "function" ? await headers() : headers
    const merged = new Headers(shared)

    // These are ours to decide on, for each request.
    merged.delete("If-Match")
    merged.delete("If-None-Match")

    for (const [name, value] of Object.entries(extra)) merged.set(name, value)
    const send = options.fetch ?? fetch

    return send(address(key), {
      redirect: "manual",
      ...init,
      headers: merged,
      ...(credentials ? { credentials } : {}),
    })
  }

  return {
    address,
    async load(key, { signal }) {
      const response = await request(
        key,
        // From the server itself: a cached layout looks like nobody changed it.
        { signal, cache: "no-store" },
        { Accept: "application/json" },
      )

      if (response.status === 404 || response.status === 204) return undefined
      check(response)

      return {
        record: await readJson(response),
        ...revisionOf(response),
      }
    },
    async save(key, record, { signal, revision, keepalive }) {
      const body = JSON.stringify(record)

      return revisionOf(
        check(
          await request(
            key,
            {
              method: "PUT",
              body,
              signal,
              keepalive: keepalive && bytesIn(body) < KEEPALIVE_LIMIT,
            },
            {
              "Content-Type": "application/json",
              ...expectation(revision),
            },
          ),
        ),
      )
    },
  }
}
