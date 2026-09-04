// SYNC music backend
// One job: take a YouTube id or url and stream back a plain mp3 the Roblox
// executor can save and play. yt-dlp pulls best audio, ffmpeg transcodes to
// mp3 on the fly, we pipe the result straight to the response (no disk).

const express = require("express");
const { spawn } = require("child_process");
const fs = require("fs");

const app = express();
const PORT = process.env.PORT || 3000;
const YTDLP = process.env.YTDLP_PATH || "yt-dlp";
const MAX_SECONDS = Number(process.env.MAX_SECONDS || 1200); // skip anything over 20 min

// Optional YouTube cookies. Some videos hit "confirm you're not a bot" on
// datacenter IPs; a cookies.txt (Netscape format) from any logged-in YouTube
// session clears it. Paste the file contents into a Railway env var YT_COOKIES
// and we write it to disk for yt-dlp. No cookies -> we just rely on the mobile
// extractor clients, which cover most videos.
const COOKIE_FILE = "/tmp/yt-cookies.txt";
let HAS_COOKIES = false;
if (process.env.YT_COOKIES && process.env.YT_COOKIES.trim()) {
  try {
    fs.writeFileSync(COOKIE_FILE, process.env.YT_COOKIES);
    HAS_COOKIES = true;
    console.log("YT_COOKIES loaded");
  } catch (e) {
    console.error("could not write cookies:", e.message);
  }
}

// Turn "dQw4w9WgXcQ" or a full watch/share/music link into a canonical watch url.
function canonUrl(input) {
  const s = String(input || "").trim();
  if (!s) return null;
  if (/^[\w-]{11}$/.test(s)) return "https://www.youtube.com/watch?v=" + s;
  if (/^https?:\/\//i.test(s)) return s;
  return null;
}

// A plain search phrase ("Bohemian Rhapsody Queen") becomes yt-dlp's own
// ytsearch target, so callers never need to resolve a video id themselves.
function searchTarget(q) {
  const s = String(q || "").trim().replace(/[\r\n]+/g, " ").slice(0, 200);
  if (!s) return null;
  return "ytsearch1:" + s;
}

app.get("/", (_req, res) =>
  res.type("text/plain").send("SYNC music backend up. GET /audio?v=<id|url> or /audio?q=<search>"));

app.get("/health", (_req, res) => res.json({ ok: true, cookies: HAS_COOKIES }));

app.get("/audio", (req, res) => {
  const url =
    canonUrl(req.query.v || req.query.url || req.query.id) ||
    searchTarget(req.query.q || req.query.search);
  if (!url) return res.status(400).json({ error: "missing or bad v/url/q param" });

  const args = [
    url,
    "-f", "bestaudio/best",
    "--no-playlist",
    "--match-filter", "duration < " + MAX_SECONDS,
    // YouTube 403s / bot-checks datacenter IPs on the default web client. The
    // mobile/tv clients use a different API that usually serves audio without
    // cookies or a PO token; yt-dlp tries them in order until one works.
    "--extractor-args", "youtube:player_client=ios,tv,android,web_embedded,mweb,web",
    "--retries", "5",
    "--fragment-retries", "5",
    "--force-ipv4",
    "--quiet", "--no-warnings",
    "-o", "-",
  ];
  if (HAS_COOKIES) args.push("--cookies", COOKIE_FILE);

  const dl = spawn(YTDLP, args, { stdio: ["ignore", "pipe", "pipe"] });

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
