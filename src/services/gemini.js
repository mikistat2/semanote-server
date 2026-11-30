import { GoogleGenAI } from "@google/genai";
import { toFlac } from "./audio.js";

const MAX_TEXT_INPUT_CHARS = 20000;
const DEFAULT_TEXT_MODEL = "gemini-3.5-flash-lite";
let client;

function getClient() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.startsWith("replace-with-")) {
    throw Object.assign(new Error("GEMINI_API_KEY is not set to a valid server-side key."), {
      status: 500,
      code: "GEMINI_KEY_MISSING",
    });
  }
  return (client ??= new GoogleGenAI({ apiKey, httpOptions: { apiVersion: "v1beta" } }));
}

function geminiError(error, operation, code) {
  const status = Number(error?.status ?? error?.statusCode);
  if (status === 401 || status === 403) {
    return Object.assign(
      new Error("Gemini rejected GEMINI_API_KEY. Create or enable a valid Gemini API key for the Generative Language API, update server/.env, and restart the API."),
      { status, code: "GEMINI_AUTH" },
    );
  }

  return Object.assign(new Error(`${operation}: ${error.message}`), {
    status: status >= 400 ? status : 502,
    code: error?.code || code,
  });
}

function responseText(interaction) {
  if (typeof interaction.output_text === "string" && interaction.output_text.trim()) {
    return interaction.output_text.trim();
  }

  const outputs = [
    ...(Array.isArray(interaction.outputs) ? interaction.outputs : []),
    ...(Array.isArray(interaction.steps)
      ? interaction.steps
          .filter((step) => step.type === "model_output")
          .flatMap((step) => step.content || [])
      : []),
  ];
  return outputs
    .filter((item) => item?.type === "text" && typeof item.text === "string")
    .map((item) => item.text.trim())
    .filter(Boolean)
    .join("\n");
}

async function generateText(prompt, operation) {
  try {
    const interaction = await getClient().interactions.create({
      model: process.env.GEMINI_TEXT_MODEL || DEFAULT_TEXT_MODEL,
      input: prompt,
    });

    const text = responseText(interaction);
    if (!text) {
      throw new Error(`Gemini returned no text (interaction status: ${interaction.status || "unknown"}).`);
    }
    return text;
  } catch (error) {
    throw geminiError(error, operation, "GEMINI_TEXT_FAILED");
  }
}

export async function transcribe(buffer) {
  const ai = getClient();
  const flac = await toFlac(buffer);
  let file;

  try {
    file = await ai.files.upload({
      file: new Blob([flac], { type: "audio/flac" }),
      config: { mimeType: "audio/flac" },
    });

    if (!file.uri || !file.mimeType) {
      throw new Error("Gemini file upload returned no audio URI or MIME type.");
    }

    const interaction = await ai.interactions.create({
      model: process.env.GEMINI_STT_MODEL || "gemini-3.5-transcribe",
      input: [{ type: "audio", uri: file.uri, mime_type: file.mimeType }],
      generation_config: { transcription_config: { language_codes: ["am-ET"] } },
    });

    const text = responseText(interaction);
    if (!text) {
      const fields = Object.keys(interaction).filter((key) =>
        ["output_text", "outputs", "steps", "status", "errors"].includes(key)
      );
      throw new Error(
        `Gemini returned no transcript (interaction status: ${interaction.status || "unknown"}; response fields: ${fields.join(", ") || "none"}). Check that the recording contains audible speech.`,
      );
    }
    return text;
  } catch (error) {
    throw geminiError(error, "Gemini transcription failed", "GEMINI_TRANSCRIBE_FAILED");
  } finally {
    if (file?.name) {
      try {
        await ai.files.delete({ name: file.name });
      } catch {
        console.warn("Could not delete a temporary Gemini audio upload.");
      }
    }
  }
}

export async function summarize(transcript) {
  const source = transcript.slice(0, MAX_TEXT_INPUT_CHARS);
  return generateText(
    `Summarize the following lecture transcript in concise, clear Amharic. Include the main topic and key points as short bullet points. Do not add facts that are not in the transcript.\n\n${source}`,
    "Gemini summary generation failed",
  );
}

export async function generateRevisions(sourceText) {
  const source = sourceText.slice(0, MAX_TEXT_INPUT_CHARS);
  const response = await generateText(
    `Create 8 useful revision flashcards from this lecture material. Write both questions and answers in Amharic. Return only valid JSON with this shape: {"cards":[{"question":"...","answer":"..."}]}. Do not include markdown fences or any text outside the JSON.\n\n${source}`,
    "Gemini revision generation failed",
  );

  const start = response.indexOf("{");
  const end = response.lastIndexOf("}");
  if (start < 0 || end < start) {
    throw Object.assign(new Error("Gemini returned invalid JSON for revision cards."), {
      status: 502,
      code: "INVALID_REVISION_RESPONSE",
    });
  }

  let parsed;
  try {
    parsed = JSON.parse(response.slice(start, end + 1));
  } catch {
    throw Object.assign(new Error("Gemini returned invalid JSON for revision cards."), {
      status: 502,
      code: "INVALID_REVISION_RESPONSE",
    });
  }

  const cards = Array.isArray(parsed?.cards)
    ? parsed.cards
        .filter((card) => card && typeof card.question === "string" && typeof card.answer === "string")
        .map((card) => ({ question: card.question.trim(), answer: card.answer.trim() }))
        .filter((card) => card.question && card.answer)
        .slice(0, 10)
    : [];
  if (cards.length === 0) {
    throw Object.assign(new Error("Gemini returned no usable revision cards."), {
      status: 502,
      code: "INVALID_REVISION_RESPONSE",
    });
  }
  return cards;
}
