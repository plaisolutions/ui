# @plaisolutions/app-client

Helpers to build **PLai Apps**: web apps that open inside the PLai dashboard, in
an iframe, for the users of a project.

- **`@plaisolutions/app-client/server`**: on your server, check who opened the
  app, read its config and call PLai on behalf of the user.
- **`@plaisolutions/app-client`**: in the browser, talk to the PLai dashboard
  (ready state, theme, fresh session tokens). It also has the types and the JSON
  Schema of the [app manifest](#the-app-manifest).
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

The session token only exists while a user has the app open. When something
else needs to call your app's server, such as one of the project's agents
through an HTTP tool, the call carries the installation's **service key**
instead.

- **One per installation.** Each project that installs your app gets its own
  key.
- **It identifies the project.** `getServiceConfig()` turns the key into the
  installation's `project_id` and config. Your app knows which project the
  call is for without reading it from the request.
- **It is a secret.** Anyone with the key can read the installation's config,
  which may hold the app's own secrets (a database URL, an API key).

The service key is not a replacement for the session token: a user in the
dashboard always goes through the app session. The key is only for automated
calls.

#### Getting the key

- **When the app is installed** in a project, PLai shows the key **once**.
  Copy it then: it cannot be read again.
- **If it is lost**, a project admin can rotate it in the app's configuration
  in the project. Rotating creates a new key and the old one stops working
  immediately.

#### Letting an agent call your app

1. In PLai, create a **Credential** of type **Bearer** and paste the key into
   it. Do not put the key in an agent's instructions, in the chat or in your
   repository.
2. Give the agent an **HTTP tool** that calls your app's endpoint and uses that
   credential. Every request then carries
   `Authorization: Bearer <service key>`.
3. In your endpoint, resolve the key with `getServiceConfig()` and act only on
   the project it returns:

```ts
// app/api/tasks/complete/route.ts
import { getBearerToken } from "@plaisolutions/app-client/server"

export async function POST(request: Request) {
  const installation = await plai.getServiceConfig(getBearerToken(request))
  if (!installation) return Response.json({ error: "Invalid service key" }, { status: 401 })

  const { taskId } = await request.json()
  // Scope the write to the key's project, never to a project id from the body.
  await db.tasks.complete({ id: taskId, projectId: installation.project_id })
  return Response.json({ ok: true })
}
```

`getServiceConfig()` returns `null` when the key is missing or PLai rejects
it, and throws `PlaiAppApiError` if PLai cannot be reached.

#### Use cases

- **An agent updates your app.** A task tracker installed in a project exposes
  `POST /api/tasks/complete`. The project's agent marks tasks as done when a
  user asks for it in a conversation, and the user sees the change the next
  time they open the app.
- **An agent reads your app's data.** A reporting app exposes
  `POST /api/reports/summary`. An agent calls it to answer questions such as
  "how did sales go this week?", with the data of its own project only.

In both cases the app needs no per-project setup of its own: the database URL
or any other setting comes from the installation's `config`.

#### Good practices

- Keep the key only in the PLai credential, and never log it.
- The key decides the project. Ignore any project id in the request body, so a
  caller cannot reach another project's data.
- Rotating breaks every tool that uses the old key until you update the
  credential.
- Rotate the key if it may have leaked.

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

## The app manifest

The manifest describes your app to PLai: its name, the page to open in the
iframe and the settings a project admin fills in. Serve it as JSON at a public
URL, by convention `/.well-known/plai-app.json`. An organization admin adds your
app to PLai by pasting that URL: PLai fetches the manifest, shows it to the
admin for review and keeps a copy.

```json
{
  "manifest_version": 1,
  "name": "Ask an Agent",
  "description": "Ask one of your project's agents a question.",
  "icon_url": "https://ask.example.com/icon.png",
  "category": "PRODUCTIVITY",
  "iframe_url": "https://ask.example.com/embed",
  "developer": { "name": "Example Inc.", "url": "https://example.com" },
  "config": [
    {
      "key": "agent_id",
      "label": "Agent",
      "type": "string",
      "required": true,
      "description": "Id or slug of the agent to ask."
    }
  ]
}
```

| Field | Required | Rules |
| --- | --- | --- |
| `manifest_version` | yes | `1`. |
| `name` | yes | 1 to 80 characters. |
| `description` | no | Up to 500 characters. |
| `icon_url` | no | `https`, on the manifest's origin. |
| `category` | no | `ANALYTICS`, `PRODUCTIVITY`, `COMMUNICATION`, `INTEGRATION`, `ORGANIZATION` or `OTHER` (default). |
| `iframe_url` | yes | Absolute `https` URL on the manifest's origin. |
| `developer` | no | `name` and an `https` `url`. Shown to the admin as declared, not verified. |
| `config` | no | Up to 50 fields (below). |

Each `config` field has a `key` (`a-z`, `0-9` and `_`, starting with a letter,
unique), a `label`, a `type` (`string`, `url`, `number`, `boolean` or
`secret`), and optionally `required` (default `true`), a `description` and a
`default` of the field's type. Your server reads the values in
`session.config[key]`. `secret` values (API keys, connection strings) are stored
encrypted, shown as password fields and cannot have a default.

PLai also checks:

- **Same origin.** `iframe_url` and `icon_url` must be on the manifest's
  origin. That origin is the only thing PLai can verify, so it is the domain the
  admin approves and the one that receives the users' session tokens.
- **How it is served.** `https`, a public address, no redirects,
  `Content-Type: application/json`, an answer in under 5 seconds and at most
  64 KiB.
- **What the admin approved.** PLai fetches the manifest again when the admin
  confirms and adds the app only if it has not changed since the preview. Serve
  the same bytes on every request (no timestamps or random values).

Unknown fields are ignored, so a manifest written for a later version still
works here.

### Serving it from Next.js

`defineManifest` type-checks the manifest (it returns it unchanged), so a typo
or a missing field fails at build time. `resolveManifest` turns paths into
absolute URLs on the origin the request came to, so the same code works on your
domain and on preview deployments.

```ts
// app/.well-known/plai-app.json/route.ts
import { defineManifest, resolveManifest } from "@plaisolutions/app-client"

const manifest = defineManifest({
  manifest_version: 1,
  name: "Ask an Agent",
  category: "PRODUCTIVITY",
  iframe_url: "/embed",
  config: [{ key: "agent_id", label: "Agent", type: "string" }],
})

export function GET(request: Request) {
  return Response.json(resolveManifest(manifest, new URL(request.url).origin))
}
```

### Validating it

`plaiAppManifestSchema` is the JSON Schema (draft 2020-12) of the manifest, for
editors and CI. It checks the shape, but not the same-origin rule or the unique
keys, which depend on where the manifest is served.

```ts
import Ajv2020 from "ajv/dist/2020"
import { plaiAppManifestSchema } from "@plaisolutions/app-client"

const validate = new Ajv2020().compile(plaiAppManifestSchema)
if (!validate(manifest)) console.error(validate.errors)
```

## Hosting your app

- Allow PLai to frame your embed page, e.g.
  `Content-Security-Policy: frame-ancestors https://<plai-dashboard-host>`.
- The dashboard allows `microphone` and `clipboard-write` and file downloads
  inside the iframe.
