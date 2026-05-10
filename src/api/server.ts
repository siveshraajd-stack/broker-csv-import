import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { ParserRegistry, UnrecognisedFormatError } from "../core/registry.js";

const app = new Hono();
const registry = new ParserRegistry();

/**
 * POST /import
 *
 * Accepts a CSV file as multipart/form-data (field name: "file")
 * OR as a raw text/csv body.
 *
 * Returns:
 * {
 *   total:   number,   // rows processed
 *   valid:   number,   // rows that produced a valid Trade
 *   skipped: number,   // rows that were skipped due to errors
 *   errors:  Array<{ row: number; reason: string }>,
 *   trades:  Trade[]   // validated trade objects
 * }
 */
app.post("/import", async (c) => {
  let csvText: string;

  const contentType = c.req.header("content-type") ?? "";

  try {
    if (contentType.includes("multipart/form-data")) {
      // ── Multipart upload ─────────────────────────────────────────────────
      const formData = await c.req.formData();
      const file = formData.get("file");

      if (!file || typeof file === "string") {
        return c.json({ error: "No file uploaded. Send a CSV file under the 'file' field." }, 400);
      }

      csvText = await (file as File).text();
    } else {
      // ── Raw body (text/csv or application/octet-stream) ──────────────────
      csvText = await c.req.text();
    }

    const parser = registry.detect(csvText);
const result = registry.parseCSV(csvText);

return c.json({
  broker: parser?.brokerName.toLowerCase() ?? "unknown",
  ...result
}, 200);
  } catch (err) {
    if (err instanceof UnrecognisedFormatError) {
      return c.json({ error: err.message }, 422);
    }

    const message = err instanceof Error ? err.message : "Unknown error";
    return c.json({ error: `Internal server error: ${message}` }, 500);
  }
});

// ── Health check ───────────────────────────────────────────────────────────────
app.get("/health", (c) => c.json({ status: "ok" }));

// ── 404 catch-all ──────────────────────────────────────────────────────────────
app.notFound((c) => c.json({ error: "Not found" }, 404));

// ── Start server ───────────────────────────────────────────────────────────────
const PORT = Number(process.env["PORT"] ?? 3000);

serve({ fetch: app.fetch, port: PORT }, () => {
  console.log(`🚀  Broker CSV Import Service running on http://localhost:${PORT}`);
  console.log(`   POST /import  — upload a broker CSV file`);
  console.log(`   GET  /health  — liveness check`);
});

export { app };
