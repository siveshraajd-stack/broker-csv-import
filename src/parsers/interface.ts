import type { ImportResult } from "../core/schema.js";

/**
 * Every broker parser must implement this contract.
 *
 * Design notes (Strategy Pattern):
 *  - `canParse` is used by the ParserRegistry to auto-detect which
 *    parser should handle a given CSV by inspecting its headers.
 *  - `parse` receives the raw CSV text and returns a fully validated
 *    ImportResult including valid trades, skip counts, and error detail.
 */
export interface BrokerParser {
  /** Human-readable broker name returned in each Trade record. */
  readonly brokerName: string;

  /**
   * Returns true when this parser recognises the CSV's column headers.
   * The registry calls this in registration order and uses the first match.
   *
   * @param headers - Lower-cased, trimmed column names from the first CSV row.
   */
  canParse(headers: string[]): boolean;

  /**
   * Parse the entire CSV text and return an ImportResult.
   *
   * @param csvText - Raw CSV file content as a UTF-8 string.
   */
  parse(csvText: string): ImportResult;
}
