// @vitest-environment jsdom
import { act, render, renderHook } from "@testing-library/react"
import { createElement, useEffect } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { type PlaiHost, usePlaiHost } from "../react"

afterEach(() => {
  window.history.replaceState(null, "", "/")
  document.documentElement.classList.remove("dark")
})

describe("usePlaiHost", () => {
  it("exposes the token and theme from the iframe URL", () => {
    window.history.replaceState(
      null,
      "",
      "/embed?token=t0&instanceId=inst_1&theme=dark",
    )
    const { result } = renderHook(() => usePlaiHost())
    expect(result.current.sessionToken).toBe("t0")
    expect(result.current.theme).toBe("dark")
    expect(result.current.themeReady).toBe(true)
    expect(result.current.instanceId).toBe("inst_1")
  })

  it("toggles the dark class only when asked", () => {
    window.history.replaceState(null, "", "/embed?theme=dark")
    renderHook(() => usePlaiHost())
    expect(document.documentElement.classList.contains("dark")).toBe(false)
    renderHook(() => usePlaiHost({ toggleDarkClass: true }))
    expect(document.documentElement.classList.contains("dark")).toBe(true)
  })

  it("resolves requestFreshToken with the current token outside an iframe", async () => {
    window.history.replaceState(null, "", "/embed?token=t0")
    const { result } = renderHook(() => usePlaiHost())
    let token = ""
    await act(async () => {
      token = await result.current.requestFreshToken()
    })
    expect(token).toBe("t0")
  })
})

describe("usePlaiHost inside an iframe", () => {
  const original = {
    parent: Object.getOwnPropertyDescriptor(window, "parent"),
    top: Object.getOwnPropertyDescriptor(window, "top"),
  }

  function embedIn(parent: { postMessage: ReturnType<typeof vi.fn> }) {
    Object.defineProperty(window, "parent", {
      value: parent,
      configurable: true,
    })
    Object.defineProperty(window, "top", { value: parent, configurable: true })
  }

  function restoreWindow() {
    if (original.parent)
      Object.defineProperty(window, "parent", original.parent)
    if (original.top) Object.defineProperty(window, "top", original.top)
  }

  // jsdom's MessageEvent only takes a real Window as `source`.
  function hostMessage(source: unknown, data: unknown) {
    const event = new Event("message")
    Object.defineProperties(event, {
      source: { value: source },
      origin: { value: "https://dashboard.example" },
      data: { value: data },
    })
    window.dispatchEvent(event)
  }

  function sentTypes(parent: { postMessage: ReturnType<typeof vi.fn> }) {
    return parent.postMessage.mock.calls.map(([message]) => message.type)
  }

  it("asks the host for the token on mount when the URL has none", () => {
    const parent = { postMessage: vi.fn() }
    embedIn(parent)
    window.history.replaceState(null, "", "/embed?instanceId=inst_1&theme=dark")
    try {
      const { result } = renderHook(() => usePlaiHost())
      expect(result.current.sessionToken).toBe("")
      expect(sentTypes(parent)).toContain("app:request-token")

      act(() =>
        hostMessage(parent, {
          source: "plai-host",
          type: "host:token",
          token: "from-host",
        }),
      )
      expect(result.current.sessionToken).toBe("from-host")
    } finally {
      restoreWindow()
    }
  })

  it("does not ask for the token when the URL already has one", () => {
    const parent = { postMessage: vi.fn() }
    embedIn(parent)
    window.history.replaceState(null, "", "/embed?token=t0&instanceId=inst_1")
    try {
      const { result } = renderHook(() => usePlaiHost())
      expect(result.current.sessionToken).toBe("t0")
      expect(sentTypes(parent)).not.toContain("app:request-token")
    } finally {
      restoreWindow()
    }
  })

  it("does not lose calls made from a child's mount effect", () => {
    const parent = { postMessage: vi.fn() }
    const original = {
      parent: Object.getOwnPropertyDescriptor(window, "parent"),
      top: Object.getOwnPropertyDescriptor(window, "top"),
    }
    Object.defineProperty(window, "parent", {
      value: parent,
      configurable: true,
    })
    Object.defineProperty(window, "top", { value: parent, configurable: true })
    window.history.replaceState(null, "", "/embed?token=t0&instanceId=inst_1")
    try {
      function Child({ host }: { host: PlaiHost }) {
        useEffect(() => host.ready(), [host.ready])
        return null
      }
      function Root() {
        const host = usePlaiHost()
        return createElement(Child, { host })
      }
      render(createElement(Root))
      const types = parent.postMessage.mock.calls.map(
        ([message]) => message.type,
      )
      expect(types[0]).toBe("app:ready")
      expect(types).toContain("app:theme-ready")
      expect(types).toContain("app:request-theme")
    } finally {
      if (original.parent)
        Object.defineProperty(window, "parent", original.parent)
      if (original.top) Object.defineProperty(window, "top", original.top)
    }
  })
})
