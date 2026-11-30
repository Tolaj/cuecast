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

## Chrome extension

One-click recording of any tab (no picker), window or screen, its own library, sharing, and an
always-on bridge for AI agents.

```bash
pnpm --filter @cuecast/extension build
```

Then open `chrome://extensions`, turn on Developer mode, click **Load unpacked** and choose
`apps/extension/dist`. The unpacked extension's ID is `bellaghpfgphillbcbooimdnhejkhghp`; add
`chrome-extension://bellaghpfgphillbcbooimdnhejkhghp` to the API's `EXTRA_ORIGINS`. Recordings made in
the extension are stored by the extension, separately from the web app's; use Export file to move one.

## Use it from an AI agent (MCP)

`cuecast-mcp` lets an agent start and stop recordings, add markers before each step, take screenshots and
export videos to disk. Video never leaves your computer.

Claude Code:

```bash
claude mcp add cuecast -- npx -y cuecast-mcp
```

Claude Desktop (`claude_desktop_config.json`) or Cursor (`~/.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "cuecast": { "command": "npx", "args": ["-y", "cuecast-mcp"] }
  }
}
```

Then pair the browser once: ask the agent to run `cuecast_status` (or run `npx cuecast-mcp pair`), and
paste the code into Cuecast under Settings > AI agents.

The MCP server runs a bridge on `127.0.0.1:47800` that only accepts the Cuecast web app and extension,
and only with the pairing code stored in `~/.cuecast/config.json`. Options: `CUECAST_BRIDGE_PORT`,
`CUECAST_ALLOWED_ORIGINS`, `CUECAST_WEB_URL`, `CUECAST_HOME`.

| Tool                        | What it does                                               |
| --------------------------- | ---------------------------------------------------------- |
| `cuecast_status`            | Connected? Recording? Signed in? Shows the pairing code    |
| `cuecast_start_recording`   | Record a tab, window or screen, with audio and mic options |
| `cuecast_add_marker`        | Label the current moment; markers become chapters          |
| `cuecast_pause` / `_resume` | Pause and resume                                           |
| `cuecast_stop_recording`    | Save it; returns id, duration, size and markers            |
| `cuecast_list_recordings`   | Recordings in the connected browser                        |
| `cuecast_get_recording`     | One recording's metadata and markers                       |
| `cuecast_export_recording`  | Write the video to disk (default `~/Movies/Cuecast`)       |
| `cuecast_take_screenshot`   | PNG of what is being recorded                              |
| `cuecast_create_share_link` | Link for viewers (needs sign-in)                           |
| `cuecast_rename_recording`  | Rename                                                     |
| `cuecast_delete_recording`  | Delete permanently                                         |

## Repository

| Path                | What it is                                                                |
| ------------------- | ------------------------------------------------------------------------- |
| `apps/web`          | Next.js app: recorder, local library, viewer page `/v/[slug]`             |
| `apps/extension`    | Chrome MV3 extension: in-page toolbar, popup, offscreen recorder, library |
| `apps/mcp`          | `cuecast-mcp`: stdio MCP server and localhost bridge                      |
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
