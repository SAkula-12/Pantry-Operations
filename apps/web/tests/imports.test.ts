import assert from "node:assert/strict";
import test from "node:test";
import { analyzeMessyInventoryCsv } from "../src/lib/csv-smart-mapper.ts";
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

test("analyzeMessyInventoryCsv auto-maps messy headers and triggers clarifying questions for missing units/dates", () => {
  const messyCsv = [
    "SKU,Item,Cat,Qty,UOM,Best By,Storage",
    "SKU-101,Canned Beans,protein,24,cans,2027-03-15,ambient",
    "SKU-102,Brown Rice,grains,12,,01/30/2027,ambient",
    "SKU-103,Mixed Soup,canned_goods,8,cans,,ambient",
  ].join("\n");

  const firstPass = analyzeMessyInventoryCsv(messyCsv);
  assert.equal(firstPass.canCommit, false);
  assert.equal(firstPass.mappings.find((m) => m.csvHeader === "SKU")?.targetField, "external_id");
  assert.equal(firstPass.mappings.find((m) => m.csvHeader === "Item")?.targetField, "product_name");
  assert.equal(firstPass.mappings.find((m) => m.csvHeader === "Qty")?.targetField, "quantity");
  assert.equal(firstPass.mappings.find((m) => m.csvHeader === "UOM")?.targetField, "unit");
  assert.equal(firstPass.mappings.find((m) => m.csvHeader === "Best By")?.targetField, "label_date");

  assert.ok(firstPass.clarifyingQuestions.some((q) => q.kind === "unit_default"));
  assert.ok(firstPass.clarifyingQuestions.some((q) => q.kind === "missing_date_hold"));

  // Answering only defaultUnit leaves missing_date_hold unanswered and canCommit false
  const unitOnly = analyzeMessyInventoryCsv(messyCsv, { defaultUnit: "pack" });
  assert.equal(unitOnly.canCommit, false);
  const unitQ = unitOnly.clarifyingQuestions.find((q) => q.kind === "unit_default");
  const holdQ = unitOnly.clarifyingQuestions.find((q) => q.kind === "missing_date_hold");
  assert.equal(unitQ?.answered, true);
  assert.equal(holdQ?.answered, false);

  // Once user answers missing unit & confirms HOLD for missing date, batch becomes committable
  const resolved = analyzeMessyInventoryCsv(messyCsv, {
    defaultUnit: "pack",
    confirmMissingDatesOnHold: true,
  });
  assert.equal(resolved.canCommit, true);
  assert.ok(resolved.clarifyingQuestions.every((q) => q.answered));
  assert.equal(resolved.holdCount, 1);
  assert.equal(resolved.parsedRows[1].unit, "pack");
  assert.equal(resolved.parsedRows[1].label_date, "2027-01-30");
  assert.equal(resolved.parsedRows[2].label_date, null);
  assert.equal(resolved.parsedRows[2].eligibility_status, "hold");
});

test("analyzeMessyInventoryCsv detects ambiguous duplicate columns and rejects PII", () => {
  const ambiguousCsv = [
    "Item,Desc,Count,Best By",
    "Beans,Black Beans 15oz,10,2027-05-01",
  ].join("\n");

  const res = analyzeMessyInventoryCsv(ambiguousCsv);
  assert.equal(res.canCommit, false);
  assert.ok(res.clarifyingQuestions.some((q) => q.kind === "column_select" && q.targetField === "product_name"));

  assert.throws(
    () => analyzeMessyInventoryCsv("Item,Client Address,Qty\nBeans,123 Main St,5"),
    /Forbidden beneficiary PII column/
  );
});

test("analyzeMessyInventoryCsv rejects invalid calendar dates and accepts bottle/carton/Exp", () => {
  const csv = [
    "SKU,Item,Cat,Qty,UOM,Exp",
    "SKU-201,Whole Milk,dairy,6,cartons,2027-02-28",
    "SKU-202,Bad Date,dairy,4,bottles,2027-02-31",
  ].join("\n");

  const res = analyzeMessyInventoryCsv(csv);
  assert.equal(res.parsedRows[0].unit, "carton");
  assert.equal(res.parsedRows[0].date_type, "use_by");
  assert.equal(res.parsedRows[0].eligibility_status, "pending_review");
  assert.equal(res.parsedRows[1].unit, "bottle");
  assert.equal(res.parsedRows[1].label_date, null);
  assert.equal(res.parsedRows[1].eligibility_status, "hold");
});
