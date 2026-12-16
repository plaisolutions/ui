import Ajv2020 from "ajv/dist/2020"
import { describe, expect, it } from "vitest"
import {
  type PlaiAppManifest,
  defineManifest,
  plaiAppManifestSchema,
  resolveManifest,
} from "../manifest"

const ajv = new Ajv2020({ strict: true, allErrors: true })
const validate = ajv.compile(plaiAppManifestSchema)

const askAnAgent = {
  manifest_version: 1,
  name: "Ask an Agent",
  description: "Ask one of your project's agents a question.",
  icon_url: "https://ask.example.com/icon.png",
  category: "PRODUCTIVITY",
  iframe_url: "https://ask.example.com/embed",
  developer: { name: "PLai Solutions", url: "https://plaisolutions.com" },
  config: [
    {
      key: "agent_id",
      label: "Agent",
      type: "string",
      required: true,
      description: "Id or slug of the agent to ask.",
    },
  ],
}

/** Manifests PLai accepts (checked against plai-api's parse_app_manifest). */
const VALID: Record<string, unknown> = {
  "the spec's example": askAnAgent,
  "only the required fields": {
    manifest_version: 1,
    name: "Minimal",
    iframe_url: "https://ask.example.com/",
  },
  "every field type with a default": {
    manifest_version: 1,
    name: "Types",
    iframe_url: "https://ask.example.com/",
    config: [
      { key: "a", label: "A", type: "string", default: "x" },
      { key: "b", label: "B", type: "url", default: "https://x.example" },
      { key: "c", label: "C", type: "number", default: 1.5 },
      {
        key: "d",
        label: "D",
        type: "boolean",
        default: false,
        required: false,
      },
      { key: "e", label: "E", type: "secret" },
    ],
  },
  "unknown fields, kept for later versions": {
    ...askAnAgent,
    permissions: ["agents:invoke"],
  },
}

/** Manifests PLai rejects, for a reason the schema can express. */
const INVALID: Record<string, unknown> = {
  "another manifest_version": { ...askAnAgent, manifest_version: 2 },
  "no iframe_url": { manifest_version: 1, name: "X" },
  "an empty name": { ...askAnAgent, name: "" },
  "a name of only spaces": { ...askAnAgent, name: "   " },
  "a name over 80 characters": { ...askAnAgent, name: "x".repeat(81) },
  "a description over 500 characters": {
    ...askAnAgent,
    description: "x".repeat(501),
  },
  "an http iframe_url": {
    ...askAnAgent,
    iframe_url: "http://ask.example.com/",
  },
  "an unknown category": { ...askAnAgent, category: "GAMES" },
  "a key with capitals": {
    ...askAnAgent,
    config: [{ key: "agentId", label: "Agent", type: "string" }],
  },
  "an unknown field type": {
    ...askAnAgent,
    config: [{ key: "a", label: "A", type: "date" }],
  },
  "a secret with a default": {
    ...askAnAgent,
    config: [{ key: "a", label: "A", type: "secret", default: "s3cr3t" }],
  },
  "a number with a text default": {
    ...askAnAgent,
    config: [{ key: "a", label: "A", type: "number", default: "1" }],
  },
  "a string with a boolean default": {
    ...askAnAgent,
    config: [{ key: "a", label: "A", type: "string", default: true }],
  },
  "a field without a label": {
    ...askAnAgent,
    config: [{ key: "a", type: "string" }],
  },
  "more than 50 fields": {
    ...askAnAgent,
    config: Array.from({ length: 51 }, (_, i) => ({
      key: `k${i}`,
      label: "K",
      type: "string",
    })),
  },
}

describe("plaiAppManifestSchema", () => {
  it.each(Object.entries(VALID))("accepts %s", (_, manifest) => {
    expect(validate(manifest), JSON.stringify(validate.errors)).toBe(true)
  })

  it.each(Object.entries(INVALID))("rejects %s", (_, manifest) => {
    expect(validate(manifest)).toBe(false)
  })
})

describe("defineManifest", () => {
  it("returns the manifest unchanged", () => {
    const manifest = defineManifest({
      manifest_version: 1,
      name: "Ask an Agent",
      iframe_url: "/embed",
      config: [{ key: "agent_id", label: "Agent", type: "string" }],
    })

    expect(manifest.name).toBe("Ask an Agent")
    expect(manifest.config?.[0].key).toBe("agent_id")
  })

  it("type-checks the contract", () => {
    // These lines only have to compile, or fail to compile where marked.
    defineManifest({
      manifest_version: 1,
      name: "X",
      iframe_url: "/",
      // @ts-expect-error: a misspelled field
      iframe_ur: "/",
    })
    // @ts-expect-error: iframe_url is required
    defineManifest({ manifest_version: 1, name: "X" })
    // @ts-expect-error: only version 1 exists
    defineManifest({ manifest_version: 2, name: "X", iframe_url: "/" })
    defineManifest({
      manifest_version: 1,
      name: "X",
      iframe_url: "/",
      // @ts-expect-error: a secret has no default
      config: [{ key: "k", label: "K", type: "secret", default: "s" }],
    })
    defineManifest({
      manifest_version: 1,
      name: "X",
      iframe_url: "/",
      // @ts-expect-error: the default has the field's type
      config: [{ key: "k", label: "K", type: "number", default: "1" }],
    })
    defineManifest({
      manifest_version: 1,
      name: "X",
      iframe_url: "/",
      // @ts-expect-error: an unknown category
      category: "GAMES",
    })
  })
})

describe("resolveManifest", () => {
  const manifest = defineManifest({
    manifest_version: 1,
    name: "Ask an Agent",
    iframe_url: "/embed",
    icon_url: "/icon.png",
    developer: { name: "PLai Solutions", url: "https://plaisolutions.com" },
    config: [{ key: "agent_id", label: "Agent", type: "string" }],
  })

  it("makes paths absolute on the origin the app is served from", () => {
    const resolved: PlaiAppManifest = resolveManifest(
      manifest,
      "https://ask.example.com",
    )

    expect(resolved.iframe_url).toBe("https://ask.example.com/embed")
    expect(resolved.icon_url).toBe("https://ask.example.com/icon.png")
    expect(resolved.developer?.url).toBe("https://plaisolutions.com/")
    expect(resolved.config).toEqual(manifest.config)
    expect(validate(resolved), JSON.stringify(validate.errors)).toBe(true)
  })

  it("keeps absolute URLs and does not change the original", () => {
    const absolute = {
      ...manifest,
      iframe_url: "https://other.example.com/embed",
    }

    const resolved = resolveManifest(absolute, "https://ask.example.com")

    expect(resolved.iframe_url).toBe("https://other.example.com/embed")
    expect(manifest.iframe_url).toBe("/embed")
  })

  it("leaves out the fields the manifest does not have", () => {
    const resolved = resolveManifest(
      { manifest_version: 1, name: "X", iframe_url: "/" },
      "https://ask.example.com",
    )

    expect(resolved).toEqual({
      manifest_version: 1,
      name: "X",
      iframe_url: "https://ask.example.com/",
    })
  })
})
