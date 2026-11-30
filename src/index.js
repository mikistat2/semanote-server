import express from "express";
import cors from "cors";
import multer from "multer";
import lecturesRouter from "./routes/lectures.js";

const app = express();
const PORT = process.env.PORT || 3001;
const allowedOrigins = new Set(
  (process.env.FRONTEND_ORIGIN || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);

app.use(cors({
  origin(origin, callback) {
    callback(null, !origin || allowedOrigins.has(origin));
  },
}));
app.use(express.json());

app.get("/api/health", (_req, res) => res.json({ ok: true }));
app.use("/api/lectures", lecturesRouter);

// Express 5 forwards async errors here; this also handles multer errors.
// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  if (err instanceof multer.MulterError) {
    return res.status(400).json({ error: { code: err.code, message: err.message } });
  }
  console.error("Unhandled error:", err.message);
  if (err.cause) {
    console.error("Underlying error:", err.cause.message || String(err.cause), err.cause.code || "");
  }
  res.status(500).json({ error: { code: "INTERNAL", message: "Something went wrong on the server." } });
});

app.listen(PORT, () => console.log(`Sema Note server listening on http://localhost:${PORT}`));
