import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { classify } from "./mock-ai.mjs";

const html = await readFile(new URL("./index.html", import.meta.url));
const MODEL_TIMEOUT_MS = 300;
const TOPICS = new Set(["delivery", "pricing", "other"]);

export const MANUAL_REVIEW = { status: "manual_review", topic: null, draft: null };

function json(response, status, body) {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

export function parseInput(raw) {
  let body;
  try {
    body = JSON.parse(raw);
  } catch {
    return { ok: false };
  }
  if (!body || typeof body !== "object" || typeof body.text !== "string" || body.text.trim() === "") {
    return { ok: false };
  }
  return { ok: true, text: body.text };
}

export async function triageText(text) {
  const signal = AbortSignal.timeout(MODEL_TIMEOUT_MS);
  try {
    const raw = await classify(text, { signal });
    const parsed = JSON.parse(raw);
    const topic = parsed?.topic;
    const draft = parsed?.draft;
    if (!TOPICS.has(topic) || typeof draft !== "string" || draft.trim() === "") {
      return MANUAL_REVIEW;
    }
    return { status: "ready", topic, draft };
  } catch {
    return MANUAL_REVIEW;
  }
}

async function handleTriage(request, response) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const input = parseInput(Buffer.concat(chunks).toString("utf8"));
  if (!input.ok) return json(response, 400, { status: "invalid_input" });
  return json(response, 200, await triageText(input.text));
}

export function createTriageServer() {
  return createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/") {
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.method !== "POST" || request.url !== "/api/triage") {
      return json(response, 404, { status: "not_found" });
    }
    try {
      await handleTriage(request, response);
    } catch {
      json(response, 500, { status: "server_error" });
    }
  });
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  createTriageServer().listen(Number(process.env.PORT || 3000), "127.0.0.1");
}
