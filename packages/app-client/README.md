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
   https://your-app.example.com/embed?token=<session token>&instanceId=<id>&theme=light
   ```

3. Your server verifies the token with PLai and gets the user, their role in
   the project and the app's config for this project.
4. While the app is open, the dashboard keeps the token fresh and tells the
   app when the theme changes, through `postMessage`.

## Server

```ts
import { createAppServerClient, getSessionToken } from "@plaisolutions/app-client/server"

const plai = createAppServerClient({ apiUrl: process.env.PLAI_API_URL! })
```

### Verify the session

```ts
// app/embed/page.tsx (Next.js App Router)
export default async function Embed({ searchParams }) {
  const { token } = await searchParams
  const session = await plai.verifySession(token)
  if (!session) return <p>Invalid or expired session. Open the app again from PLai.</p>

  return <App projectId={session.project_id} role={session.role} />
}
```

`verifySession` returns `null` for a missing, invalid or expired token, and
throws `PlaiAppApiError` when PLai cannot be reached, so an outage is not
mistaken for a bad token. `session.config` is the app's config for this
project, decrypted: keep it on the server.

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

// Before calling your own API, make sure the token is still fresh:
const token = await host.requestToken()
```

> **Known limitation.** Today the PLai dashboard only sends `host:token` and
> `host:theme` to PLai's own apps host. An app served from another origin gets
> its initial token and theme from the iframe URL, but no refreshed token
> (sessions last 1 hour) and no live theme changes, and `requestToken()` waits
> its full timeout before returning the current token. This is being fixed in
> the dashboard; the bridge needs no change for it.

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
    const res = await fetch("/api/ask", {
      method: "POST",
      headers: { Authorization: `Bearer ${host.sessionToken}` },
      body: JSON.stringify({ question }),
    })
    return res.json()
  }

  if (!host.themeReady) return null
  // ...
}
```

`usePlaiHost` returns `sessionToken` (kept fresh), `theme`, `themeReady`,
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
| host → app | `host:token` | `{ token }`: a fresh app session token |

## Hosting your app

- Allow PLai to frame your embed page, e.g.
  `Content-Security-Policy: frame-ancestors https://<plai-dashboard-host>`.
- The dashboard allows `microphone` and `clipboard-write` and file downloads
  inside the iframe.
