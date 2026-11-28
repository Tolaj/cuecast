# cuecast-mcp

Let your AI agent record your screen. This [MCP](https://modelcontextprotocol.io) server connects
Claude Code, Claude Desktop, Cursor and other agents to [Cuecast](https://cuecast.swapniljadhav.com),
a screen recorder that keeps videos on your computer.

## Set up

Claude Code:

```bash
claude mcp add cuecast -- npx -y cuecast-mcp
```

Claude Desktop, Cursor and others:

```json
{ "mcpServers": { "cuecast": { "command": "npx", "args": ["-y", "cuecast-mcp"] } } }
```

Then pair your browser once:

1. Run `npx cuecast-mcp pair`, or ask your agent to run `cuecast_status`.
2. Open Cuecast > Settings > AI agent and paste the code.

Try: "Record this tab while you walk through the signup flow, add a marker before each step, then
export it."

## Tools

| Tool                                                        | What it does                                                             |
| ----------------------------------------------------------- | ------------------------------------------------------------------------ |
| `cuecast_status`                                            | Connection and recorder state, and the pairing code if nothing is paired |
| `cuecast_start_recording`                                   | Start recording a tab, window or screen                                  |
| `cuecast_add_marker`                                        | Add a chapter marker                                                     |
| `cuecast_pause`, `cuecast_resume`, `cuecast_stop_recording` | Control the recording                                                    |
| `cuecast_list_recordings`, `cuecast_get_recording`          | Find recordings                                                          |
| `cuecast_export_recording`                                  | Save a recording as a file                                               |
| `cuecast_take_screenshot`                                   | Capture a still frame                                                    |
| `cuecast_create_share_link`                                 | Get a share link (needs you to be signed in)                             |
| `cuecast_rename_recording`, `cuecast_delete_recording`      | Manage recordings                                                        |

You may be asked to choose what to share; the browser requires it.

## Privacy

The server talks to your browser over `127.0.0.1` only, accepts only Cuecast's origins, and needs the
pairing code. Video is not uploaded anywhere.

## Settings

| Variable                  | Default                                                                          |
| ------------------------- | -------------------------------------------------------------------------------- |
| `CUECAST_WEB_URL`         | `https://cuecast.swapniljadhav.com` (set to your own or `http://localhost:3000`) |
| `CUECAST_BRIDGE_PORT`     | `47800`                                                                          |
| `CUECAST_EXTENSION_ID`    | Another Cuecast extension ID to trust                                            |
| `CUECAST_ALLOWED_ORIGINS` | More origins to trust, comma-separated                                           |
| `CUECAST_HOME`            | `~/.cuecast`                                                                     |
