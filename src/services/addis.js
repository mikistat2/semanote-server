// Addis AI provider. Only this file knows about Addis, so the provider can be
// swapped later by re-implementing `transcribe` and `summarize`.
//
// Verified against the docs (Nov 2026):
//  - STT:     POST /api/v1/scribe/transcribe?backend=turbo&request_id=...
//             header x-api-key, multipart field `audio`. Result: { data: { text } }
//             May answer 202 (still processing) -> poll GET /api/v1/scribe/requests/{id}
//             429 carries Retry-After; retry with the SAME request_id.
//             Formats: WAV, MP3, M4A, WebM, OGG, FLAC (so no ffmpeg needed).
//             Language defaults to Amharic (am).
//  - Summary: POST /api/v1/chat_generate  { prompt, target_language, generation_config }
//             Result: { response_text, finish_reason }

import { ulid } from "ulid";

const BASE_URL = process.env.ADDIS_BASE_URL || "https://api.addisassistant.com";
const BACKEND = "turbo"; // "turbo" (default, 3x speed) or "standard"; same price
const MAX_SUMMARY_INPUT_CHARS = 20000; // guard against oversized prompts

export class AddisError extends Error {
  constructor(message, { status, code } = {}) {
    super(message);
    this.name = "AddisError";
    this.status = status;
    this.code = code;
  }
}

function apiKey() {
  const key = process.env.ADDIS_API_KEY;
  if (!key) throw new AddisError("ADDIS_API_KEY is not set on the server", { code: "NO_API_KEY" });
  return key;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fetch wrapper: turns network failures into a readable error (no headers/keys in it).
async function call(url, init) {
  try {
    return await fetch(url, init);
  } catch {
    throw new AddisError("Could not reach Addis AI (network error). Check your connection and try again.", {
      status: 503,
      code: "ADDIS_UNREACHABLE",
    });
  }
}

async function readError(res) {
  // Never include request headers (the key) in errors.
  let detail = "";
  try {
    const body = await res.json();
    detail = body?.error?.message || body?.message || body?.error || JSON.stringify(body);
  } catch {
    detail = res.statusText;
  }
  return `Addis AI responded ${res.status}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`;
}

/**
 * Transcribe one audio segment (Amharic).
 * @param {Buffer} buffer   audio bytes
 * @param {{ filename?: string, mimetype?: string, language?: string }} opts
 * @returns {Promise<string>} transcript text
 */
export async function transcribe(buffer, { filename = "audio.webm", mimetype = "audio/webm", language } = {}) {
  const key = apiKey();
  const requestId = ulid(); // unique per segment; reused only for retries/polling

  const params = new URLSearchParams({ backend: BACKEND, request_id: requestId });
  if (language && language !== "am") params.set("language", language);

  const cleanType = (mimetype || "audio/webm").split(";")[0]; // drop ;codecs=opus
  const form = new FormData();
  form.append("audio", new Blob([buffer], { type: cleanType }), filename);

  const url = `${BASE_URL}/api/v1/scribe/transcribe?${params}`;
  let res = await call(url, { method: "POST", headers: { "x-api-key": key }, body: form });

  // Busy: wait and retry once with the same request_id.
  if (res.status === 429) {
    const wait = Math.min(Number(res.headers.get("retry-after")) || 3, 30) * 1000;
    await sleep(wait);
    res = await call(url, { method: "POST", headers: { "x-api-key": key }, body: form });
  }

  // Still processing: poll until done (max ~3 min).
  const pollUrl = `${BASE_URL}/api/v1/scribe/requests/${encodeURIComponent(requestId)}`;
  for (let i = 0; i < 60 && (res.status === 202 || res.status === 409); i++) {
    if (res.status === 409) {
      // 409 can mean IN_PROGRESS while polling; anything else is a real error.
      const body = await res.clone().json().catch(() => ({}));
      const code = body?.error?.code || body?.code;
      if (code && code !== "IN_PROGRESS") break;
    }
    await sleep((Number(res.headers.get("retry-after")) || 3) * 1000);
    res = await call(pollUrl, { headers: { "x-api-key": key } });
  }

  if (!res.ok) throw new AddisError(await readError(res), { status: res.status });

  const json = await res.json();
  const text = json?.data?.text;
  if (typeof text !== "string") {
    throw new AddisError("Unexpected transcription response shape (no data.text)", { status: 502 });
  }
  return text.trim();
}

/**
 * Summarize a transcript in Amharic.
 * @param {string} transcript
 * @returns {Promise<string>} summary text
 */
export async function summarize(transcript) {
  const key = apiKey();
  const text = transcript.slice(0, MAX_SUMMARY_INPUT_CHARS);

  // "Summarize this lecture transcript briefly in Amharic: main topics, key points,
  //  and important terms, as short bullet points."
  const prompt =
    "ከታች ያለውን የትምህርት ክፍል (ሌክቸር) ጽሑፍ በአማርኛ በአጭሩ አጠቃልል። ዋና ዋና ርዕሰ ጉዳዮችን፣ ቁልፍ ነጥቦችንና አስፈላጊ ቃላትን በአጫጭር ነጥቦች ዘርዝር።\n\n" +
    text;

  const res = await call(`${BASE_URL}/api/v1/chat_generate`, {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      target_language: "am",
      generation_config: { temperature: 0.3, maxOutputTokens: 800 },
    }),
  });

  if (!res.ok) throw new AddisError(await readError(res), { status: res.status });

  const json = await res.json();
  if (typeof json?.response_text !== "string") {
    throw new AddisError("Unexpected chat response shape (no response_text)", { status: 502 });
  }
  return json.response_text.trim();
}

/**
 * Create Amharic revision cards from a transcript or summary.
 * @returns {Promise<Array<{question: string, answer: string}>>}
 */
export async function generateRevisions(text) {
  const key = apiKey();
  const source = text.slice(0, MAX_SUMMARY_INPUT_CHARS);
  const prompt =
    "ከዚህ በታች ካለው የትምህርት ጽሑፍ 6 እና 10 መካከል የተወሰኑ የክለሳ ካርዶች አዘጋጅ። " +
    "በአማርኛ ጥያቄና ግልጽ መልስ ስጥ። " +
    "እንዲህ ባለ JSON ብቻ መልስ: {\"cards\":[{\"question\":\"...\",\"answer\":\"...\"}]}\n\n" +
    source;

  const res = await call(`${BASE_URL}/api/v1/chat_generate`, {
    method: "POST",
    headers: { "x-api-key": key, "Content-Type": "application/json" },
    body: JSON.stringify({
      prompt,
      target_language: "am",
      generation_config: { temperature: 0.3, maxOutputTokens: 1200 },
    }),
  });

  if (!res.ok) throw new AddisError(await readError(res), { status: res.status });

  const json = await res.json();
  if (typeof json?.response_text !== "string") {
    throw new AddisError("Unexpected chat response shape (no response_text)", { status: 502 });
  }

  const raw = json.response_text.trim();
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw new AddisError("Revision AI returned invalid JSON.", { status: 502 });
  }

  let parsed;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    throw new AddisError("Revision AI returned invalid JSON.", { status: 502 });
  }

  const cards = Array.isArray(parsed?.cards)
    ? parsed.cards
        .filter((card) => card && typeof card.question === "string" && typeof card.answer === "string")
        .map((card) => ({ question: card.question.trim(), answer: card.answer.trim() }))
        .filter((card) => card.question && card.answer)
    : [];

  if (cards.length === 0) {
    throw new AddisError("Revision AI did not return usable cards.", { status: 502 });
  }
  return cards;
}
