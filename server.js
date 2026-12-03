const http = require("node:http");
const https = require("node:https");
const { URL } = require("node:url");
const { spawn } = require("node:child_process");
const ffmpegPath = require("ffmpeg-static");

const PORT = Number(process.env.PORT || 3000);
const MAX_AUDIO_BYTES = 100 * 1024 * 1024;
const TIMEOUT_MS = 60000;

function sendJson(res, status, data) {
  const body = Buffer.from(JSON.stringify(data));
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": body.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  res.end(body);
}

function safeFilename(value) {
  return String(value || "suno-audio")
    .normalize("NFKD")
    .replace(/[^\w.-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 90) || "suno-audio";
}

function validSunoUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === "https:" &&
      (u.hostname === "suno.com" || u.hostname === "www.suno.com") &&
      /^\/song\/[a-zA-Z0-9-]+\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

function httpGet(url, headers = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : null;
    if (!lib) return reject(new Error("Only HTTPS upstream URLs are allowed."));

    const req = lib.get(url, { headers }, (upstream) => {
      const chunks = [];
      let size = 0;
      upstream.on("data", (chunk) => {
        size += chunk.length;
        if (size > MAX_AUDIO_BYTES) {
          req.destroy(new Error("The audio file exceeds the 100 MB limit."));
          return;
        }
        chunks.push(chunk);
      });
      upstream.on("end", () => resolve({
        status: upstream.statusCode || 0,
        headers: upstream.headers,
        body: Buffer.concat(chunks)
      }));
      upstream.on("error", reject);
    });

    req.setTimeout(TIMEOUT_MS, () => req.destroy(new Error("Upstream request timed out.")));
    req.on("error", reject);
  });
}

async function getSourceAudio(sunoUrl) {
  const apiUrl = new URL("https://masteraudio.pro/api/suno");
  apiUrl.searchParams.set("url", sunoUrl);
  apiUrl.searchParams.set("download", "true");

  const result = await httpGet(apiUrl, {
    "accept": "*/*",
    "referer": "https://masteraudio.pro/tools/suno-downloader",
    "user-agent": "Mozilla/5.0 SunoAudioAPI/1.0"
  });

  if (result.status < 200 || result.status >= 300) {
    throw new Error(`MasterAudio returned HTTP ${result.status}.`);
  }

  const contentType = String(result.headers["content-type"] || "").toLowerCase();
  const firstChar = result.body.toString("utf8", 0, 1);
  const looksJson = contentType.includes("application/json") || firstChar === "{";

  if (!looksJson) {
    if (!result.body.length) throw new Error("MasterAudio returned an empty audio file.");
    return { audio: result.body, title: "suno-audio", encrypted: false };
  }

  let data;
  try {
    data = JSON.parse(result.body.toString("utf8"));
  } catch {
    throw new Error("MasterAudio returned invalid JSON.");
  }

  if (data.error) throw new Error(String(data.error));
  if (!data.audioUrl) throw new Error("MasterAudio response did not include an audioUrl.");
  if (data.encrypted === true) {
    const error = new Error("The source is marked encrypted. This API does not decrypt or bypass encryption.");
    error.statusCode = 422;
    throw error;
  }

  let audioUrl;
  try { audioUrl = new URL(data.audioUrl); } catch {
    throw new Error("MasterAudio returned an invalid audio URL.");
  }
  if (audioUrl.protocol !== "https:" || !audioUrl.hostname.endsWith(".cloudfront.net")) {
    throw new Error("MasterAudio returned an unsupported audio host.");
  }

  const audioResult = await httpGet(audioUrl, {
    "accept": "*/*",
    "user-agent": "Mozilla/5.0 SunoAudioAPI/1.0"
  });
  if (audioResult.status < 200 || audioResult.status >= 300) {
    throw new Error(`Audio host returned HTTP ${audioResult.status}.`);
  }
  if (!audioResult.body.length) throw new Error("The audio host returned an empty file.");

  return {
    audio: audioResult.body,
    title: data.title || "suno-audio",
    encrypted: data.encrypted === true
  };
}

function convertToMp3(inputBuffer) {
  return new Promise((resolve, reject) => {
    if (!ffmpegPath) return reject(new Error("FFmpeg is unavailable on this server."));

    const ffmpeg = spawn(ffmpegPath, [
      "-hide_banner", "-loglevel", "error",
      "-i", "pipe:0",
      "-map", "0:a:0",
      "-vn",
      "-codec:a", "libmp3lame",
      "-b:a", "192k",
      "-f", "mp3",
      "pipe:1"
    ]);

    const output = [];
    let outputSize = 0;
    let stderr = "";
    ffmpeg.stdout.on("data", (chunk) => {
      outputSize += chunk.length;
      if (outputSize > MAX_AUDIO_BYTES) {
        ffmpeg.kill("SIGKILL");
        reject(new Error("Converted MP3 exceeds the 100 MB limit."));
        return;
      }
      output.push(chunk);
    });
    ffmpeg.stderr.on("data", chunk => { stderr += chunk.toString(); });
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => {
      if (code === 0 && output.length) return resolve(Buffer.concat(output));
      reject(new Error(stderr.trim() || "FFmpeg could not decode this audio. It may be encrypted or unsupported."));
    });
    ffmpeg.stdin.on("error", () => {});
    ffmpeg.stdin.end(inputBuffer);
  });
}

async function handle(req, res) {
  const base = `http://${req.headers.host || `localhost:${PORT}`}`;
  const requestUrl = new URL(req.url, base);

  if (req.method === "GET" && requestUrl.pathname === "/") {
    return sendJson(res, 200, {
      name: "Suno to MP3 API",
      endpoint: "GET /api/mp3?url=https://suno.com/song/SONG_ID",
      response: "audio/mpeg",
      note: "Use only audio you own or are authorized to download. Encrypted audio is not decrypted."
    });
  }

  if (req.method === "GET" && requestUrl.pathname === "/health") {
    return sendJson(res, 200, { status: "ok" });
  }

  if (req.method !== "GET" || requestUrl.pathname !== "/api/mp3") {
    return sendJson(res, 404, { error: "Not found. Use GET /api/mp3?url=<Suno song URL>." });
  }

  const sunoUrl = requestUrl.searchParams.get("url") || "";
  if (!validSunoUrl(sunoUrl)) {
    return sendJson(res, 400, { error: "Provide a valid https://suno.com/song/<id> URL." });
  }

  try {
    const source = await getSourceAudio(sunoUrl);
    const mp3 = await convertToMp3(source.audio);
    const filename = `${safeFilename(source.title)}.mp3`;
    res.writeHead(200, {
      "content-type": "audio/mpeg",
      "content-length": mp3.length,
      "content-disposition": `attachment; filename="${filename}"`,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff"
    });
    res.end(mp3);
  } catch (error) {
    const status = error.statusCode || 502;
    if (!res.headersSent) sendJson(res, status, { error: error.message || "MP3 conversion failed." });
    else res.destroy(error);
  }
}

http.createServer((req, res) => {
  handle(req, res).catch(error => {
    if (!res.headersSent) sendJson(res, 500, { error: error.message || "Internal server error." });
    else res.destroy(error);
  });
}).listen(PORT, () => {
  console.log(`Suno to MP3 API listening on port ${PORT}`);
});
