import { Plugin } from "@opencode/plugin/tui"
import { Basalt } from "./rpc"

/**
 * opencode-basalt-plugin — TUI part.
 *
 * On the first connect (no saved configuration) prompts for the basalt server
 * URL and API key, stores them, and pushes them to the server part via RPC.
 * The `/basalt` command (palette: "Basalt: set server URL / API key")
 * re-runs the flow at any time.
 */

const DEFAULT_BASE_URL = "http://127.0.0.1:31000/v1"

interface StoredConfig {
  baseURL: string
  apiKey: string
}

interface Status {
  configured: boolean
  baseURL: string
  hasKey: boolean
  lastError: string
  models: string[]
}

export default Plugin.define({
  id: "basalt-tui",
  async setup(context) {
    const [config, setConfig] = context.storage.store<StoredConfig>("config", {
      initial: { baseURL: "", apiKey: "" },
    })
    const [cancelState, setCancelState] = context.storage.memory("cancel", {
      initial: { done: false },
    })
    const rpc = context.client.rpc(Basalt)

    const resolveDefaults = async (): Promise<{ url: string; hasKey: boolean }> => {
      try {
        const st = (await rpc.status({})) as Status
        return { url: st.baseURL || DEFAULT_BASE_URL, hasKey: st.hasKey }
      } catch {
        const opts = (context.options ?? {}) as { baseURL?: string }
        return { url: opts.baseURL || DEFAULT_BASE_URL, hasKey: false }
      }
    }

    const promptAndSave = async (): Promise<boolean> => {
      const defaults = await resolveDefaults()
      const url = await context.ui.dialog.prompt({
        title: "Basalt: server URL",
        description: "OpenAI-compatible endpoint of the basalt server",
        placeholder: defaults.url,
        value: config.baseURL || defaults.url,
      })
      if (url === undefined) return false
      const key = await context.ui.dialog.prompt({
        title: "Basalt: API key",
        description: defaults.hasKey
          ? "a key is already in use; leave empty to keep it"
          : "leave empty if the server does not require a key",
        value: config.apiKey,
      })
      if (key === undefined) return false

      const finalURL = url.trim() || defaults.url
      const finalKey = key.trim()
      setConfig((draft) => {
        draft.baseURL = finalURL
        draft.apiKey = finalKey
      })
      try {
        await rpc.configure({ baseURL: finalURL, apiKey: finalKey })
        context.ui.toast.show({
          message: `Basalt: ${finalURL}${finalKey ? " (key set)" : ""}`,
          variant: "success",
        })
      } catch {
        context.ui.toast.show({
          message: "Basalt: saved locally; server sync failed, retry with /basalt",
          variant: "warning",
        })
      }
      return true
    }

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "basalt.configure",
          title: "Basalt: set server URL / API key",
          palette: true,
          slash: { name: "basalt" },
          run: async () => {
            const ok = await promptAndSave()
            if (!ok) {
              context.ui.toast.show({ message: "Basalt: configuration cancelled", variant: "warning" })
            }
          },
        },
      ],
    }))

    // First connect: push a saved configuration to the server part, or ask.
    void (async () => {
      if (config.baseURL) {
        try {
          await rpc.configure({ baseURL: config.baseURL, apiKey: config.apiKey })
        } catch {
          // Server part not ready yet; it syncs from storage on its own setup.
        }
        return
      }
      const opts = (context.options ?? {}) as { baseURL?: string }
      if (opts.baseURL) return
      if (cancelState.done) return
      const ok = await promptAndSave()
      if (!ok) setCancelState((draft) => { draft.done = true })
    })()

    return () => {}
  },
})
