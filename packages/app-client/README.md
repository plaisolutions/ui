# @plaisolutions/app-client

Helpers to build **PLai Apps**: web apps that open inside the PLai dashboard, in
an iframe, for the users of a project.

- **`@plaisolutions/app-client/server`**: on your server, check who opened the
  app, read its config and call PLai on behalf of the user.
- **`@plaisolutions/app-client`**: in the browser, talk to the PLai dashboard
  (ready state, theme, fresh session tokens).
- **`@plaisolutions/app-client/react`**: the same, as a React hook.

## Install

```bash
npm install @plaisolutions/app-client
```

## How a PLai App is opened

1. A project member clicks your app in PLai.
2. PLai creates an **app session** (a token valid for 1 hour, tied to the app,
   the project and the user) and loads your app's URL in an iframe:

   ```text
   https://your-app.example.com/embed?instanceId=<id>&theme=light
   ```

   The session token is **not** in the URL, so it never ends up in server or
   proxy logs.
3. Your app asks the dashboard for the token (`app:request-token`) and gets it
   over `postMessage` (`host:token`). `usePlaiHost` does this for you on mount.
4. Your app sends the token to its own server (`Authorization: Bearer`), which
   verifies it with PLai and gets the user, their role in the project and the
   app's config for this project.
5. While the app is open, the dashboard keeps the token fresh and tells the
   app when the theme changes.

## Server

```ts
import { createAppServerClient, getSessionToken } from "@plaisolutions/app-client/server"

const plai = createAppServerClient({ apiUrl: process.env.PLAI_API_URL! })
```

### Verify the session

The embed page itself has no token when it renders: verify it in the API
routes the browser calls with it.

```ts
// app/api/session/route.ts (Next.js App Router)
export async function POST(request: Request) {
  const session = await plai.verifySession(getSessionToken(request))
  if (!session) return Response.json({ error: "Unauthorized" }, { status: 401 })

  // Send the browser what it needs to render, never the config.
  return Response.json({ projectId: session.project_id, role: session.role })
}
```

`verifySession` returns `null` for a missing, invalid or expired token, and
throws `PlaiAppApiError` when PLai cannot be reached, so an outage is not
mistaken for a bad token. `session.config` is the app's config for this
project, decrypted: keep it on the server. `getSessionToken` reads
`Authorization: Bearer`, then a `?token=` query parameter.

### Call PLai on behalf of the user

```ts
// app/api/ask/route.ts
export async function POST(request: Request) {
  const token = getSessionToken(request) // Authorization: Bearer <session token>
  const session = await plai.verifySession(token)
  if (!session || !token) return Response.json({ error: "Unauthorized" }, { status: 401 })

  const projectToken = await plai.exchangeProjectToken(token)
  const { question } = await request.json()
  const res = await fetch(
    `${process.env.PLAI_API_URL}/agents/${session.config.agent_id}/invoke`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${projectToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ input: question }),
    },
  )
  return Response.json(await res.json()) // { success, data, error, thread_id, ... }
}
```

The project token acts with the user's own permissions in the project. Use it
only on your server and never send it to the browser.

### Calls without a user: the service key

When the app is installed in a project, PLai shows a **service key** once. Use
it for server-to-server calls that have no user session, for example an
agent's HTTP tool calling your app (`Authorization: Bearer <service key>`):

```ts
import { getBearerToken } from "@plaisolutions/app-client/server"

export async function POST(request: Request) {
  const installation = await plai.getServiceConfig(getBearerToken(request))
  if (!installation) return Response.json({ error: "Invalid key" }, { status: 401 })
  // installation.project_id, installation.config
}
```

### API

| Method | Returns |
| --- | --- |
| `verifySession(token)` | `AppSessionContext \| null` |
| `getConfig(token)` | the app's config for the project |
| `getUser(token)` | `{ id, email, first_name, last_name }` |
| `exchangeProjectToken(token)` | the user's project token |
| `getServiceConfig(serviceKey)` | `{ app_id, project_id, config } \| null` |

Every method except the two that return `null` throws `PlaiAppApiError`
(`status`, `body`) when PLai refuses or fails.

## Browser: the host bridge

```ts
import { createHostBridge } from "@plaisolutions/app-client"

const host = createHostBridge({ hostOrigin: "https://<plai-dashboard-host>" })

host.onTheme((theme) => document.documentElement.classList.toggle("dark", theme === "dark"))
host.themeReady()
host.ready()

// Ask the dashboard for the session token, and again whenever you need a
// fresh one. It resolves with "" if the dashboard does not answer in time.
const token = await host.requestToken({ timeoutMs: 10_000 })
host.onToken((fresh) => { /* the dashboard refreshed it */ })
```

The dashboard sends `host:token` and `host:theme` only to the origin of the
app's registered URL, so your app must be served from that origin (no
redirect to another domain).

Set `hostOrigin` to the PLai dashboard you deploy against: messages from any
other origin are ignored, and the app only posts to that origin. Without it,
the bridge still only accepts messages from the embedding page.

## React

```tsx
"use client"
import { usePlaiHost } from "@plaisolutions/app-client/react"

export function App() {
  const host = usePlaiHost({ hostOrigin: process.env.NEXT_PUBLIC_PLAI_HOST_ORIGIN, toggleDarkClass: true })

  useEffect(() => host.ready(), [host.ready])

  async function ask(question: string) {
    if (!host.sessionToken) return // still waiting for the dashboard
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { Authorization: `Bearer ${host.sessionToken}` },
      body: JSON.stringify({ question }),
    })
    return res.json()
  }

  if (!host.themeReady) return null
  if (!host.sessionToken) return <p>Connecting to PLai…</p>
  // ...
}
```

On mount, `usePlaiHost` asks the dashboard for the session token when the URL
has none. `sessionToken` is `""` until it arrives (outside PLai it stays
empty), then the hook keeps it fresh.

`usePlaiHost` returns `sessionToken`, `theme`, `themeReady`,
`instanceId`, `requestFreshToken()` and the lifecycle calls `ready`,
`loading`, `idle`, `error`, `notification` and `minimize`.

## Messages

| Direction | Type | Meaning |
| --- | --- | --- |
| app → host | `app:ready`, `app:loading`, `app:idle` | state shown in the dashboard |
| app → host | `app:error` | `{ message }` |
| app → host | `app:notification` | `{ count }`: badge on the app |
| app → host | `app:minimize` | minimize the app |
| app → host | `app:theme-ready` | the theme is applied, the iframe can be shown |
| app → host | `app:request-theme`, `app:request-token` | ask for `host:theme` / `host:token` |
| host → app | `host:theme` | `{ theme: "light" \| "dark" }` |
| host → app | `host:token` | `{ token }`: the app session token, first or refreshed |

## Hosting your app

- Allow PLai to frame your embed page, e.g.
  `Content-Security-Policy: frame-ancestors https://<plai-dashboard-host>`.
- The dashboard allows `microphone` and `clipboard-write` and file downloads
  inside the iframe.
