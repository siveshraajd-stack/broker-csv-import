import Papa from "papaparse";
import { TradeSchema, type ImportResult, type ImportError, type Trade } from "../core/schema.js";
import type { BrokerParser } from "./interface.js";

/**
 * Broker B — Interactive Brokers (IBKR)-style CSV parser.
 *
 * Expected columns (case-insensitive):
 *   symbol, buysell, quantity, price, datetime, currency
 *
 * Rules applied:
 *  - side mapping: "BOT" → BUY, "SLD" → SELL
 *  - Date: primarily ISO 8601; falls back to MM/DD/YYYY edge case
 *  - Symbol: dots replaced with slashes ("EUR.USD" → "EUR/USD")
 *  - Rows with zero quantity are skipped
 *  - Rows with any required empty field are skipped
 */
export class IBKRParser implements BrokerParser {
  readonly brokerName = "IBKR";

  private static readonly REQUIRED_HEADERS = ["symbol", "buysell", "quantity", "price", "datetime", "currency"];

  canParse(headers: string[]): boolean {
    return IBKRParser.REQUIRED_HEADERS.every((h) => headers.includes(h));
  }

  parse(csvText: string): ImportResult {
    const result = Papa.parse<Record<string, string>>(csvText, {
      header: true,
      skipEmptyLines: true,
      transformHeader: (h) => h.trim().toLowerCase(),
    });

    const errors: ImportError[] = [];
    const trades: Trade[] = [];
    let total = 0;

    for (const [idx, row] of result.data.entries()) {
      const rowNum = idx + 1;
      total++;

      const parseResult = this.parseRow(row, rowNum);

      if (parseResult.success) {
        trades.push(parseResult.trade);
      } else {
        errors.push({ row: rowNum, reason: parseResult.reason });
      }
    }

    return {
      total,
      valid: trades.length,
      skipped: errors.length,
      errors,
      trades,
    };
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  private parseRow(
    row: Record<string, string>,
    rowNum: number
  ): { success: true; trade: Trade } | { success: false; reason: string } {
    const rawData: Record<string, unknown> = { ...row };

    // ── Guard: required fields must be non-empty ──────────────────────────
    for (const field of IBKRParser.REQUIRED_HEADERS) {
      if (!row[field]?.trim()) {
        return { success: false, reason: `Empty required field: "${field}"` };
      }
    }

    // ── symbol ─────────────────────────────────────────────────────────────
    // Normalize dot-separated FX pairs to slash notation
    const symbol = (row["symbol"] ?? "").trim().replace(/\./g, "/");
    if (!symbol) return { success: false, reason: "Missing symbol" };

    // ── side ───────────────────────────────────────────────────────────────
    const buySellRaw = (row["buysell"] ?? "").trim().toUpperCase();
    const side = this.mapSide(buySellRaw);
    if (!side) {
      return { success: false, reason: `Unknown buysell value: "${row["buysell"]}"` };
    }

    // ── quantity ───────────────────────────────────────────────────────────
    const quantity = Math.abs(Number(row["quantity"]));
    if (!Number.isFinite(quantity) || quantity === 0) {
      return { success: false, reason: `Zero or invalid quantity: "${row["quantity"]}"` };
    }

    // ── price ──────────────────────────────────────────────────────────────
    const price = Number(row["price"]);
    if (!Number.isFinite(price) || price <= 0) {
      return { success: false, reason: `Invalid or non-positive price: "${row["price"]}"` };
    }

    // ── datetime ───────────────────────────────────────────────────────────
    const datetimeRaw = (row["datetime"] ?? "").trim();
    const executedAt = this.parseDateTime(datetimeRaw);
    if (!executedAt) {
      return { success: false, reason: `Invalid datetime: "${datetimeRaw}"` };
    }

    // ── currency ───────────────────────────────────────────────────────────
    const currency = (row["currency"] ?? "").trim().toUpperCase();
    if (currency.length !== 3) {
      return { success: false, reason: `Invalid currency code: "${row["currency"]}"` };
    }

    // ── totalAmount ────────────────────────────────────────────────────────
    const totalAmount = side === "BUY" ? quantity * price : -(quantity * price);

    // ── Zod validation ─────────────────────────────────────────────────────
    const validated = TradeSchema.safeParse({
      symbol,
      side,
      quantity,
      price,
      totalAmount,
      currency,
      executedAt,
      broker: this.brokerName,
      rawData,
    });

    if (!validated.success) {
      const msg = validated.error.issues.map((i) => i.message).join("; ");
      return { success: false, reason: `Schema validation failed: ${msg}` };
    }

    return { success: true, trade: validated.data };
  }

  /**
   * Maps IBKR side codes to canonical BUY/SELL.
   * Also accepts plain BUY/SELL in case the CSV uses them directly.
   */
  private mapSide(raw: string): "BUY" | "SELL" | null {
    switch (raw) {
      case "BOT":
      case "BUY":
        return "BUY";
      case "SLD":
      case "SELL":
        return "SELL";
      default:
        return null;
    }
  }

  /**
   * Parses datetime strings into ISO 8601 UTC strings.
   *
   * Handles:
   *  - ISO 8601 variants: "2024-01-15T09:30:00", "2024-01-15 09:30:00"
   *  - Date-only ISO:      "2024-01-15"
   *  - MM/DD/YYYY:         "01/15/2024"
   *  - MM/DD/YYYY HH:MM:SS: "01/15/2024 09:30:00"
   */
  private parseDateTime(raw: string): string | null {
    if (!raw) return null;

    // ── MM/DD/YYYY (with optional time) ───────────────────────────────────
    const mdyMatch = /^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}:\d{2}:\d{2}))?$/.exec(raw);
    if (mdyMatch) {
      const [, mm, dd, yyyy, time] = mdyMatch as [string, string, string, string, string | undefined];
      const isoStr = time ? `${yyyy}-${mm}-${dd}T${time}.000Z` : `${yyyy}-${mm}-${dd}T00:00:00.000Z`;
      const d = new Date(isoStr);
      return Number.isNaN(d.getTime()) ? null : d.toISOString();
    }

    // ── ISO 8601 / space-separated variant ────────────────────────────────
    // Normalise space separator to "T" so Date can parse it
    const normalised = raw.replace(" ", "T");
    const d = new Date(normalised.includes("Z") ? normalised : `${normalised}Z`);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
}
