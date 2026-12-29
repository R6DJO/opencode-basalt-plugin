import { Rpc } from "@opencode/plugin/rpc"

/**
 * RPC contract between the TUI part (prompts the user) and the server part
 * (polls the basalt server, syncs model limits).
 */
export const Basalt = Rpc.define({
  id: "basalt",
  methods: {
    configure: {
      input: {
        type: "object",
        properties: {
          baseURL: { type: "string", description: "OpenAI-compatible endpoint, e.g. http://127.0.0.1:31000/v1" },
          apiKey: { type: "string", description: "Bearer token; empty string means no key" },
        },
        required: ["baseURL"],
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          ok: { type: "boolean" },
        },
        required: ["ok"],
        additionalProperties: false,
      },
    },
    status: {
      input: { type: "object", additionalProperties: false },
      output: {
        type: "object",
        properties: {
          /** True when an explicit configuration exists (options or a saved prompt). */
          configured: { type: "boolean" },
          /** Resolved base URL, including the fallback from the provider config. */
          baseURL: { type: "string" },
          /** True when an API key is in use. The key itself is never returned. */
          hasKey: { type: "boolean" },
          /** Last polling error, empty when the last poll succeeded or never ran. */
          lastError: { type: "string" },
          /** Model IDs currently reported by the server. */
          models: { type: "array", items: { type: "string" } },
        },
        required: ["configured", "baseURL", "hasKey", "lastError", "models"],
        additionalProperties: false,
      },
    },
  },
  events: {},
})
