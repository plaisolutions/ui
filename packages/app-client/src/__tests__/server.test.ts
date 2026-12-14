import { describe, expect, it, vi } from "vitest"
import {
  PlaiAppApiError,
  createAppServerClient,
  getBearerToken,
  getSessionToken,
} from "../server"

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function clientWith(response: Response | Error) {
  const fetch = vi.fn(async () => {
    if (response instanceof Error) throw response
    return response
  })
  const client = createAppServerClient({
    apiUrl: "https://api.example.com/",
    fetch: fetch as unknown as typeof globalThis.fetch,
  })
  return { client, fetch }
}

const context = {
  app_id: "app_1",
  project_id: "proj_1",
  user_id: "user_1",
  org_id: "org_1",
  role: "ADMIN",
  config: { agent_id: "agent_1" },
}

describe("createAppServerClient", () => {
  it("requires apiUrl", () => {
    expect(() => createAppServerClient({ apiUrl: "" })).toThrow(/apiUrl/)
  })

  it("verifies a session with a POST and the token in the Authorization header", async () => {
    const { client, fetch } = clientWith(jsonResponse(context))
    await expect(client.verifySession("tok")).resolves.toEqual(context)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.example.com/apps/session/verify")
    expect(init.method).toBe("POST")
    expect(init.headers).toEqual({ Authorization: "Bearer tok" })
    expect(url).not.toContain("tok")
  })

  it("returns null for a missing or rejected token", async () => {
    const { client, fetch } = clientWith(
      jsonResponse({ detail: "expired" }, 401),
    )
    await expect(client.verifySession(undefined)).resolves.toBeNull()
    expect(fetch).not.toHaveBeenCalled()
    await expect(client.verifySession("tok")).resolves.toBeNull()
  })

  it("throws on a server error instead of reporting a bad session", async () => {
    const { client } = clientWith(new Response("boom", { status: 502 }))
    const error = await client.verifySession("tok").catch((e) => e)
    expect(error).toBeInstanceOf(PlaiAppApiError)
    expect(error.status).toBe(502)
    expect(error.body).toBe("boom")
  })

  it("throws on a 404, which usually means a wrong apiUrl", async () => {
    const { client } = clientWith(new Response("Not Found", { status: 404 }))
    await expect(client.verifySession("tok")).rejects.toMatchObject({
      status: 404,
    })
  })

  it("throws when PLai is unreachable", async () => {
    const { client } = clientWith(new TypeError("fetch failed"))
    await expect(client.verifySession("tok")).rejects.toBeInstanceOf(
      PlaiAppApiError,
    )
  })

  it("unwraps the config", async () => {
    const { client } = clientWith(jsonResponse({ config: { a: 1 } }))
    await expect(client.getConfig("tok")).resolves.toEqual({ a: 1 })
  })

  it("returns the session user with null names when absent", async () => {
    const { client } = clientWith(
      jsonResponse({ id: "u", email: "u@example.com" }),
    )
    await expect(client.getUser("tok")).resolves.toEqual({
      id: "u",
      email: "u@example.com",
      first_name: null,
      last_name: null,
    })
  })

  it("exchanges the session for a project token", async () => {
    const { client, fetch } = clientWith(
      jsonResponse({ token: "project-token" }),
    )
    await expect(client.exchangeProjectToken("tok")).resolves.toBe(
      "project-token",
    )
    expect((fetch.mock.calls[0] as unknown as [string])[0]).toBe(
      "https://api.example.com/apps/session/project-token",
    )
  })

  it("surfaces a refused exchange as an error", async () => {
    const { client } = clientWith(jsonResponse({ detail: "not a member" }, 403))
    await expect(client.exchangeProjectToken("tok")).rejects.toMatchObject({
      status: 403,
    })
  })

  it("resolves a service key with the X-App-Service-Key header", async () => {
    const body = { app_id: "app_1", project_id: "proj_1", config: { x: true } }
    const { client, fetch } = clientWith(jsonResponse(body))
    await expect(client.getServiceConfig("key")).resolves.toEqual(body)
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe("https://api.example.com/apps/service-config")
    expect(init.headers).toEqual({ "X-App-Service-Key": "key" })
  })

  it("returns null for an invalid service key", async () => {
    const { client } = clientWith(
      jsonResponse({ detail: "Invalid app service key" }, 401),
    )
    await expect(client.getServiceConfig("bad")).resolves.toBeNull()
    await expect(client.getServiceConfig("")).resolves.toBeNull()
  })
})

describe("token helpers", () => {
  it("reads a bearer token", () => {
    const request = new Request("https://app.example.com/api", {
      headers: { Authorization: "Bearer abc" },
    })
    expect(getBearerToken(request)).toBe("abc")
    expect(
      getBearerToken(new Request("https://app.example.com/api")),
    ).toBeNull()
  })

  it("prefers the Authorization header, then the token query parameter", () => {
    const withHeader = new Request("https://app.example.com/api?token=query", {
      headers: { Authorization: "Bearer header" },
    })
    expect(getSessionToken(withHeader)).toBe("header")
    expect(
      getSessionToken(new Request("https://app.example.com/embed?token=query")),
    ).toBe("query")
    expect(getSessionToken("/embed?token=t1")).toBe("t1")
    expect(getSessionToken(new URL("https://x.dev/?token=t2"))).toBe("t2")
    expect(getSessionToken(new URLSearchParams("token=t3"))).toBe("t3")
    expect(getSessionToken("/embed")).toBeNull()
  })
})
