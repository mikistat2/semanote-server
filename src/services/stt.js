import { transcribe as addis } from "./addis.js";
import { transcribe as gemini } from "./gemini.js";
import { transcribeSaar as local } from "./saar-asr.js";

const providers = { local, addis, gemini };

export function transcribe(buffer, options) {
  const name = process.env.STT_PROVIDER || "local";
  const provider = providers[name];
  if (!provider) {
    throw new Error(`Unknown STT_PROVIDER "${name}". Use local, addis, or gemini.`);
  }
  return provider(buffer, options);
}
