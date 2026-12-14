"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import {
  type HostBridge,
  type HostBridgeOptions,
  createHostBridge,
} from "./host-bridge"
import type { PlaiTheme } from "./types"

export type UsePlaiHostOptions = Pick<HostBridgeOptions, "hostOrigin"> & {
  /**
   * Toggle the `dark` class on `<html>` with the host's theme, so Tailwind's
   * `dark:` variants (and portaled content) follow it. Default `false`.
   */
  toggleDarkClass?: boolean
}

export type PlaiHost = {
  /** Instance id from the iframe URL, `null` until mounted or outside PLai. */
  instanceId: string | null
  /**
   * Current app session token, `""` until the host sends it. The hook asks the
   * host for it on mount and keeps it fresh when the host refreshes it.
   */
  sessionToken: string
  /** Host theme. `"light"` until the real one is known. */
  theme: PlaiTheme
  /** `true` once the initial theme was applied; hide content until then to avoid a flash. */
  themeReady: boolean
  /** Ask the host for a fresh token (falls back to the current one after 3 s). */
  requestFreshToken(): Promise<string>
  ready(): void
  loading(): void
  idle(): void
  error(message?: string): void
  notification(count: number): void
  minimize(): void
}

function initialToken(): string {
  if (typeof window === "undefined") return ""
  return new URLSearchParams(window.location.search).get("token") ?? ""
}

/** How long the mount-time token request waits for the host. */
const INITIAL_TOKEN_TIMEOUT_MS = 10_000

/**
 * React binding of the host bridge. Use it once, near the root of the app.
 * It tells the host when the theme is applied (`app:theme-ready`), asks for
 * the current theme and, when the iframe URL carries none, for the session
 * token, and keeps `sessionToken` and `theme` up to date.
 */
export function usePlaiHost(options: UsePlaiHostOptions = {}): PlaiHost {
  const { toggleDarkClass = false } = options
  const hostOrigin = Array.isArray(options.hostOrigin)
    ? options.hostOrigin.join(" ")
    : options.hostOrigin

  const bridgeRef = useRef<HostBridge | null>(null)
  const [instanceId, setInstanceId] = useState<string | null>(null)
  // The token is not rendered, so reading it during the first render is safe.
  const [sessionToken, setSessionToken] = useState(initialToken)
  // The theme is rendered: start from the server's value and update after mount,
  // otherwise hydration would keep the server's "light".
  const [theme, setTheme] = useState<PlaiTheme>("light")
  const [themeReady, setThemeReady] = useState(false)

  // Created on first use, so calls made from children's mount effects (which run
  // before this hook's own effect) are not lost.
  const getBridge = useCallback((): HostBridge | null => {
    if (typeof window === "undefined") return null
    if (!bridgeRef.current) {
      bridgeRef.current = createHostBridge({
        hostOrigin: hostOrigin?.split(" "),
      })
    }
    return bridgeRef.current
  }, [hostOrigin])

  useEffect(() => {
    const bridge = getBridge()
    if (!bridge) return
    setInstanceId(bridge.instanceId)
    setSessionToken(bridge.getToken())
    const initialTheme = bridge.getTheme()
    if (initialTheme) setTheme(initialTheme)
    setThemeReady(true)

    const offToken = bridge.onToken(setSessionToken)
    const offTheme = bridge.onTheme(setTheme)
    bridge.themeReady()
    // The host may have sent its theme before this listener existed: ask again.
    bridge.requestTheme()
    // The PLai dashboard does not put the session token in the iframe URL: the
    // app asks for it and the host answers with host:token, which the
    // listener above stores.
    if (!bridge.getToken()) {
      void bridge.requestToken({ timeoutMs: INITIAL_TOKEN_TIMEOUT_MS })
    }

    return () => {
      offToken()
      offTheme()
      bridge.destroy()
      if (bridgeRef.current === bridge) bridgeRef.current = null
    }
  }, [getBridge])

  useEffect(() => {
    if (!toggleDarkClass) return
    document.documentElement.classList.toggle("dark", theme === "dark")
  }, [theme, toggleDarkClass])

  const requestFreshToken = useCallback(async () => {
    const bridge = getBridge()
    return bridge ? bridge.requestToken() : sessionToken
  }, [getBridge, sessionToken])

  return {
    instanceId,
    sessionToken,
    theme,
    themeReady,
    requestFreshToken,
    ready: useCallback(() => getBridge()?.ready(), [getBridge]),
    loading: useCallback(() => getBridge()?.loading(), [getBridge]),
    idle: useCallback(() => getBridge()?.idle(), [getBridge]),
    error: useCallback(
      (message?: string) => getBridge()?.error(message),
      [getBridge],
    ),
    notification: useCallback(
      (count: number) => getBridge()?.notification(count),
      [getBridge],
    ),
    minimize: useCallback(() => getBridge()?.minimize(), [getBridge]),
  }
}
