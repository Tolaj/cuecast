# Cuecast

Record your screen in the browser and keep it on your device. Share a recording by link and the video goes
straight from your browser to the viewer's over WebRTC. It never touches a server.

## Run it locally

Requires Node 24 and pnpm 10.

```bash
pnpm install
pnpm dev          # API + signaling on :4000, web app on :3000
```

Open http://localhost:3000 in Chrome or Edge, record something, click **Share**, and open the link in
another browser.

## Repository

| Path                | What it is                                                                |
| ------------------- | ------------------------------------------------------------------------- |
| `apps/web`          | Next.js app: recorder, local library, viewer page `/v/[slug]`             |
| `apps/api`          | Fastify service: REST API and WebSocket signaling. Never sees video       |
| `packages/core`     | Browser engine: recorder, IndexedDB store, P2P transfer with backpressure |
| `packages/protocol` | zod schemas for every signaling, transfer and API message                 |
| `packages/ui`       | Design tokens (light and dark) and shared React components                |
| `e2e`               | Playwright tests                                                          |
| `reference/beam`    | The original MVP this was ported from (read-only)                         |

## Checks

```bash
pnpm lint && pnpm typecheck && pnpm test
NEXT_PUBLIC_E2E=1 pnpm build && pnpm --filter @cuecast/e2e test:e2e
```

## How sharing works

1. The sender's browser keeps one WebSocket to the signaling server and hosts its shared links.
2. A viewer opens `/v/<slug>`. The server introduces the two browsers and relays connection setup only.
3. The file goes over a WebRTC DataChannel in 64 KB chunks with backpressure.
4. If the sender is offline, the viewer page waits and retries every 5 seconds.

A link works only while the sender has Cuecast open.
