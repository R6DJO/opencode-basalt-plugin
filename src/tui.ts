import { Plugin } from "@opencode/plugin/tui"
import { Basalt } from "./rpc"

/**
 * opencode-basalt-plugin — TUI part.
 *
 * On the first connect (no saved configuration) prompts for the basalt server
 * URL and API key, stores them, and pushes them to the server part via RPC.
 * The prompt never depends on the RPC: the prefill comes from the provider
 * config via the TUI data layer. The RPC push retries a few times (the server
 * part registers shortly after the TUI part, and on a fresh install the
 * package is still being installed in the background), and it is retried on
 * every later start and via the /basalt command.
 */

const DEFAULT_BASE_URL = "http://127.0.0.1:31000/v1"
const PUSH_ATTEMPTS = 3
const PUSH_BACKOFF_MS = 300

interface StoredConfig {
  baseURL: string
  apiKey: string
}

interface ProviderSettingsLike {
  baseURL?: string
  apiKey?: string
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export default Plugin.define({
  id: "basalt-tui",
  async setup(context) {
    const opts = (context.options ?? {}) as { baseURL?: string; providerID?: string }
    const providerID = opts.providerID ?? "basalt"
    const [config, setConfig] = context.storage.store<StoredConfig>("config", {
      initial: { baseURL: "", apiKey: "" },
    })
    const [cancelState, setCancelState] = context.storage.memory("cancel", {
      initial: { done: false },
    })
    const rpc = context.client.rpc(Basalt)

    /** Prefill source: the provider config (opencode.jsonc), no RPC involved. */
    const readProviderSettings = async (): Promise<ProviderSettingsLike | undefined> => {
      try {
        const location = context.location ?? context.data.location.default()
        await context.data.location.provider.sync(location)
        const providers = context.data.location.provider.list(location) ?? []
        const rec = providers.find((p) => p.id === providerID)
        return rec?.settings as ProviderSettingsLike | undefined
      } catch {
        return undefined
      }
    }

    /** Push the config to the server part; the registry may not be ready yet. */
    const pushConfig = async (url: string, key: string): Promise<boolean> => {
      for (let attempt = 1; attempt <= PUSH_ATTEMPTS; attempt++) {
        try {
          await rpc.configure({ baseURL: url, apiKey: key })
          return true
        } catch {
          if (attempt < PUSH_ATTEMPTS) await sleep(PUSH_BACKOFF_MS * 3 ** (attempt - 1))
        }
      }
      return false
    }

    const promptAndSave = async (): Promise<boolean> => {
      const fromProvider = await readProviderSettings()
      const defaultURL = fromProvider?.baseURL?.trim() || opts.baseURL || DEFAULT_BASE_URL
      const url = await context.ui.dialog.prompt({
        title: "Basalt: server URL",
        description: "OpenAI-compatible endpoint of the basalt server",
        placeholder: defaultURL,
        value: config.baseURL || defaultURL,
      })
      if (url === undefined) return false
      const key = await context.ui.dialog.prompt({
        title: "Basalt: API key",
        description: fromProvider?.apiKey
          ? "a key is already configured; leave empty to keep it"
          : "leave empty if the server does not require a key",
        value: config.apiKey,
      })
      if (key === undefined) return false

      const finalURL = url.trim() || defaultURL
      const finalKey = key.trim()
      setConfig((draft) => {
        draft.baseURL = finalURL
        draft.apiKey = finalKey
      })
      const pushed = await pushConfig(finalURL, finalKey)
      context.ui.toast.show({
        message: pushed
          ? `Basalt: ${finalURL}${finalKey ? " (key set)" : ""}`
          : "Basalt: saved locally; server sync pending, retry with /basalt",
        variant: pushed ? "success" : "warning",
      })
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
        const pushed = await pushConfig(config.baseURL, config.apiKey)
        if (!pushed) {
          context.ui.toast.show({
            message: "Basalt: server part not ready; config saved, retry with /basalt",
            variant: "warning",
          })
        }
        return
      }
      if (opts.baseURL) return
      if (cancelState.done) return
      const ok = await promptAndSave()
      if (!ok) setCancelState((draft) => { draft.done = true })
    })()

    return () => {}
  },
})
