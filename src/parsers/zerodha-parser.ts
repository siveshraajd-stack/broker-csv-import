import Papa from "papaparse";
import { TradeSchema, type ImportResult, type ImportError, type Trade } from "../core/schema.js";
import type { BrokerParser } from "./interface.js";

/**
 * Broker A — Zerodha-style CSV parser.
 *
 * Expected columns (case-insensitive):
 *   symbol, trade_type, quantity, price, trade_date, exchange
 *
 * Rules applied:
 *  - Date format: DD-MM-YYYY  → converted to ISO 8601 (midnight UTC)
 *  - trade_type is case-insensitive ("buy" | "SELL" | …)
 *  - Currency inferred from exchange: NSE or BSE → "INR"
 *  - Rows with invalid/unparseable dates are skipped
 *  - Rows with non-positive (zero or negative) quantities are skipped
 */
export class ZerodhaParser implements BrokerParser {
  readonly brokerName = "Zerodha";

  // Signature headers that identify a Zerodha CSV
  private static readonly REQUIRED_HEADERS = ["symbol", "trade_type", "quantity", "price", "trade_date", "exchange"];

  canParse(headers: string[]): boolean {
    return ZerodhaParser.REQUIRED_HEADERS.every((h) => headers.includes(h));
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
      // Row index is 1-based (row 0 is the header)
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

    // ── symbol ──────────────────────────────────────────────────────────────
    const symbol = row["symbol"]?.trim();
    if (!symbol) return { success: false, reason: "Missing symbol" };

    // ── side ────────────────────────────────────────────────────────────────
    const tradeTypeRaw = row["trade_type"]?.trim().toUpperCase();
    if (tradeTypeRaw !== "BUY" && tradeTypeRaw !== "SELL") {
      return { success: false, reason: `Unknown trade_type: "${row["trade_type"]}"` };
    }
    const side = tradeTypeRaw;

    // ── quantity ─────────────────────────────────────────────────────────────
    const quantity = Number(row["quantity"]);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      return { success: false, reason: `Invalid or non-positive quantity: "${row["quantity"]}"` };
    }

    // ── price ────────────────────────────────────────────────────────────────
    const price = Number(row["price"]);
    if (!Number.isFinite(price) || price <= 0) {
      return { success: false, reason: `Invalid or non-positive price: "${row["price"]}"` };
    }

    // ── date (DD-MM-YYYY) ────────────────────────────────────────────────────
    const dateRaw = row["trade_date"]?.trim() ?? "";
    const executedAt = this.parseDDMMYYYY(dateRaw);
    if (!executedAt) {
      return { success: false, reason: `Invalid date format (expected DD-MM-YYYY): "${dateRaw}"` };
    }

    // ── currency (inferred from exchange) ───────────────────────────────────
    const exchange = row["exchange"]?.trim().toUpperCase() ?? "";
    const currency = this.inferCurrency(exchange);

    // ── totalAmount ──────────────────────────────────────────────────────────
    const totalAmount = side === "BUY" ? quantity * price : -(quantity * price);

    // ── Zod validation (final safety net) ───────────────────────────────────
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
   * Parses a DD-MM-YYYY string into an ISO 8601 UTC datetime string.
   * Returns null for any format that doesn't match.
   */
  private parseDDMMYYYY(dateStr: string): string | null {
    const match = /^(\d{2})-(\d{2})-(\d{4})$/.exec(dateStr);
    if (!match) return null;

    const [, dd, mm, yyyy] = match as [string, string, string, string];
    const day = parseInt(dd, 10);
    const month = parseInt(mm, 10);
    const year = parseInt(yyyy, 10);

    // Basic sanity checks before constructing Date
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;

    // Month is 0-indexed in JS Date
    const date = new Date(Date.UTC(year, month - 1, day));

    // Validate by round-tripping (catches e.g. Feb 30)
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() + 1 !== month ||
      date.getUTCDate() !== day
    ) {
      return null;
    }

    return date.toISOString();
  }

  private inferCurrency(exchange: string): string {
    if (exchange === "NSE" || exchange === "BSE") return "INR";
    // Default fallback — schema requires length(3) so we keep it valid
    return "INR";
  }
}
