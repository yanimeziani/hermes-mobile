<div align="center">

# Hermes Mobile

**An open-source mobile control deck for any self-hosted [Hermes](https://github.com/nousresearch/hermes-agent) agent.**

Point it at a Hermes agent gateway running on your desktop or VPS — paste the URL and a token, or scan a QR — and get a native phone interface for chat, approvals, skills, scheduled jobs, connectors, and logs. No cloud account, no middleman, no vendor lock-in.

[![License: MIT](https://img.shields.io/badge/License-MIT-1D7C78.svg)](./LICENSE)
![Expo](https://img.shields.io/badge/Expo-SDK%2056-000020?logo=expo)
![React Native](https://img.shields.io/badge/React%20Native-0.85-61DAFB?logo=react)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript)

</div>

---

## Why

Hermes is a self-hostable agent — you can run it on a $5 VPS or your own machine. But once it's running headless, you're back to SSH and a browser terminal to actually *use* it. Hermes Mobile is the missing client: a polished, native phone app that docks with **any** Hermes gateway over its HTTP + WebSocket API and gives you a real control surface for the agent in your pocket.

It is deliberately **bring-your-own-deployment**. You host the agent; the app just connects to it. Tokens live in the device keychain, and the app talks straight to your box (including over your LAN or Tailscale).

## Features

- **Connect to anything** — pair by URL + token, scan a `hermes://connect` QR, or open a deep link. Multiple saved servers (home VPS, work box). A connection *probe* diagnoses common setups before you commit (auth required vs `--insecure`, `http` vs `https`, a ttyd terminal mistaken for the API).
- **Streaming chat** — full-duplex over WebSocket, with live tool-call rendering, artifacts, and voice (transcribe + speak).
- **Approve before action** — the agent asks before anything irreversible; approve or deny from the phone (with background push when the app is closed).
- **Schedules** — create, pause, and trigger cron-style jobs.
- **Skills** — browse and toggle the agent's learned skills.
- **Connectors** — manage MCP servers, run provider OAuth flows in-app, and wire messaging platforms (Telegram, Discord, Slack, …).
- **Operate** — tail logs, watch system/usage stats, manage models, restart the gateway.
- **Designed, not templated** — a "machined instrument" visual language (brushed metal, engraved labels, a physical CONNECT key) built on a custom theme + skeuomorphic component kit.

> Works with a stock Hermes gateway. Endpoints that a given build doesn't expose degrade gracefully rather than erroring.

## Screenshots

> _Add screenshots/screen recording here (`docs/media/`). Suggested set: Connect, Chat (streaming), Approvals._

## Architecture

```
src/
├── api/            transport layer
│   ├── client.ts        HermesClient — typed REST wrapper over the gateway API
│   ├── gateway.ts       GatewayClient — WebSocket client for streaming chat/events
│   ├── connection.ts    multi-server BYO store (expo-secure-store keychain)
│   └── probe()          pre-save connection diagnostics
├── app/            expo-router routes (connect, (tabs), chat/[id], connectors, logs, system…)
├── components/     UI kit + skeuomorphic primitives
├── theme/          design tokens + provider (light/dark, type scale)
├── hooks/          chat store + live session subscriptions
└── lib/            personas, QR pairing, helpers
```

**Transport** is fully decoupled from UI: `HermesClient` is a plain typed wrapper you could lift into any TS project, and `GatewayClient` folds every session's live events into a store so chats stay current even while unmounted. **Auth** is sent as both `Authorization: Bearer` and `X-Hermes-Session-Token`, so the same client works against the OpenAI-compatible API server and the dashboard server without a toggle.

## Getting started

```bash
git clone https://github.com/yanimeziani/hermes-mobile
cd hermes-mobile
npm install
npm start          # then press i (iOS), a (Android), or w (web)
```

This is a **dev-client** app (it uses native modules: camera, secure-store, audio, notifications). For a device build:

```bash
npx expo run:ios       # or: npx expo run:android
```

### Connecting to your agent

1. Start a Hermes gateway on your machine or VPS so its HTTP API is reachable (e.g. `http://100.x.y.z:8080` over Tailscale, or behind HTTPS).
2. Open the app → **Connect** → paste the **Agent URL** and, if your gateway requires one, the **API token**. Leave the token blank if the gateway runs `--insecure`.
3. Tap **TEST** to probe, then **CONNECT**.

Or hand the app a `hermes://connect?url=<gateway>&token=<token>&label=<name>` deep link / QR to pair in one tap.

## Scripts

| command | what |
|---|---|
| `npm start` | Expo dev server |
| `npm run ios` / `android` / `web` | start on a platform |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |

## Tech stack

Expo SDK 56 · React Native 0.85 · React 19 · expo-router (typed routes) · TypeScript (strict) · Reanimated · expo-secure-store · expo-camera · WebSocket.

## Security

- Tokens are stored in the OS keychain via `expo-secure-store`, never in plaintext app storage.
- The app talks **directly** to your gateway — nothing is proxied through a third party.
- Cleartext HTTP is allowed only to support local-network / self-hosted boxes; prefer HTTPS or a private network (Tailscale/WireGuard) for anything exposed.

## License

[MIT](./LICENSE) © Yani Meziani. Not affiliated with Nous Research; "Hermes" refers to the open-source agent this client targets.
