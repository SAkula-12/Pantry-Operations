import assert from "node:assert/strict";
import test from "node:test";
import { previewInventoryCsv } from "../src/lib/imports.ts";

test("previewInventoryCsv parses valid rows and computes deterministic hash", () => {
  const csv = [
    "external_id,product_name,category,quantity,unit,received_date,date_type,label_date",
    "EXT-1,rice_pack,rice,10,pack,2026-12-14,best_by,2027-02-01",
    "EXT-2,protein_pack,protein,5,pack,2026-12-14,unknown,",
  ].join("\n");

  const res = previewInventoryCsv(csv);
  assert.equal(res.totalRows, 2);
  assert.equal(res.errors.length, 0);
  assert.equal(res.validRows.length, 2);
  assert.equal(res.validRows[0].quantity, 10);
  assert.equal(res.validRows[1].label_date, null);
  assert.equal(res.contentHash.length, 64);
});

test("previewInventoryCsv blocks invalid quantity/date and rejects PII headers", () => {
  const badCsv = [
    "external_id,product_name,category,quantity,unit,received_date,date_type,label_date",
    "EXT-1,rice_pack,rice,0,pack,12/14/2026,best_by,2027-02-01",
  ].join("\n");
  const res = previewInventoryCsv(badCsv);
  assert.equal(res.validRows.length, 0);
  assert.ok(res.errors.some((e) => e.field === "quantity"));
  assert.ok(res.errors.some((e) => e.field === "received_date"));

  const piiCsv = "external_id,recipient_name,quantity\nEXT-1,Jane Doe,5";
  assert.throws(() => previewInventoryCsv(piiCsv), /Forbidden beneficiary PII column/);
});
