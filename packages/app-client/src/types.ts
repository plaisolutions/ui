// ── Session ──────────────────────────────────────────────────────────────────

/** Project role of the user who opened the app. */
export type PlaiAppRole = "OWNER" | "ADMIN" | "MEMBER" | "VIEWER"

/**
 * Who opened the app, and where. Returned by `verifySession` once PLai has
 * checked the app session token.
 */
export type AppSessionContext = {
  app_id: string
  project_id: string
  user_id: string
  org_id: string
  role: PlaiAppRole
  /** The installation's config, decrypted. Treat it as a secret. */
  config: Record<string, unknown>
}

/** Public profile of the user behind an app session. */
export type AppSessionUser = {
  id: string
  email: string
  first_name: string | null
  last_name: string | null
}

/**
 * The installation an app service key belongs to, with its config. For
 * server-to-server calls that have no user session (e.g. an agent's HTTP tool).
 */
export type AppServiceConfig = {
  app_id: string
  project_id: string
  config: Record<string, unknown>
}

// ── Host bridge (postMessage) ────────────────────────────────────────────────

export type PlaiTheme = "light" | "dark"

/** Events the app sends to the PLai host. */
export type PlaiAppEventType =
  | "app:ready"
  | "app:loading"
  | "app:idle"
  | "app:error"
  | "app:notification"
  | "app:minimize"
  | "app:request-token"
  | "app:request-theme"
  | "app:theme-ready"

/** Message posted by the app to `window.parent`. */
export type PlaiAppMessage = {
  source: "plai-app"
  instanceId: string
  type: PlaiAppEventType
  payload?: {
    /** `app:notification`: badge count shown on the app in the tray. */
    count?: number
    /** `app:error`: human readable error. */
    message?: string
  }
}

/** Fresh app session token pushed by the host (on refresh or on request). */
export type PlaiHostTokenMessage = {
  source: "plai-host"
  type: "host:token"
  token: string
}

/** Current theme of the host, pushed on load and whenever it changes. */
export type PlaiHostThemeMessage = {
  source: "plai-host"
  type: "host:theme"
  theme: PlaiTheme
}

export type PlaiHostMessage = PlaiHostTokenMessage | PlaiHostThemeMessage
