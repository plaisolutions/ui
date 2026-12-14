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
