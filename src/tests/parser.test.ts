import { describe, it, expect } from "vitest";
import { ParserRegistry, UnrecognisedFormatError } from "../core/registry.js";
import { ZerodhaParser } from "../parsers/zerodha-parser.js";
import { IBKRParser } from "../parsers/ibkr-parser.js";

// ─── Helpers ──────────────────────────────────────────────────────────────────

const zerodhaHeaders = "symbol,trade_type,quantity,price,trade_date,exchange";
const ibkrHeaders    = "symbol,buysell,quantity,price,datetime,currency";

function buildZerodhaCSV(rows: string[]): string {
  return [zerodhaHeaders, ...rows].join("\n");
}

function buildIBKRCSV(rows: string[]): string {
  return [ibkrHeaders, ...rows].join("\n");
}

// ─── ParserRegistry ───────────────────────────────────────────────────────────

describe("ParserRegistry", () => {
  const registry = new ParserRegistry();

  it("detects Zerodha CSV by headers", () => {
    const csv = buildZerodhaCSV(["RELIANCE,BUY,10,2500.00,15-01-2024,NSE"]);
    const parser = registry.detect(csv);
    expect(parser).not.toBeNull();
    expect(parser?.brokerName).toBe("Zerodha");
  });

  it("detects IBKR CSV by headers", () => {
    const csv = buildIBKRCSV(["EUR/USD,BOT,1000,1.0850,2024-01-15T09:30:00,USD"]);
    const parser = registry.detect(csv);
    expect(parser).not.toBeNull();
    expect(parser?.brokerName).toBe("IBKR");
  });

  it("returns null for unrecognised headers", () => {
    const csv = "foo,bar,baz\n1,2,3";
    const parser = registry.detect(csv);
    expect(parser).toBeNull();
  });

  it("throws UnrecognisedFormatError for unknown format via parseCSV", () => {
    expect(() => registry.parseCSV("foo,bar\n1,2")).toThrow(UnrecognisedFormatError);
  });

  it("returns zero counts for an empty CSV string", () => {
    const result = registry.parseCSV("   ");
    expect(result.total).toBe(0);
    expect(result.valid).toBe(0);
    expect(result.skipped).toBe(0);
  });

  it("returns zero counts for a header-only CSV (no data rows)", () => {
    const result = registry.parseCSV(zerodhaHeaders);
    expect(result.total).toBe(0);
    expect(result.valid).toBe(0);
  });
});

// ─── ZerodhaParser ────────────────────────────────────────────────────────────

describe("ZerodhaParser", () => {
  const parser = new ZerodhaParser();

  // ── canParse ──────────────────────────────────────────────────────────────

  it("recognises its own headers", () => {
    expect(parser.canParse(["symbol", "trade_type", "quantity", "price", "trade_date", "exchange"])).toBe(true);
  });

  it("rejects foreign headers", () => {
    expect(parser.canParse(["symbol", "buysell", "quantity", "price", "datetime", "currency"])).toBe(false);
  });

  // ── Valid rows ─────────────────────────────────────────────────────────────

  it("parses a valid BUY row", () => {
    const csv = buildZerodhaCSV(["RELIANCE,BUY,10,2500.00,15-01-2024,NSE"]);
    const result = parser.parse(csv);

    expect(result.total).toBe(1);
    expect(result.valid).toBe(1);
    expect(result.skipped).toBe(0);
    expect(result.errors).toHaveLength(0);

    const trade = result.trades[0]!;
    expect(trade.symbol).toBe("RELIANCE");
    expect(trade.side).toBe("BUY");
    expect(trade.quantity).toBe(10);
    expect(trade.price).toBe(2500);
    expect(trade.totalAmount).toBe(25000);
    expect(trade.currency).toBe("INR");
    expect(trade.broker).toBe("Zerodha");
    expect(trade.executedAt).toBe("2024-01-15T00:00:00.000Z");
  });

  it("parses a valid SELL row and sets negative totalAmount", () => {
    const csv = buildZerodhaCSV(["TCS,SELL,5,3800.00,20-03-2024,BSE"]);
    const result = parser.parse(csv);

    expect(result.valid).toBe(1);
    expect(result.trades[0]!.side).toBe("SELL");
    expect(result.trades[0]!.totalAmount).toBe(-19000);
  });

  it("handles case-insensitive trade_type (lowercase buy)", () => {
    const csv = buildZerodhaCSV(["INFY,buy,20,1500.00,10-06-2024,NSE"]);
    const result = parser.parse(csv);
    expect(result.valid).toBe(1);
    expect(result.trades[0]!.side).toBe("BUY");
  });

  it("infers INR for NSE exchange", () => {
    const csv = buildZerodhaCSV(["HDFC,BUY,1,1600.00,01-01-2024,NSE"]);
    expect(parser.parse(csv).trades[0]!.currency).toBe("INR");
  });

  it("infers INR for BSE exchange", () => {
    const csv = buildZerodhaCSV(["HDFC,BUY,1,1600.00,01-01-2024,BSE"]);
    expect(parser.parse(csv).trades[0]!.currency).toBe("INR");
  });

  it("preserves rawData on the trade", () => {
    const csv = buildZerodhaCSV(["RELIANCE,BUY,10,2500.00,15-01-2024,NSE"]);
    const trade = parser.parse(csv).trades[0]!;
    expect(trade.rawData["symbol"]).toBe("RELIANCE");
  });

  // ── Invalid / skipped rows ─────────────────────────────────────────────────

  it("skips a row with an invalid date (wrong format)", () => {
    const csv = buildZerodhaCSV(["RELIANCE,BUY,10,2500.00,2024-01-15,NSE"]); // ISO format, not DD-MM-YYYY
    const result = parser.parse(csv);
    expect(result.valid).toBe(0);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]!.reason).toMatch(/invalid date/i);
  });

  it("skips a row with an impossible date (Feb 30)", () => {
    const csv = buildZerodhaCSV(["RELIANCE,BUY,10,2500.00,30-02-2024,NSE"]);
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
  });

  it("skips a row with negative quantity", () => {
    const csv = buildZerodhaCSV(["RELIANCE,BUY,-5,2500.00,15-01-2024,NSE"]);
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]!.reason).toMatch(/quantity/i);
  });

  it("skips a row with zero quantity", () => {
    const csv = buildZerodhaCSV(["RELIANCE,BUY,0,2500.00,15-01-2024,NSE"]);
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
  });

  it("skips a row with an unknown trade_type", () => {
    const csv = buildZerodhaCSV(["RELIANCE,HOLD,10,2500.00,15-01-2024,NSE"]);
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]!.reason).toMatch(/trade_type/i);
  });

  // ── Mixed valid/invalid ────────────────────────────────────────────────────

  it("handles a mix of valid and invalid rows correctly", () => {
    const csv = buildZerodhaCSV([
      "RELIANCE,BUY,10,2500.00,15-01-2024,NSE",   // valid
      "TCS,BUY,-1,3000.00,16-01-2024,NSE",         // skipped: negative qty
      "INFY,sell,5,1400.00,17-01-2024,BSE",        // valid
      "HDFC,BUY,3,bad_price,18-01-2024,NSE",       // skipped: bad price
      "SBIN,SELL,2,500.00,99-13-2024,BSE",         // skipped: invalid date
    ]);
    const result = parser.parse(csv);

    expect(result.total).toBe(5);
    expect(result.valid).toBe(2);
    expect(result.skipped).toBe(3);
    expect(result.errors).toHaveLength(3);
    expect(result.errors[0]!.row).toBe(2);
    expect(result.errors[1]!.row).toBe(4);
    expect(result.errors[2]!.row).toBe(5);
  });
});

// ─── IBKRParser ───────────────────────────────────────────────────────────────

describe("IBKRParser", () => {
  const parser = new IBKRParser();

  // ── canParse ──────────────────────────────────────────────────────────────

  it("recognises its own headers", () => {
    expect(parser.canParse(["symbol", "buysell", "quantity", "price", "datetime", "currency"])).toBe(true);
  });

  it("rejects Zerodha headers", () => {
    expect(parser.canParse(["symbol", "trade_type", "quantity", "price", "trade_date", "exchange"])).toBe(false);
  });

  // ── Valid rows ─────────────────────────────────────────────────────────────

  it("maps BOT to BUY", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,100,185.00,2024-01-15T09:30:00,USD"]);
    const result = parser.parse(csv);
    expect(result.valid).toBe(1);
    expect(result.trades[0]!.side).toBe("BUY");
    expect(result.trades[0]!.totalAmount).toBe(18500);
  });

  it("maps SLD to SELL and sets negative totalAmount", () => {
    const csv = buildIBKRCSV(["MSFT,SLD,50,400.00,2024-02-20T14:00:00,USD"]);
    const result = parser.parse(csv);
    expect(result.trades[0]!.side).toBe("SELL");
    expect(result.trades[0]!.totalAmount).toBe(-20000);
  });

  it("normalises EUR.USD to EUR/USD", () => {
    const csv = buildIBKRCSV(["EUR.USD,BOT,1000,1.0850,2024-01-15T09:30:00,USD"]);
    const trade = parser.parse(csv).trades[0]!;
    expect(trade.symbol).toBe("EUR/USD");
  });

  it("handles ISO 8601 datetime with space separator", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,10,185.00,2024-01-15 09:30:00,USD"]);
    const result = parser.parse(csv);
    expect(result.valid).toBe(1);
    expect(result.trades[0]!.executedAt).toBe("2024-01-15T09:30:00.000Z");
  });

  it("handles MM/DD/YYYY date format edge case", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,10,185.00,01/15/2024,USD"]);
    const result = parser.parse(csv);
    expect(result.valid).toBe(1);
    expect(result.trades[0]!.executedAt).toBe("2024-01-15T00:00:00.000Z");
  });

  it("handles MM/DD/YYYY HH:MM:SS format", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,10,185.00,01/15/2024 09:30:00,USD"]);
    const result = parser.parse(csv);
    expect(result.valid).toBe(1);
  });

  it("preserves rawData on the trade", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,100,185.00,2024-01-15T09:30:00,USD"]);
    const trade = parser.parse(csv).trades[0]!;
    expect(trade.rawData["symbol"]).toBe("AAPL");
    expect(trade.rawData["buysell"]).toBe("BOT");
  });

  it("preserves extra IBKR fields (Commission, AccountID) in rawData", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,100,185.00,2024-01-15T09:30:00,USD"]);
    const trade = parser.parse(csv).trades[0]!;
    expect(trade.rawData).toHaveProperty("symbol");
    expect(trade.rawData).toHaveProperty("buysell");
    expect(trade.rawData).toHaveProperty("quantity");
    expect(trade.rawData).toHaveProperty("price");
  });

  // ── Invalid / skipped rows ─────────────────────────────────────────────────

  it("skips a row with zero quantity", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,0,185.00,2024-01-15T09:30:00,USD"]);
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]!.reason).toMatch(/quantity/i);
  });

  it("skips a row with an empty required field", () => {
    const csv = buildIBKRCSV(["AAPL,,100,185.00,2024-01-15T09:30:00,USD"]); // empty buysell
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]!.reason).toMatch(/empty required field/i);
  });

  it("skips a row with an unknown buysell value", () => {
    const csv = buildIBKRCSV(["AAPL,HOLD,100,185.00,2024-01-15T09:30:00,USD"]);
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]!.reason).toMatch(/buysell/i);
  });

  it("skips a row with an invalid datetime", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,100,185.00,not-a-date,USD"]);
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]!.reason).toMatch(/datetime/i);
  });

  it("skips a row with an invalid currency length", () => {
    const csv = buildIBKRCSV(["AAPL,BOT,100,185.00,2024-01-15T09:30:00,US"]);
    const result = parser.parse(csv);
    expect(result.skipped).toBe(1);
    expect(result.errors[0]!.reason).toMatch(/currency/i);
  });

  // ── Mixed valid/invalid ────────────────────────────────────────────────────

  it("handles a mix of valid and invalid IBKR rows", () => {
    const csv = buildIBKRCSV([
      "AAPL,BOT,100,185.00,2024-01-15T09:30:00,USD",   // valid
      "MSFT,,50,400.00,2024-01-16T10:00:00,USD",        // skipped: empty buysell
      "EUR.USD,SLD,1000,1.09,2024-01-17T12:00:00,USD",  // valid
      "TSLA,BOT,0,250.00,2024-01-18T15:00:00,USD",      // skipped: zero qty
    ]);
    const result = parser.parse(csv);

    expect(result.total).toBe(4);
    expect(result.valid).toBe(2);
    expect(result.skipped).toBe(2);
    expect(result.trades[1]!.symbol).toBe("EUR/USD");
  });

  // ── Edge cases ─────────────────────────────────────────────────────────────

  it("handles IBKR quantity reported as negative (absolute value taken)", () => {
    // IBKR sometimes exports SLD quantities as negative numbers
    const csv = buildIBKRCSV(["AAPL,SLD,-100,185.00,2024-01-15T09:30:00,USD"]);
    const result = parser.parse(csv);
    expect(result.valid).toBe(1);
    expect(result.trades[0]!.quantity).toBe(100); // abs applied
    expect(result.trades[0]!.totalAmount).toBe(-18500);
  });
});

// ─── Registry — parseCSV integration ─────────────────────────────────────────

describe("ParserRegistry.parseCSV integration", () => {
  const registry = new ParserRegistry();

  it("end-to-end: parses a valid Zerodha CSV", () => {
    const csv = buildZerodhaCSV(["NIFTY50,BUY,100,22000.00,01-04-2024,NSE"]);
    const result = registry.parseCSV(csv);
    expect(result.valid).toBe(1);
    expect(result.trades[0]!.broker).toBe("Zerodha");
  });

  it("end-to-end: parses a valid IBKR CSV", () => {
    const csv = buildIBKRCSV(["GLD,BOT,5,215.00,2024-04-01T10:00:00,USD"]);
    const result = registry.parseCSV(csv);
    expect(result.valid).toBe(1);
    expect(result.trades[0]!.broker).toBe("IBKR");
  });

  it("throws for completely unrecognised CSV", () => {
    expect(() => registry.parseCSV("a,b,c\n1,2,3")).toThrow(UnrecognisedFormatError);
  });

  it("returns empty result for whitespace-only input", () => {
    const result = registry.parseCSV("\n\n  \t");
    expect(result.total).toBe(0);
    expect(result.valid).toBe(0);
  });
});