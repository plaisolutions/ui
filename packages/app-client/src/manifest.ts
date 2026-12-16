/**
 * The PLai App manifest, version 1.
 *
 * A manifest is a JSON document your app serves at a public URL (by convention
 * `/.well-known/plai-app.json`). An organization admin adds your app to PLai by
 * pasting that URL: PLai fetches the manifest, shows it to the admin and keeps a
 * copy.
 *
 * Rules PLai checks that a type cannot express:
 * - The manifest is fetched over `https`, without redirects, from a public
 *   address, and must answer with `Content-Type: application/json` in under
 *   5 seconds and 64 KiB.
 * - `iframe_url` and `icon_url` must be on the same origin as the manifest URL.
 * - Config keys are unique.
 */

export const PLAI_APP_MANIFEST_VERSION = 1

export const PLAI_APP_CATEGORIES = [
  "ANALYTICS",
  "PRODUCTIVITY",
  "COMMUNICATION",
  "INTEGRATION",
  "ORGANIZATION",
  "OTHER",
] as const

export type PlaiAppCategory = (typeof PLAI_APP_CATEGORIES)[number]

export const PLAI_APP_CONFIG_FIELD_TYPES = [
  "string",
  "url",
  "number",
  "boolean",
  "secret",
] as const

export type PlaiAppConfigFieldType =
  (typeof PLAI_APP_CONFIG_FIELD_TYPES)[number]

type FieldBase = {
  /** `^[a-z][a-z0-9_]{0,63}$`, unique in the manifest. Your server reads `config[key]`. */
  key: string
  /** Shown in the configuration form. 1 to 80 characters. */
  label: string
  /** Default `true`: PLai flags the field while it is empty. */
  required?: boolean
  /** Help text under the field. Up to 300 characters. */
  description?: string
}

/**
 * One value a project admin sets when configuring your app in a project.
 * `secret` values (API keys, connection strings) are stored encrypted, shown as
 * password fields and cannot have a default.
 */
export type PlaiAppConfigField =
  | (FieldBase & { type: "string" | "url"; default?: string })
  | (FieldBase & { type: "number"; default?: number })
  | (FieldBase & { type: "boolean"; default?: boolean })
  | (FieldBase & { type: "secret"; default?: never })

export type PlaiAppManifest = {
  manifest_version: typeof PLAI_APP_MANIFEST_VERSION
  /** 1 to 80 characters, not only spaces. */
  name: string
  /** Up to 500 characters. */
  description?: string
  /** `https`, same origin as the manifest. */
  icon_url?: string
  /** Default `"OTHER"`. */
  category?: PlaiAppCategory
  /** The page PLai opens in the iframe: absolute `https` URL on the manifest's origin. */
  iframe_url: string
  /** Shown to the admin as declared by the app, not verified by PLai. */
  developer?: { name?: string; url?: string }
  /** Up to 50 fields. */
  config?: PlaiAppConfigField[]
}

/**
 * Type-checks a manifest. It returns its argument unchanged.
 *
 * ```ts
 * export const manifest = defineManifest({
 *   manifest_version: 1,
 *   name: "Ask an Agent",
 *   iframe_url: "/embed",
 *   config: [{ key: "agent_id", label: "Agent", type: "string" }],
 * })
 * ```
 *
 * `iframe_url` and `icon_url` may be paths here: `resolveManifest` makes them
 * absolute when you serve the manifest.
 */
export function defineManifest(manifest: PlaiAppManifest): PlaiAppManifest {
  return manifest
}

/**
 * The manifest to serve: `iframe_url`, `icon_url` and `developer.url` resolved
 * against `origin` when they are paths.
 *
 * Pass the origin your app is served from, for example `new URL(request.url).origin`
 * in a route handler, so the same code works on every domain and preview
 * deployment.
 */
export function resolveManifest(
  manifest: PlaiAppManifest,
  origin: string,
): PlaiAppManifest {
  const resolve = (url: string | undefined) =>
    url === undefined ? undefined : new URL(url, origin).toString()
  const resolved: PlaiAppManifest = {
    ...manifest,
    iframe_url: resolve(manifest.iframe_url) as string,
  }
  if (manifest.icon_url !== undefined)
    resolved.icon_url = resolve(manifest.icon_url)
  if (manifest.developer?.url !== undefined) {
    resolved.developer = {
      ...manifest.developer,
      url: resolve(manifest.developer.url),
    }
  }
  return resolved
}

const NAME = { type: "string", minLength: 1, maxLength: 80 } as const
/** PLai trims the app's name, so it must have something besides spaces. */
const APP_NAME = { ...NAME, pattern: "\\S" } as const
const HTTPS_URL = { type: "string", pattern: "^https://" } as const

/**
 * JSON Schema (draft 2020-12) of the manifest, for editors and CI. It covers the
 * shape; PLai also checks the origin rules and unique keys (see the module docs).
 */
export const plaiAppManifestSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "PLai App manifest",
  type: "object",
  required: ["manifest_version", "name", "iframe_url"],
  properties: {
    manifest_version: { const: PLAI_APP_MANIFEST_VERSION },
    name: APP_NAME,
    description: { type: "string", maxLength: 500 },
    icon_url: HTTPS_URL,
    category: { enum: PLAI_APP_CATEGORIES },
    iframe_url: HTTPS_URL,
    developer: {
      type: "object",
      properties: { name: NAME, url: HTTPS_URL },
    },
    config: {
      type: "array",
      maxItems: 50,
      items: {
        type: "object",
        required: ["key", "label", "type"],
        properties: {
          key: { type: "string", pattern: "^[a-z][a-z0-9_]{0,63}$" },
          label: NAME,
          type: { enum: PLAI_APP_CONFIG_FIELD_TYPES },
          required: { type: "boolean" },
          description: { type: "string", maxLength: 300 },
        },
        // The default has the field's type; a secret has none.
        anyOf: [
          {
            properties: {
              type: { enum: ["string", "url"] },
              default: { type: "string" },
            },
          },
          {
            properties: {
              type: { const: "number" },
              default: { type: "number" },
            },
          },
          {
            properties: {
              type: { const: "boolean" },
              default: { type: "boolean" },
            },
          },
          { properties: { type: { const: "secret" }, default: false } },
        ],
      },
    },
  },
} as const
