# SYNC music backend

Tiny service that turns a YouTube id/url into an mp3 stream for the SYNC music
app. Public Cobalt instances died, so we run our own.

## Endpoints

- `GET /audio?v=<id or url>` - streams `audio/mpeg` (yt-dlp -> ffmpeg -> you)
- `GET /health` - `{ ok: true }`
- `GET /` - plain text banner

Skips anything longer than 20 min (`MAX_SECONDS`, override with an env var).

## Deploy to Railway

From this folder:

```
railway login          # opens a browser
railway init           # create a new project, pick a name
railway up             # build + deploy (installs ffmpeg + yt-dlp via nixpacks)
railway domain         # generate a public https url
```

Copy the url it prints, that is what the SYNC client calls.

## Local test

```
npm install
YTDLP_PATH=yt-dlp npm start
# then: curl "http://localhost:3000/audio?v=dQw4w9WgXcQ" --output test.mp3
```
