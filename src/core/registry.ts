import Papa from "papaparse";
import type { BrokerParser } from "../parsers/interface.js";
import { ZerodhaParser } from "../parsers/zerodha-parser.js";
import { IBKRParser } from "../parsers/ibkr-parser.js";
import type { ImportResult } from "./schema.js";

/**
 * ParserRegistry — auto-detects the broker format from CSV headers
 * and delegates parsing to the correct BrokerParser implementation.
 *
 * Parsers are tried in registration order; the first one whose
 * `canParse()` returns true wins.  New parsers can be added via
 * `register()` without touching existing code (Open/Closed Principle).
 */
export class ParserRegistry {
  private readonly parsers: BrokerParser[] = [];

  constructor() {
    // Built-in parsers registered in priority order
    this.register(new ZerodhaParser());
    this.register(new IBKRParser());
  }

  /**
   * Register an additional parser.  Later registrations have lower priority
   * than earlier ones — insert before calling `detect()` if you need
   * a custom parser to take precedence over the built-ins.
   */
  register(parser: BrokerParser): this {
    this.parsers.push(parser);
    return this;
  }

  /**
   * Detect which parser handles the given CSV and return it.
   * Returns null when no registered parser recognises the headers.
   */
  detect(csvText: string): BrokerParser | null {
    const headers = this.extractHeaders(csvText);
    for (const parser of this.parsers) {
      if (parser.canParse(headers)) return parser;
    }
    return null;
  }

  /**
   * Convenience method: detect + parse in one call.
   * Throws when the CSV format is unrecognised.
   */
  parseCSV(csvText: string): ImportResult {
    if (!csvText.trim()) {
      // Empty file — return a zero-count result rather than throwing
      return { total: 0, valid: 0, skipped: 0, errors: [], trades: [] };
    }

    const parser = this.detect(csvText);

    if (!parser) {
      throw new UnrecognisedFormatError(
        "CSV format not recognised. Ensure the file is from a supported broker (Zerodha, IBKR)."
      );
    }

    return parser.parse(csvText);
  }

  // ── Private helpers ────────────────────────────────────────────────────────

  /**
   * Extracts the header row from a CSV and returns an array of
   * lower-cased, trimmed column names.
   */
  private extractHeaders(csvText: string): string[] {
    // Parse only the first row to keep this cheap
    const result = Papa.parse<string[]>(csvText, {
      header: false,
      preview: 1,
    });

    const firstRow = result.data[0];
    if (!Array.isArray(firstRow)) return [];

    return firstRow.map((h) => (typeof h === "string" ? h.trim().toLowerCase() : ""));
  }
}

// ── Custom error ───────────────────────────────────────────────────────────────

export class UnrecognisedFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnrecognisedFormatError";
  }
}
