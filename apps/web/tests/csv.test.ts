import assert from "node:assert/strict";
import test from "node:test";
import { buildSafeCsv, sanitizeCsvCell } from "../src/lib/csv.ts";

test("sanitizeCsvCell escapes formula-leading characters (=, +, -, @, tab, cr)", () => {
  assert.equal(sanitizeCsvCell("=SUM(A1:A2)"), "'=SUM(A1:A2)");
  assert.equal(sanitizeCsvCell("+1+1"), "'+1+1");
  assert.equal(sanitizeCsvCell("-cmd|'/C calc'!A0"), "'-cmd|'/C calc'!A0");
  assert.equal(sanitizeCsvCell("@HYPERLINK"), "'@HYPERLINK");
  assert.equal(sanitizeCsvCell("\t=1"), "'\t=1");
  assert.equal(sanitizeCsvCell("Rice, 1lb"), '"Rice, 1lb"');
  assert.equal(sanitizeCsvCell(null), "");
});

test("buildSafeCsv keeps incompatible units separate and rejects PII columns", () => {
  const csv = buildSafeCsv(
    ["canonical_unit", "dimension", "eligible_available_total"],
    [
      { canonical_unit: "can", dimension: "discrete", eligible_available_total: 10 },
      { canonical_unit: "gram", dimension: "weight", eligible_available_total: 5000 },
    ]
  );
  assert.match(csv, /can,discrete,10/);
  assert.match(csv, /gram,weight,5000/);

  assert.throws(
    () => buildSafeCsv(["recipient_name", "count"], []),
    /Forbidden PII column/
  );
});
