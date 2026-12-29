# opencode-basalt-plugin

Плагин для [OpenCode](https://opencode.ai), который подключает модель **basalt**
(локальный inference-сервер с OpenAI-совместимым API) и держит лимиты моделей в
согласии с реально запущенным сервером.

## Что делает

- **При первом подключении спрашивает URL сервера и API key** (диалоги в TUI),
  сохраняет их и больше не беспокоит; команда `/basalt` (палитра:
  «Basalt: set server URL / API key») перенастраивает в любой момент.
- Раз в `interval` мс опрашивает `GET <baseURL>/models` и для моделей провайдера
  `basalt`:
  - выставляет `limit.context` из `context_length` (fallback — `meta.n_ctx`);
  - обновляет `capabilities.input` / `capabilities.output` из
    `architecture.*_modalities`.
- Если провайдер `basalt` ещё не описан в `opencode.jsonc`, плагин создаёт его
  сам (пакет `@opencode/ai/providers/openai-compatible`) из discovered-моделей —
  на новой машине достаточно одной строки в `plugins`.
- Прокидывает API key в настройки провайдера (запросы к серверу идут с
  `Authorization: Bearer …`) и использует его при опросе.
- Если сервер недоступен — ничего не ломается: последняя известная инвентаризация
  сохраняется, ошибка видна в `status`.

## Установка

1. В `~/.config/opencode/opencode.jsonc` (или в проекте):

   ```jsonc
   {
     "plugins": ["github:R6DJO/opencode-basalt-plugin"]
   }
   ```

2. Откройте OpenCode — на первом подключении плагин спросит URL и API key.
   Либо сразу задайте их через опции (промпт не появится):

   ```jsonc
   {
     "plugins": [
       {
         "package": "github:R6DJO/opencode-basalt-plugin",
         "options": { "baseURL": "http://192.168.10.109:31000/v1" }
       }
     ]
   }
   ```

3. Конфиг OpenCode перечитывается на лету — рестарт не нужен
   (в худшем случае `/reload` в TUI).

### Установка из локальной копии

```sh
git clone https://github.com/R6DJO/opencode-basalt-plugin ~/dev/opencode-basalt-plugin
cd ~/dev/opencode-basalt-plugin && npm install
```

и в конфиге: `"package": "/home/<you>/dev/opencode-basalt-plugin"`.

## Опции

| опция | по умолчанию | что делает |
|---|---|---|
| `baseURL` | `http://127.0.0.1:31000/v1` | эндпоинт сервера basalt |
| `apiKey` | — | Bearer-токен сервера |
| `providerID` | `basalt` | ID провайдера в конфиге, чьи модели синхронизируются |
| `interval` | `30000` | период опроса в мс |

Приоритет: опции плагина → сохранённая конфигурация (промпт) → `settings.baseURL`
провайдера в `opencode.jsonc` → значение по умолчанию.

## Что плагин НЕ делает

- не синхронизирует `reasoning`-возможности и output-лимит — сервер их не репортит;
- не добавляет в конфиг модели, которых нет у провайдера (когда провайдер уже
  описан руками, правятся только уже описанные модели);
- не хранит API key в секретах: сохранённая конфигурация лежит в storage плагина
  OpenCode в открытом виде (ключ к LAN-серверу).

## Структура

- `src/rpc.ts` — RPC-контракт (`configure`, `status`) между TUI и серверной частью;
- `src/index.ts` — серверная часть: опрос `/models`, transform провайдера/моделей;
- `src/tui.ts` — TUI-часть: диалоги, команда `/basalt`, локальное хранение.

## Проверка типов

```sh
npm install
npm run check
```
