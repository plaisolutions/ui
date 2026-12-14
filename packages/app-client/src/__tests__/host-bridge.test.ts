import { describe, expect, it, vi } from "vitest"
import { createHostBridge } from "../host-bridge"

type Listener = (event: MessageEvent) => void

/** A window embedded in an iframe, with a parent we can observe. */
function fakeWindow(search: string) {
  const listeners = new Set<Listener>()
  const parent = { postMessage: vi.fn() }
  const win = {
    location: { search },
    parent,
    top: parent,
    addEventListener: (_: string, l: Listener) => listeners.add(l),
    removeEventListener: (_: string, l: Listener) => listeners.delete(l),
  } as { self?: unknown }
  win.self = win
  const deliver = (
    data: unknown,
    origin = "https://plai.example.com",
    source: unknown = parent,
  ) => {
    for (const l of listeners)
      l({ data, origin, source } as unknown as MessageEvent)
  }
  return { win: win as unknown as Window, parent, deliver, listeners }
}

const SEARCH = "?token=t0&instanceId=inst_1&theme=dark"

describe("createHostBridge", () => {
  it("reads the instance, token and theme from the iframe URL", () => {
    const { win } = fakeWindow(SEARCH)
    const bridge = createHostBridge({ window: win })
    expect(bridge.instanceId).toBe("inst_1")
    expect(bridge.inIframe).toBe(true)
    expect(bridge.getToken()).toBe("t0")
    expect(bridge.getTheme()).toBe("dark")
  })

  it("posts lifecycle events to the parent", () => {
    const { win, parent } = fakeWindow(SEARCH)
    const bridge = createHostBridge({ window: win })
    bridge.ready()
    bridge.notification(3)
    bridge.error("nope")
    expect(parent.postMessage.mock.calls).toEqual([
      [{ source: "plai-app", instanceId: "inst_1", type: "app:ready" }, "*"],
      [
        {
          source: "plai-app",
          instanceId: "inst_1",
          type: "app:notification",
          payload: { count: 3 },
        },
        "*",
      ],
      [
        {
          source: "plai-app",
          instanceId: "inst_1",
          type: "app:error",
          payload: { message: "nope" },
        },
        "*",
      ],
    ])
  })

  it("posts only to the host origin when exactly one is configured", () => {
    const { win, parent } = fakeWindow(SEARCH)
    createHostBridge({
      window: win,
      hostOrigin: "https://plai.example.com/dashboard",
    }).ready()
    expect(parent.postMessage.mock.calls[0][1]).toBe("https://plai.example.com")
  })

  it("does not post without an instance id", () => {
    const { win, parent } = fakeWindow("?token=t0")
    createHostBridge({ window: win }).ready()
    expect(parent.postMessage).not.toHaveBeenCalled()
  })

  it("applies tokens and themes pushed by the host", () => {
    const { win, deliver } = fakeWindow(SEARCH)
    const bridge = createHostBridge({ window: win })
    const onToken = vi.fn()
    const onTheme = vi.fn()
    bridge.onToken(onToken)
    bridge.onTheme(onTheme)
    deliver({ source: "plai-host", type: "host:token", token: "t1" })
    deliver({ source: "plai-host", type: "host:theme", theme: "light" })
    deliver({ source: "plai-host", type: "host:theme", theme: "purple" })
    expect(bridge.getToken()).toBe("t1")
    expect(bridge.getTheme()).toBe("light")
    expect(onToken).toHaveBeenCalledWith("t1")
    expect(onTheme).toHaveBeenCalledTimes(1)
  })

  it("ignores messages from other windows or disallowed origins", () => {
    const { win, deliver } = fakeWindow(SEARCH)
    const bridge = createHostBridge({
      window: win,
      hostOrigin: "https://plai.example.com",
    })
    const message = { source: "plai-host", type: "host:token", token: "evil" }
    deliver(message, "https://plai.example.com", {})
    deliver(message, "https://evil.example.com")
    deliver({ source: "other", type: "host:token", token: "evil" })
    expect(bridge.getToken()).toBe("t0")
  })

  it("resolves requestToken with the host's answer", async () => {
    const { win, parent, deliver } = fakeWindow(SEARCH)
    const bridge = createHostBridge({ window: win })
    const pending = bridge.requestToken()
    expect(parent.postMessage.mock.calls[0][0].type).toBe("app:request-token")
    deliver({ source: "plai-host", type: "host:token", token: "fresh" })
    await expect(pending).resolves.toBe("fresh")
  })

  it("falls back to the current token when the host does not answer", async () => {
    vi.useFakeTimers()
    const { win } = fakeWindow(SEARCH)
    const pending = createHostBridge({ window: win }).requestToken({
      timeoutMs: 50,
    })
    vi.advanceTimersByTime(50)
    await expect(pending).resolves.toBe("t0")
    vi.useRealTimers()
  })

  it("stops listening after destroy", () => {
    const { win, listeners } = fakeWindow(SEARCH)
    createHostBridge({ window: win }).destroy()
    expect(listeners.size).toBe(0)
  })
})
