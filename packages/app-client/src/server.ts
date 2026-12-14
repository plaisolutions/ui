import { PlaiAppApiError } from "./errors"
import type {
  AppServiceConfig,
  AppSessionContext,
  AppSessionUser,
} from "./types"

export { PlaiAppApiError } from "./errors"
export type {
  AppServiceConfig,
  AppSessionContext,
  AppSessionUser,
  PlaiAppRole,
} from "./types"

export type AppServerClientOptions = {
  /** PLai API base URL, e.g. `https://api.plaisolutions.com`. */
  apiUrl: string
  /** Custom `fetch` (tests, instrumentation). Defaults to the global one. */
  fetch?: typeof fetch
}

export type AppServerClient = {
  /**
   * Checks an app session token with PLai and returns who opened the app.
   * Returns `null` when the token is missing, invalid or expired. Throws `PlaiAppApiError` on any other failure
   * (PLai unreachable, 5xx), so an outage is not mistaken for a bad token.
   */
  verifySession(
    token: string | null | undefined,
  ): Promise<AppSessionContext | null>
  /** The installation's decrypted config. Keep it on the server. */
  getConfig(token: string): Promise<Record<string, unknown>>
  /** Name and email of the user behind the session. */
  getUser(token: string): Promise<AppSessionUser>
  /**
   * Exchanges the app session token for the user's project token, accepted by
   * project-scoped PLai endpoints such as `POST /agents/{id}/invoke`. It acts
   * with the user's own permissions: never send it to the browser.
   */
  exchangeProjectToken(token: string): Promise<string>
  /**
   * Resolves an installation from its service key, for server-to-server calls
   * with no user session (e.g. an agent's HTTP tool calling your app).
   * Returns `null` when the key is not valid.
   */
  getServiceConfig(
    serviceKey: string | null | undefined,
  ): Promise<AppServiceConfig | null>
}

/**
 * PLai answers 401 when a session token or service key is not accepted. Any
 * other error (including a 404 from a wrong `apiUrl`) is reported as a failure.
 */
const REJECTED = new Set([401])

export function createAppServerClient(
  options: AppServerClientOptions,
): AppServerClient {
  const apiUrl = options.apiUrl?.replace(/\/+$/, "")
  if (!apiUrl) throw new Error("createAppServerClient: `apiUrl` is required")
  const doFetch = options.fetch ?? globalThis.fetch

  async function call(path: string, init: RequestInit): Promise<Response> {
    let res: Response
    try {
      res = await doFetch(`${apiUrl}${path}`, { cache: "no-store", ...init })
    } catch (cause) {
      throw new PlaiAppApiError(`PLai API request failed: ${path}`, { cause })
    }
    return res
  }

  async function fail(path: string, res: Response): Promise<never> {
    const body = await res.text().catch(() => undefined)
    throw new PlaiAppApiError(`PLai API ${path} answered ${res.status}`, {
      status: res.status,
      body,
    })
  }

  function sessionPost(path: string, token: string): Promise<Response> {
    return call(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    })
  }

  return {
    async verifySession(token) {
      if (!token) return null
      const path = "/apps/session/verify"
      const res = await sessionPost(path, token)
      if (REJECTED.has(res.status)) return null
      if (!res.ok) return fail(path, res)
      const context = (await res.json()) as AppSessionContext
      return { ...context, config: context.config ?? {} }
    },

    async getConfig(token) {
      const path = "/apps/session/config"
      const res = await sessionPost(path, token)
      if (!res.ok) return fail(path, res)
      const data = (await res.json()) as { config?: Record<string, unknown> }
      return data.config ?? {}
    },

    async getUser(token) {
      const path = "/apps/session/user"
      const res = await sessionPost(path, token)
      if (!res.ok) return fail(path, res)
      const user = (await res.json()) as AppSessionUser
      return {
        ...user,
        first_name: user.first_name ?? null,
        last_name: user.last_name ?? null,
      }
    },

    async exchangeProjectToken(token) {
      const path = "/apps/session/project-token"
      const res = await sessionPost(path, token)
      if (!res.ok) return fail(path, res)
      const { token: projectToken } = (await res.json()) as { token: string }
      return projectToken
    },

    async getServiceConfig(serviceKey) {
      if (!serviceKey) return null
      const path = "/apps/service-config"
      const res = await call(path, {
        method: "GET",
        headers: { "X-App-Service-Key": serviceKey },
      })
      if (REJECTED.has(res.status)) return null
      if (!res.ok) return fail(path, res)
      const data = (await res.json()) as AppServiceConfig
      return { ...data, config: data.config ?? {} }
    },
  }
}

/** The token of an `Authorization: Bearer <token>` header, or `null`. */
export function getBearerToken(request: Request): string | null {
  const header = request.headers.get("authorization") ?? ""
  const match = /^Bearer\s+(.+)$/i.exec(header.trim())
  return match ? match[1].trim() : null
}

/**
 * The app session token of a request to your app: the `Authorization: Bearer`
 * header if present, otherwise the `token` query parameter that PLai adds to
 * the iframe URL. Prefer the header for your own API calls, so the token does
 * not end up in access logs.
 */
export function getSessionToken(
  source: Request | URL | URLSearchParams | string,
): string | null {
  if (source instanceof URLSearchParams) return source.get("token")
  if (source instanceof URL) return source.searchParams.get("token")
  if (typeof source === "string") {
    return new URL(source, "http://localhost").searchParams.get("token")
  }
  return getBearerToken(source) ?? new URL(source.url).searchParams.get("token")
}
