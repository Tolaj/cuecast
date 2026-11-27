# Beam

Record your screen in the browser, keep it on your device, and share it with a link. The video goes straight from your browser to the viewer's browser over WebRTC. It is never uploaded.

## Run it

```bash
npm install
npm start            # http://localhost:3000
```

Open it in Chrome or Edge, record, then click **Share link** and open the link in another browser.

## How it works

| Part | Where it runs | What it does |
|---|---|---|
| Recording | Browser | `getDisplayMedia` + `MediaRecorder`. Saves MP4 when the browser supports it, otherwise WebM |
| Storage | Browser | IndexedDB (localStorage is capped around 5 MB, too small for video) |
| Sharing | Browser to browser | WebRTC DataChannel sends the file in 64 KB chunks with backpressure |
| `server.js` | Your server | Serves the pages and relays connection setup messages only. Never sees video |

**Share links:** each recording has a secret that stays in the sender's browser. The link holds a hash of it, so someone with the link can watch but can't pretend to be the sender. Re-sharing the same recording gives the same link.

## Files

```
server.js          static files + WebSocket signaling relay
public/index.html  recorder and library
public/app.js      recording, library, share controls
public/share.js    sender side of the transfer
public/watch.*     viewer page (/v/<id>)
public/db.js       IndexedDB storage
public/common.js   shared helpers
```

## Rules to know

- The link only works while the sender's Beam tab is open. Viewers who arrive while the sender is offline see a waiting message and retry every 5 seconds.
- Screen recording needs HTTPS, except on `localhost`.
- Desktop only for recording. Watching works on phones too.
- Without a TURN server, roughly 1 in 10 connections fails behind strict firewalls. Set one with `ICE_SERVERS` (see top of `server.js`). coturn self-hosted, or Cloudflare / Twilio TURN.
- The browser can clear IndexedDB if the disk runs low. The app asks for persistent storage, but tell users to download anything important.

## Env vars

| Var | Default |
|---|---|
| `PORT` | 3000 |
| `ICE_SERVERS` | Google STUN servers (JSON array of RTCIceServer) |
| `MAX_VIEWERS` | 20 per recording at once |

## Ideas for next steps

- Stream while receiving (MediaSource) so viewers can start watching before the download finishes
- Save chunks to IndexedDB during recording, so a crashed tab doesn't lose the video
- Trim and cut in the browser with WebCodecs
- Optional "keep online" upload for links that work when the sender is offline
- MCP relay so Claude Code can start, mark and stop recordings
