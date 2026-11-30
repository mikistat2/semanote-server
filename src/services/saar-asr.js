import { AddisError } from "./addis.js";

const SAAR_ASR_URL = process.env.SAAR_ASR_URL || "http://127.0.0.1:3002";

export async function transcribeSaar(buffer, { filename = "audio.webm", mimetype = "audio/webm" } = {}) {
  const form = new FormData();
  form.append("audio", new Blob([buffer], { type: mimetype }), filename);

  let res;
  try {
    res = await fetch(`${SAAR_ASR_URL}/transcribe`, {
      method: "POST",
      body: form,
    });
  } catch {
    throw new AddisError("The local SaarAI ASR server is not reachable.", {
      status: 503,
      code: "ASR_UNREACHABLE",
    });
  }

  if (!res.ok) {
    throw new AddisError(`SaarAI ASR responded ${res.status}.`, {
      status: res.status,
      code: "ASR_FAILED",
    });
  }

  const json = await res.json();
  if (typeof json?.text !== "string") {
    throw new AddisError("Unexpected local ASR response shape (no text).", { status: 502 });
  }
  return json.text.trim();
}
