const http = require("http");
const fs = require("fs");
const path = require("path");

function loadLocalEnv() {
  const envPath = path.join(__dirname, ".env");
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;
    const separator = trimmed.indexOf("=");
    const key = trimmed.slice(0, separator).trim();
    const value = trimmed.slice(separator + 1).trim().replace(/^["']|["']$/g, "");
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadLocalEnv();

const PORT = Number(process.env.PORT || 8787);
const ROOT = __dirname;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".ico": "image/x-icon"
};

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body)
  });
  res.end(body);
}

async function handleGithubProxy(req, res) {
  try {
    const requestUrl = new URL(req.url, `http://${req.headers.host}`);
    const target = new URL(requestUrl.searchParams.get("url") || "");
    if (target.hostname !== "api.github.com") {
      sendJson(res, 400, { message: "Only api.github.com requests are allowed." });
      return;
    }

    const headers = {
      Accept: "application/vnd.github+json",
      "User-Agent": "ai-tpm-copilot",
      "X-GitHub-Api-Version": "2022-11-28"
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }

    const githubResponse = await fetch(target, { headers });
    const body = await githubResponse.text();
    res.writeHead(githubResponse.status, {
      "Content-Type": githubResponse.headers.get("content-type") || "application/json; charset=utf-8",
      "x-ratelimit-limit": githubResponse.headers.get("x-ratelimit-limit") || "",
      "x-ratelimit-remaining": githubResponse.headers.get("x-ratelimit-remaining") || "",
      "x-ratelimit-reset": githubResponse.headers.get("x-ratelimit-reset") || "",
      "x-copilot-github-token-used": process.env.GITHUB_TOKEN ? "true" : "false"
    });
    res.end(body);
  } catch (error) {
    console.error(error);
    sendJson(res, 502, { message: "Could not fetch from GitHub." });
  }
}

function serveStatic(req, res) {
  const requestUrl = new URL(req.url, `http://${req.headers.host}`);
  const rawPath = requestUrl.pathname === "/" ? "/index.html" : requestUrl.pathname;
  const safePath = path.normalize(decodeURIComponent(rawPath)).replace(/^(\.\.[/\\])+/, "");
  const filePath = path.join(ROOT, safePath);

  if (!filePath.startsWith(ROOT)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.readFile(filePath, (error, content) => {
    if (error) {
      res.writeHead(404);
      res.end("Not found");
      return;
    }
    const contentType = MIME_TYPES[path.extname(filePath)] || "application/octet-stream";
    res.writeHead(200, { "Content-Type": contentType });
    res.end(content);
  });
}

const server = http.createServer((req, res) => {
  if (req.method === "GET" && req.url.startsWith("/api/github")) {
    handleGithubProxy(req, res);
    return;
  }
  if (req.method === "GET" || req.method === "HEAD") {
    serveStatic(req, res);
    return;
  }
  res.writeHead(405);
  res.end("Method not allowed");
});

server.listen(PORT, () => {
  const githubMode = process.env.GITHUB_TOKEN ? "GitHub token enabled server-side" : "no GitHub token; unauthenticated GitHub rate limits apply";
  console.log(`AI TPM Copilot running at http://localhost:${PORT}`);
  console.log(githubMode);
});
