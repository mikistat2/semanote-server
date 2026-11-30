import os
import tempfile

from fastapi import FastAPI, File, UploadFile
from fastapi.concurrency import run_in_threadpool
from transformers import pipeline


MODEL_ID = os.getenv("SAAR_ASR_MODEL", "SaarAI/Amharic-ASR-v3")
ASR_DEVICE = int(os.getenv("ASR_DEVICE", "-1"))

app = FastAPI(title="Sema Note Amharic ASR")
asr = pipeline(
    "automatic-speech-recognition",
    model=MODEL_ID,
    device=ASR_DEVICE,
)


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_ID}


@app.post("/transcribe")
async def transcribe(audio: UploadFile = File(...)):
    suffix = os.path.splitext(audio.filename or "audio.webm")[1] or ".webm"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as temp:
        temp.write(await audio.read())
        temp_path = temp.name

    try:
        result = await run_in_threadpool(asr, temp_path)
        text = result.get("text", "").strip()
        return {"text": text}
    finally:
        os.unlink(temp_path)
