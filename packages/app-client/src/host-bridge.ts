import type {
  PlaiAppEventType,
  PlaiAppMessage,
  PlaiHostMessage,
  PlaiTheme,
} from "./types"

export type HostBridgeOptions = {
  /**
   * Origin(s) of the PLai dashboard that embeds the app, e.g.
   * `https://app.plaisolutions.com`. When set, messages from any other origin
   * are ignored and, if there is exactly one, the app only posts to it.
   * Recommended in production.
   */
  hostOrigin?: string | string[]
  /** Window to use (tests). Defaults to the global `window`. */
  window?: Window
}

export type HostBridge = {
  /** Instance id PLai put in the iframe URL (`?instanceId=`), or `null`. */
  readonly instanceId: string | null
  /** `true` when the app runs inside an iframe. Outside one, sends are no-ops. */
  readonly inIframe: boolean
  /** Latest app session token: from the URL first, then from the host. */
  getToken(): string
  /** Latest theme: from the URL (`?theme=`) first, then from the host. */
  getTheme(): PlaiTheme | null

  /** The app finished loading. */
  ready(): void
  /** The app is busy (the host shows a loading state). */
  loading(): void
  /** The app is idle. */
  idle(): void
  /** The app hit an error it cannot recover from. */
  error(message?: string): void
  /** Badge count shown on the app in the host's tray (0 clears it). */
  notification(count: number): void
  /** Ask the host to minimize the app. */
  minimize(): void
  /** The app applied its theme: the host can stop hiding the iframe. */
  themeReady(): void
  /** Ask the host to send its current theme. */
  requestTheme(): void
  /**
   * Ask the host for a fresh session token. Resolves with it, or with the
   * current token if the host does not answer within `timeoutMs`.
   */
  requestToken(options?: { timeoutMs?: number }): Promise<string>

  /** Called with each token the host pushes. Returns an unsubscribe function. */
  onToken(listener: (token: string) => void): () => void
  /** Called with each theme the host pushes. Returns an unsubscribe function. */
  onTheme(listener: (theme: PlaiTheme) => void): () => void
  /** Stop listening to the host. */
  destroy(): void
}

function parseTheme(value: string | null): PlaiTheme | null {
  return value === "light" || value === "dark" ? value : null
}

/** `true` when running inside an iframe (or when that cannot be checked). */
export function isInIframe(
  win: Window | undefined = globalThis.window,
): boolean {
  if (!win) return false
  try {
    return win.self !== win.top
  } catch {
    return true
  }
}

/**
 * Connects an app running in a PLai iframe with the host dashboard.
 * Call it in the browser only; in React use `usePlaiHost` instead.
 */
export function createHostBridge(options: HostBridgeOptions = {}): HostBridge {
  const win = options.window ?? globalThis.window
  if (!win) throw new Error("createHostBridge must run in the browser")

  const origins = options.hostOrigin
    ? (Array.isArray(options.hostOrigin)
        ? options.hostOrigin
        : [options.hostOrigin]
      ).map((origin) => new URL(origin).origin)
    : null
  const targetOrigin = origins?.length === 1 ? origins[0] : "*"

  const params = new URLSearchParams(win.location.search)
  const instanceId = params.get("instanceId")
  const inIframe = isInIframe(win)
  let token = params.get("token") ?? ""
  let theme = parseTheme(params.get("theme"))

  const tokenListeners = new Set<(token: string) => void>()
  const themeListeners = new Set<(theme: PlaiTheme) => void>()

  function onMessage(event: MessageEvent) {
    // Only the embedding page may talk to the app, and only from an allowed origin.
    if (event.source !== win.parent || event.source === win) return
    if (origins && !origins.includes(event.origin)) return
    const data = event.data as PlaiHostMessage | null
    if (!data || typeof data !== "object" || data.source !== "plai-host") return

    if (
      data.type === "host:token" &&
      typeof data.token === "string" &&
      data.token
    ) {
      token = data.token
      for (const listener of tokenListeners) listener(token)
    } else if (data.type === "host:theme") {
      const next = parseTheme(data.theme)
      if (!next) return
      theme = next
      for (const listener of themeListeners) listener(next)
    }
  }
  win.addEventListener("message", onMessage)

  function send(type: PlaiAppEventType, payload?: PlaiAppMessage["payload"]) {
    if (!inIframe || !instanceId) return
    const message: PlaiAppMessage = { source: "plai-app", instanceId, type }
    if (payload) message.payload = payload
    win.parent.postMessage(message, targetOrigin)
  }

  function subscribe<T>(
    set: Set<(value: T) => void>,
    listener: (value: T) => void,
  ) {
    set.add(listener)
    return () => {
      set.delete(listener)
    }
  }

  return {
    instanceId,
    inIframe,
    getToken: () => token,
    getTheme: () => theme,
    ready: () => send("app:ready"),
    loading: () => send("app:loading"),
    idle: () => send("app:idle"),
    error: (message) => send("app:error", message ? { message } : undefined),
    notification: (count) => send("app:notification", { count }),
    minimize: () => send("app:minimize"),
    themeReady: () => send("app:theme-ready"),
    requestTheme: () => send("app:request-theme"),
    requestToken({ timeoutMs = 3000 } = {}) {
      if (!inIframe || !instanceId) return Promise.resolve(token)
      return new Promise<string>((resolve) => {
        const unsubscribe = subscribe(tokenListeners, (fresh) => {
          clearTimeout(timer)
          unsubscribe()
          resolve(fresh)
        })
        const timer = setTimeout(() => {
          unsubscribe()
          resolve(token)
        }, timeoutMs)
        send("app:request-token")
      })
    },
    onToken: (listener) => subscribe(tokenListeners, listener),
    onTheme: (listener) => subscribe(themeListeners, listener),
    destroy() {
      win.removeEventListener("message", onMessage)
      tokenListeners.clear()
      themeListeners.clear()
    },
  }
}
