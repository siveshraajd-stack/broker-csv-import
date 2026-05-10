To add **Broker C**: create one new file, call `registry.register(new BrokerCParser())`. No existing files change — Open/Closed Principle in practice.

### Header-Driven Auto-Detection
The `ParserRegistry` reads only the first CSV row, lowercases it, and tests each registered parser's required column set. The first match wins. No filename conventions or user-supplied broker hints are needed.

### Zod as a Final Safety Net
Parsers first normalise raw strings into typed values (dates → ISO strings, strings → numbers, side codes → BUY/SELL). Then `TradeSchema.safeParse()` runs as a final gate. Anything that slips through is caught here and reported as a skipped row — never a server crash.

### Error Handling Philosophy
- **Row-level errors** are non-fatal — collected as `{ row, reason }` entries, processing always continues
- **File-level errors** (empty file, unrecognised format) → `422` HTTP response
- **Unexpected errors** → `500` HTTP response with message

### `totalAmount` Sign Convention
- BUY: `totalAmount = quantity × price` (positive)
- SELL: `totalAmount = -(quantity × price)` (negative)

Follows standard double-entry bookkeeping used by most portfolio systems.

---

## Running Tests

```bash
npm test                  # run all 41 tests once
npm run test:watch        # watch mode
npm run test:coverage     # generate coverage report
```

**Test coverage includes:**
- Header-based broker auto-detection
- Empty files and header-only CSVs
- Unrecognised CSV formats (graceful error)
- Valid BUY and SELL rows for both brokers
- All edge cases: negative qty, zero qty, invalid dates, empty fields, unknown side codes
- Mixed valid/invalid files — correct counts and row numbers in errors
- IBKR: BOT→BUY, SLD→SELL, EUR.USD→EUR/USD, MM/DD/YYYY date edge case
- Zerodha: case-insensitive trade_type, INR inference for NSE/BSE
- IBKR negative quantity (absolute value applied automatically)