# Architecture

Hermes Mobile is a thin, well-typed client over a Hermes agent gateway. The
design goal is a clean seam between **transport** (everything that talks to a
gateway) and **UI** (everything the user sees), so the transport layer reads
like a standalone SDK.

## Layers

```
UI (expo-router screens, components, theme)
        │  React context: useConnection() / useHermes()
        ▼
Runtime (HermesProvider) — owns the active connection + one REST client + one WS client
        │
        ├── HermesClient   (src/api/client.ts)   request/response over HTTP
        └── GatewayClient  (src/api/gateway.ts)  streaming over WebSocket
                                   │
                                   ▼
                         a self-hosted Hermes gateway
```

## Connection model

A *connection* is a base URL + token + auth mode, persisted in the OS keychain
(`expo-secure-store`). The store supports multiple saved servers and a single
active one.

```ts
interface Connection {
  id: string;
  label: string;
  baseUrl: string;                          // https://… or http://host:port
  token: string;                            // '' when the gateway runs --insecure
  authMode: 'bearer' | 'session-token' | 'cookie';
  persona?: Persona;                        // which "world" this agent serves
}
```

Auth is sent as **both** `Authorization: Bearer <token>` and
`X-Hermes-Session-Token: <token>`. The OpenAI-compatible API server reads the
former, the dashboard server reads the latter, and each ignores the one it
doesn't know — so one client works against either surface with no toggle.

## The connection probe

Before a connection is saved, `HermesClient.probe()` classifies what's actually
at the URL so the Connect screen can give an actionable hint instead of a raw
network error:

| result | meaning |
|---|---|
| `ok` | reachable Hermes API (reports version / active sessions) |
| `auth-required` | needs a token (even if `/api/status` claims insecure) |
| `auth-failed` | token rejected |
| `ttyd` | it's the browser terminal, not the API |
| `not-hermes` | unexpected response shape |
| `unreachable` | network failure (often `https`→ a plain-`http` box) |

This turns the most error-prone moment — first connect to a self-hosted box —
into a guided one.

## Streaming

`GatewayClient` holds one WebSocket for the active connection. The chat store
(`src/hooks/chatStore.ts`) folds **every** session's events for the life of the
socket, so a chat keeps streaming and stays current even while its screen is
unmounted. Screens subscribe via `useChatSession`. On app foreground the socket
reconnects so a backgrounded phone re-attaches to in-flight agent work, and
while backgrounded, agent events (approval requests, completions) surface as
local notifications.

## Graceful capability degradation

Not every gateway build serves every route. Optional surfaces (subagents,
skill toggles, some connector routes) treat a `404` as "this build doesn't have
it" and return empty rather than throwing, so the app works across Hermes
versions.

## Why these choices

- **Keychain-only tokens** — the app holds credentials + camera/mic + local
  network access; secrets never touch plaintext storage.
- **Direct-to-gateway** — no third-party proxy sits between the phone and your
  box; the client is the only thing that sees your token or traffic.
- **Transport as an SDK** — `HermesClient` has no React dependency and could be
  reused server-side or in tests.
