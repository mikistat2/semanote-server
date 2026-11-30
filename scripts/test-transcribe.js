// Usage: npm run test:transcribe -- path/to/lecture.m4a
// Transcribes a local audio file with the STT_PROVIDER from server/.env.
// Does not touch the database.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { transcribe } from "../src/services/stt.js";

const MIME = {
  ".webm": "audio/webm",
  ".ogg": "audio/ogg",
  ".m4a": "audio/mp4",
  ".mp4": "audio/mp4",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".flac": "audio/flac",
};

const file = process.argv[2];
if (!file) {
  console.error("Usage: npm run test:transcribe -- <audio-file>");
  process.exit(1);
}

const buffer = await readFile(file);
const mb = buffer.length / (1024 * 1024);
console.error(`Sending ${path.basename(file)} (${mb.toFixed(1)} MB)...`);
if (mb > 25) console.error("Note: the prototype's upload limit is 25 MB per segment.");

const started = Date.now();
try {
  const text = await transcribe(buffer, {
    filename: path.basename(file),
    mimetype: MIME[path.extname(file).toLowerCase()] || "audio/webm",
  });
  console.error(`Done in ${((Date.now() - started) / 1000).toFixed(1)}s\n`);
  console.log(text);
} catch (err) {
  console.error("Transcription failed:", err.message);
  process.exit(1);
}
