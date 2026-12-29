import { Model, Plugin, Provider } from "@opencode/plugin"
import { Basalt } from "./rpc"

/**
 * opencode-basalt-plugin — server part.
 *
 * Keeps the "basalt" provider's model limits in sync with the running basalt
 * server (GET <baseURL>/models), and can create the provider itself when the
 * config does not define one. The TUI part collects baseURL / API key on the
 * first connect and feeds them in through the RPC below.
 */

interface BasaltModelInfo {
  id: string
  context?: number
  input?: string[]
  output?: string[]
}

interface PluginOptions {
  /** OpenAI-compatible endpoint, e.g. http://127.0.0.1:31000/v1 */
  baseURL?: string
  /** Bearer token for the basalt server. */
  apiKey?: string
  /** Provider ID in opencode.json(c) to sync. Default: "basalt". */
  providerID?: string
  /** Poll interval in milliseconds. Default: 30000. */
  interval?: number
}

interface StoredConfig {
  baseURL?: string
  apiKey?: string
}

const DEFAULT_OUTPUT = 32_768

function normalizeURL(url: string | undefined): string {
  return (url ?? "").trim().replace(/\/+$/, "")
}

export default Plugin.define({
  id: "basalt-sync",
  async setup(ctx) {
    const options = (ctx.options ?? {}) as PluginOptions
    const providerID = options.providerID ?? "basalt"
    const interval = options.interval ?? 30_000
    const pid = Provider.ID.make(providerID)

    // Resolution order: plugin options -> saved prompt config -> provider
    // settings from opencode.json(c). `explicit` marks a user-provided value;
    // only then do we write settings back into the provider.
    let baseURL = normalizeURL(options.baseURL)
    let apiKey = options.apiKey?.trim() || undefined
    let explicit = Boolean(baseURL)
    let lastError = ""
    let inventory = new Map<string, BasaltModelInfo>()

    const saved = (await ctx.storage.get("config")) as StoredConfig | undefined
    if (saved) {
      if (!baseURL) {
        baseURL = normalizeURL(saved.baseURL)
        explicit = Boolean(baseURL)
      }
      if (!apiKey) apiKey = saved.apiKey?.trim() || undefined
    }

    if (!baseURL) {
      try {
        const list = await ctx.provider.list()
        const rec = list.data.find((p) => p.id === providerID)
        const cfg = (rec?.settings as { baseURL?: string } | undefined)?.baseURL
        if (cfg?.trim()) baseURL = normalizeURL(cfg)
      } catch {
        // Provider registry not readable yet; the transform below retries.
      }
    }

    const poll = async (): Promise<void> => {
      if (!baseURL) return
      try {
        const headers: Record<string, string> = {}
        if (apiKey) headers.Authorization = `Bearer ${apiKey}`
        const res = await fetch(`${baseURL}/models`, {
          headers,
          signal: AbortSignal.timeout(5_000),
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        const json = (await res.json()) as { data?: Array<Record<string, unknown>> }
        const next = new Map<string, BasaltModelInfo>()
        for (const m of json.data ?? []) {
          const id = typeof m.id === "string" ? m.id : undefined
          if (!id) continue
          const meta = m.meta as { n_ctx?: number } | undefined
          const arch = m.architecture as
            | { input_modalities?: string[]; output_modalities?: string[] }
            | undefined
          next.set(id, {
            id,
            context: typeof m.context_length === "number" ? m.context_length : meta?.n_ctx,
            input: arch?.input_modalities,
            output: arch?.output_modalities,
          })
        }
        lastError = ""
        if (sameInventory(inventory, next)) return
        inventory = next
        await ctx.provider.reload()
      } catch (err) {
        lastError = err instanceof Error ? err.message : String(err)
      }
    }

    const registration = await ctx.rpc.register(Basalt, {
      configure: async (input) => {
        const { baseURL: url, apiKey: key } = input as { baseURL: string; apiKey?: string }
        const norm = normalizeURL(url)
        if (!norm) return { ok: false }
        baseURL = norm
        explicit = true
        apiKey = key?.trim() || undefined
        await ctx.storage.set("config", { baseURL, apiKey: apiKey ?? "" })
        await ctx.provider.reload()
        void poll()
        return { ok: true }
      },
      status: async () => ({
        configured: explicit,
        baseURL,
        hasKey: Boolean(apiKey),
        lastError,
        models: [...inventory.keys()],
      }),
    })

    await ctx.provider.transform((editor) => {
      const record = editor.get(providerID)
      if (!record) {
        // No provider in the config: create one from the resolved URL and the
        // discovered inventory, so a fresh install works without any config.
        if (!baseURL) return
        editor.add({
          info: {
            ...Provider.Info.empty(pid),
            name: `Basalt ${baseURL}`,
            activation: "enabled",
            package: "@opencode/ai/providers/openai-compatible",
            settings: { baseURL, ...(apiKey ? { apiKey } : {}) },
          },
          models: [...inventory.values()].map((m) => modelInfo(pid, m)),
        })
        return
      }
      if (explicit) {
        editor.update(providerID, (provider) => {
          provider.settings = {
            ...(provider.settings ?? {}),
            baseURL,
            ...(apiKey ? { apiKey } : {}),
          }
        })
      }
      for (const [id, info] of inventory) {
        // Only models already defined for this provider are touched.
        if (!record.models.has(id)) continue
        editor.models.update(providerID, id, (model) => {
          if (info.context !== undefined) {
            model.limit = { ...model.limit, context: info.context }
          }
          if (info.input && info.input.length > 0) model.capabilities.input = info.input
          if (info.output && info.output.length > 0) model.capabilities.output = info.output
        })
      }
    })

    await poll()
    const timer = setInterval(() => void poll(), interval)
    return () => {
      clearInterval(timer)
      void registration.dispose()
    }
  },
})

function modelInfo(pid: Provider.ID, info: BasaltModelInfo): Model.Info {
  const mid = Model.ID.make(info.id)
  return {
    ...Model.Info.default(pid, mid),
    name: info.id,
    limit: { context: info.context ?? 200_000, output: DEFAULT_OUTPUT },
    capabilities: {
      tools: true,
      input: info.input && info.input.length > 0 ? info.input : ["text"],
      output: info.output && info.output.length > 0 ? info.output : ["text"],
    },
  }
}

function sameInventory(a: Map<string, BasaltModelInfo>, b: Map<string, BasaltModelInfo>): boolean {
  if (a.size !== b.size) return false
  for (const [id, m] of b) {
    const o = a.get(id)
    if (!o) return false
    if (o.context !== m.context) return false
    if (JSON.stringify(o.input) !== JSON.stringify(m.input)) return false
    if (JSON.stringify(o.output) !== JSON.stringify(m.output)) return false
  }
  return true
}
