const http = require("node:http");
const https = require("node:https");
const path = require("node:path");
const fs = require("node:fs");
const { URL } = require("node:url");

const PORT = Number(process.env.PORT || 3000);
const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");

function send(res, status, body, type = "application/json; charset=utf-8", headers = {}) {
  res.writeHead(status, { "content-type": type, "x-content-type-options": "nosniff", ...headers });
  res.end(body);
}

function safeFilename(name) {
  return (name || "suno-audio").replace(/[^\w.-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 100) || "suno-audio";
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

function request(url, options = {}) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === "https:" ? https : http;
    const req = lib.request(url, options, (res) => {
      const chunks = [];
      res.on("data", chunk => chunks.push(chunk));
      res.on("end", () => resolve({
        status: res.statusCode || 0,
        headers: res.headers,
        body: Buffer.concat(chunks)
      }));
    });
    req.setTimeout(30000, () => req.destroy(new Error("Upstream request timed out")));
    req.on("error", reject);
    req.end();
  });
}

async function handle(req, res) {
  const base = `http://${req.headers.host || `localhost:${PORT}`}`;
  const u = new URL(req.url, base);

  if (req.method === "GET" && (u.pathname === "/" || u.pathname === "/index.html")) {
    const html = fs.readFileSync(path.join(PUBLIC, "index.html"));
    return send(res, 200, html, "text/html; charset=utf-8");
  }

  if (req.method === "GET" && u.pathname === "/api/suno") {
    const sunoUrl = u.searchParams.get("url") || "";
    if (!validSunoUrl(sunoUrl)) {
      return send(res, 400, JSON.stringify({ error: "Enter a valid https://suno.com/song/... URL." }));
    }

    const api = new URL("https://masteraudio.pro/api/suno");
    api.searchParams.set("url", sunoUrl);
    api.searchParams.set("download", "true");

    try {
      const upstream = await request(api, {
        method: "GET",
        headers: {
          "accept": "*/*",
          "referer": "https://masteraudio.pro/tools/suno-downloader",
          "user-agent": "Mozilla/5.0 SunoAudioUtility/1.0"
        }
      });
      const type = String(upstream.headers["content-type"] || "");
      if (upstream.status < 200 || upstream.status >= 300) {
        return send(res, 502, JSON.stringify({
          error: `MasterAudio returned HTTP ${upstream.status}.`,
          upstreamStatus: upstream.status,
          detail: upstream.body.toString("utf8").slice(0, 1200)
        }));
      }
      if (type.includes("application/json") || upstream.body.toString("utf8", 0, 1) === "{") {
        let data;
        try { data = JSON.parse(upstream.body.toString("utf8")); }
        catch { return send(res, 502, JSON.stringify({ error: "MasterAudio returned invalid JSON." })); }
        return send(res, 200, JSON.stringify(data));
      }
      // Some download endpoints may return audio bytes directly.
      res.writeHead(200, {
        "content-type": type || "audio/mp4",
        "content-disposition": 'attachment; filename="suno-audio.m4a"',
        "x-content-type-options": "nosniff"
      });
      return res.end(upstream.body);
    } catch (err) {
      return send(res, 502, JSON.stringify({ error: `Could not reach MasterAudio: ${err.message}` }));
    }
  }

  if (req.method === "GET" && u.pathname === "/api/download") {
    const audioValue = u.searchParams.get("url") || "";
    let audioUrl;
    try { audioUrl = new URL(audioValue); } catch {
      return send(res, 400, JSON.stringify({ error: "Invalid audio URL." }));
    }
    // Restrict proxy downloads to HTTPS CloudFront hosts to prevent arbitrary URL fetching.
    if (audioUrl.protocol !== "https:" || !audioUrl.hostname.endsWith(".cloudfront.net")) {
      return send(res, 400, JSON.stringify({ error: "Audio URL host is not an approved CloudFront host." }));
    }
    const filename = safeFilename(u.searchParams.get("filename")) + ".m4a";
    try {
      const upstream = await request(audioUrl, {
        headers: { "user-agent": "Mozilla/5.0 SunoAudioUtility/1.0" }
      });
      if (upstream.status < 200 || upstream.status >= 300) {
        return send(res, 502, JSON.stringify({ error: `Audio host returned HTTP ${upstream.status}.` }));
      }
      res.writeHead(200, {
        "content-type": upstream.headers["content-type"] || "audio/mp4",
        "content-length": upstream.body.length,
        "content-disposition": `attachment; filename="${filename}"`,
        "x-content-type-options": "nosniff"
      });
      return res.end(upstream.body);
    } catch (err) {
      return send(res, 502, JSON.stringify({ error: `Audio download failed: ${err.message}` }));
    }
  }

  return send(res, 404, JSON.stringify({ error: "Not found." }));
}

http.createServer((req, res) => {
  handle(req, res).catch(err => send(res, 500, JSON.stringify({ error: err.message })));
}).listen(PORT, () => {
  console.log(`Suno Audio Downloader running at http://localhost:${PORT}`);
});
