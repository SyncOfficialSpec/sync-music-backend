// SYNC music backend
// One job: take a YouTube id or url and stream back a plain mp3 the Roblox
// executor can save and play. yt-dlp pulls best audio, ffmpeg transcodes to
// mp3 on the fly, we pipe the result straight to the response (no disk).

const express = require("express");
const { spawn } = require("child_process");

const app = express();
const PORT = process.env.PORT || 3000;
const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
const MAX_SECONDS = Number(process.env.MAX_SECONDS || 1200); // skip anything over 20 min

// Turn "dQw4w9WgXcQ" or a full watch/share/music link into a canonical watch url.
function canonUrl(input) {
  const s = String(input || "").trim();
  if (!s) return null;
  if (/^[\w-]{11}$/.test(s)) return "https://www.youtube.com/watch?v=" + s;
  if (/^https?:\/\//i.test(s)) return s;
  return null;
}

app.get("/", (_req, res) =>
  res.type("text/plain").send("SYNC music backend up. GET /audio?v=<id|url>"));

app.get("/health", (_req, res) => res.json({ ok: true }));

app.get("/audio", (req, res) => {
  const url = canonUrl(req.query.v || req.query.url || req.query.id);
  if (!url) return res.status(400).json({ error: "missing or bad v/url param" });

  const dl = spawn(YTDLP, [
    url,
    "-f", "bestaudio/best",
    "--no-playlist",
    "--match-filter", "duration < " + MAX_SECONDS,
    // YouTube 403s datacenter IPs on the default web client. The mobile/tv
    // clients use a different API that generally serves audio without cookies
    // or a PO token; yt-dlp tries them in order.
    "--extractor-args", "youtube:player_client=ios,android,tv,web",
    "--retries", "5",
    "--fragment-retries", "5",
    "--force-ipv4",
    "--quiet", "--no-warnings",
    "-o", "-",
  ], { stdio: ["ignore", "pipe", "pipe"] });

  const ff = spawn("ffmpeg", [
    "-hide_banner", "-loglevel", "error",
    "-i", "pipe:0",
    "-vn", "-f", "mp3", "-b:a", "160k",
    "pipe:1",
  ], { stdio: ["pipe", "pipe", "pipe"] });

  let err = "";
  const grab = (d) => { if (err.length < 800) err += d.toString(); };
  dl.stderr.on("data", grab);
  ff.stderr.on("data", grab);

  res.setHeader("Content-Type", "audio/mpeg");
  res.setHeader("Cache-Control", "no-store");

  dl.stdout.pipe(ff.stdin);
  ff.stdout.pipe(res);

  const cleanup = () => {
    try { dl.kill("SIGKILL"); } catch (_) {}
    try { ff.kill("SIGKILL"); } catch (_) {}
  };
  // yt-dlp closing its pipe first is normal; don't crash on the resulting EPIPE.
  ff.stdin.on("error", () => {});
  dl.on("error", () => { if (!res.headersSent) res.status(500).json({ error: "yt-dlp not runnable" }); cleanup(); });
  ff.on("error", () => { if (!res.headersSent) res.status(500).json({ error: "ffmpeg not runnable" }); cleanup(); });
  dl.on("close", (code) => {
    if (code !== 0 && !res.headersSent) {
      res.status(502).json({ error: "download failed", detail: err.slice(-400) });
      cleanup();
    }
  });
  res.on("close", cleanup);
});

app.listen(PORT, () => console.log("SYNC music backend listening on " + PORT));
