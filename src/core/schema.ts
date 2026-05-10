import { z } from "zod";

/**
 * Canonical trade schema. Every broker parser must produce records
 * that satisfy this shape — Zod validates at parse time.
 */
export const TradeSchema = z.object({
  /** Ticker / instrument symbol (e.g. "RELIANCE", "EUR/USD") */
  symbol: z.string().min(1),

  /** Direction of the trade */
  side: z.enum(["BUY", "SELL"]),

  /** Number of units traded — must be strictly positive */
  quantity: z.number().positive(),

  /** Per-unit execution price — must be strictly positive */
  price: z.number().positive(),

  /**
   * Gross notional value.
   * Convention: positive for buys, negative for sells.
   * Expected to equal quantity * price (sign applied by broker parser).
   */
  totalAmount: z.number(),

  /** ISO 4217 three-letter currency code, e.g. "INR", "USD" */
  currency: z.string().length(3),

  /** ISO 8601 datetime string, e.g. "2024-01-15T09:30:00.000Z" */
  executedAt: z.string().datetime(),

  /** Broker identifier string, e.g. "Zerodha", "IBKR" */
  broker: z.string().min(1),

  /** The raw CSV row as parsed — preserved for audit / debugging */
  rawData: z.record(z.string(), z.unknown()),
});

export type Trade = z.infer<typeof TradeSchema>;

// ── Import result ──────────────────────────────────────────────────────────────

export const ImportErrorSchema = z.object({
  row: z.number().int().nonnegative(),
  reason: z.string(),
});

export type ImportError = z.infer<typeof ImportErrorSchema>;

export const ImportResultSchema = z.object({
  total: z.number().int().nonnegative(),
  valid: z.number().int().nonnegative(),
  skipped: z.number().int().nonnegative(),
  errors: z.array(ImportErrorSchema),
  trades: z.array(TradeSchema),
});

export type ImportResult = z.infer<typeof ImportResultSchema>;
