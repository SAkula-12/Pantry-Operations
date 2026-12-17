import { createHash } from "node:crypto";
import {
  analyzeMessyInventoryCsv,
  type ColumnMappingItem,
  type PantryOptField,
  type SmartCsvPreviewResult,
  type SmartImportAnswers,
  splitCsvLine,
} from "./csv-smart-mapper.ts";

export const MAX_CSV_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_CSV_ROWS = 10000;

const VALID_DATE_TYPES = new Set([
  "best_by",
  "sell_by",
  "use_by",
  "discard_by",
  "none",
  "unknown",
]);
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const INT_RE = /^[1-9]\d*$/;
const PII_HEADERS = new Set([
  "recipient_id",
  "recipient_name",
  "client_name",
  "client_address",
  "address",
  "phone",
  "ssn",
  "email",
]);

export interface InventoryCsvRowError {
  rowNumber: number;
  field: string;
  reason: string;
}

export interface InventoryCsvPreviewRow {
  rowNumber: number;
  external_id: string;
  product_code: string;
  category_code: string;
  quantity: number;
  unit: string;
  received_date: string;
  date_type: string;
  label_date: string | null;
  storage_class: string;
  lot_code: string;
}

export interface InventoryCsvPreviewResult {
  contentHash: string;
  totalRows: number;
  validRows: InventoryCsvPreviewRow[];
  errors: InventoryCsvRowError[];
}

export function previewInventoryCsv(rawCsv: string): InventoryCsvPreviewResult {
  const byteLen = Buffer.byteLength(rawCsv, "utf8");
  if (byteLen > MAX_CSV_BYTES) {
    throw new Error(`CSV exceeds 5 MB limit (${byteLen} bytes)`);
  }

  const contentHash = createHash("sha256").update(rawCsv, "utf8").digest("hex");
  const lines = rawCsv
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return {
      contentHash,
      totalRows: 0,
      validRows: [],
      errors: [{ rowNumber: 1, field: "file", reason: "CSV must include a header row and at least one data row" }],
    };
  }

  const headers = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  for (const h of headers) {
    if (PII_HEADERS.has(h)) {
      throw new Error(`Forbidden beneficiary PII column '${h}' detected in CSV`);
    }
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > MAX_CSV_ROWS) {
    throw new Error(`CSV exceeds ${MAX_CSV_ROWS} row P0 limit (${dataLines.length} rows)`);
  }

  const idx = (name: string) => headers.indexOf(name);
  const requiredCols = ["external_id", "product_name", "category", "quantity", "unit", "received_date", "date_type"];
  const missingCols = requiredCols.filter((c) => idx(c) === -1);
  if (missingCols.length > 0) {
    return {
      contentHash,
      totalRows: dataLines.length,
      validRows: [],
      errors: missingCols.map((c) => ({
        rowNumber: 1,
        field: c,
        reason: `Missing required header column '${c}'`,
      })),
    };
  }

  const validRows: InventoryCsvPreviewRow[] = [];
  const errors: InventoryCsvRowError[] = [];

  for (let i = 0; i < dataLines.length; i += 1) {
    const rowNum = i + 2;
    const cols = splitCsvLine(dataLines[i]);
    const get = (colName: string) => {
      const pos = idx(colName);
      return pos >= 0 && pos < cols.length ? cols[pos] : "";
    };

    const externalId = get("external_id");
    const productCode = get("product_name");
    const categoryCode = get("category");
    const qtyRaw = get("quantity");
    const unit = get("unit");
    const receivedDate = get("received_date");
    const dateType = get("date_type");
    const labelDate = get("label_date") || null;
    const storageClass = get("storage_class") || "ambient";
    const lotCode = get("lot_code") || externalId;

    let rowValid = true;
    if (!externalId) {
      errors.push({ rowNumber: rowNum, field: "external_id", reason: "external_id is required" });
      rowValid = false;
    }
    if (!productCode) {
      errors.push({ rowNumber: rowNum, field: "product_name", reason: "product_name is required" });
      rowValid = false;
    }
    if (!categoryCode) {
      errors.push({ rowNumber: rowNum, field: "category", reason: "category is required" });
      rowValid = false;
    }
    if (!INT_RE.test(qtyRaw)) {
      errors.push({ rowNumber: rowNum, field: "quantity", reason: "quantity must be a positive integer" });
      rowValid = false;
    }
    if (!unit) {
      errors.push({ rowNumber: rowNum, field: "unit", reason: "unit is required" });
      rowValid = false;
    }
    if (!ISO_DATE_RE.test(receivedDate)) {
      errors.push({ rowNumber: rowNum, field: "received_date", reason: "received_date must be YYYY-MM-DD" });
      rowValid = false;
    }
    if (!VALID_DATE_TYPES.has(dateType)) {
      errors.push({ rowNumber: rowNum, field: "date_type", reason: `Invalid date_type '${dateType}'` });
      rowValid = false;
    }
    if (labelDate !== null && !ISO_DATE_RE.test(labelDate)) {
      errors.push({ rowNumber: rowNum, field: "label_date", reason: "label_date must be YYYY-MM-DD when provided" });
      rowValid = false;
    }

    if (rowValid) {
      validRows.push({
        rowNumber: rowNum,
        external_id: externalId,
        product_code: productCode,
        category_code: categoryCode,
        quantity: Number(qtyRaw),
        unit,
        received_date: receivedDate,
        date_type: dateType,
        label_date: labelDate,
        storage_class: storageClass,
        lot_code: lotCode,
      });
    }
  }

  return { contentHash, totalRows: dataLines.length, validRows, errors };
}

interface LlmSchemaResponse {
  mappings?: Array<{ csvHeader: string; targetField: PantryOptField | null; confidence: number; reason: string }>;
  warnings?: string[];
}

async function tryLlmHeaderMapping(
  headers: string[],
  sampleRows: string[][]
): Promise<LlmSchemaResponse | null> {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return null;

  const promptPayload = {
    headers,
    sampleRows: sampleRows.slice(0, 5),
    allowedTargetFields: [
      "external_id",
      "product_name",
      "category",
      "quantity",
      "unit",
      "label_date",
      "date_type",
      "received_date",
      "storage_class",
      "notes",
    ],
  };

  try {
    const resp = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "gpt-4o-mini",
        response_format: { type: "json_object" },
        messages: [
          {
            role: "system",
            content:
              "Map pantry inventory CSV headers to allowedTargetFields. Return strict JSON: { mappings: [{ csvHeader, targetField, confidence, reason }], clarifyingQuestions: [], warnings: [] }. Never invent data.",
          },
          { role: "user", content: JSON.stringify(promptPayload) },
        ],
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const text = data.choices?.[0]?.message?.content;
    if (!text) return null;
    return JSON.parse(text) as LlmSchemaResponse;
  } catch {
    return null;
  }
}

export async function smartPreviewInventoryCsv(
  rawCsv: string,
  answers: SmartImportAnswers = {},
  useAi = false
): Promise<SmartCsvPreviewResult & { contentHash: string; aiUsed: boolean }> {
  const byteLen = Buffer.byteLength(rawCsv, "utf8");
  if (byteLen > MAX_CSV_BYTES) {
    throw new Error(`CSV exceeds 5 MB limit (${byteLen} bytes)`);
  }
  const contentHash = createHash("sha256").update(rawCsv, "utf8").digest("hex");

  // Run deterministic heuristic & PII guard first
  const base = analyzeMessyInventoryCsv(rawCsv, answers);
  let llmMappings: ColumnMappingItem[] | undefined;
  let aiUsed = false;

  if (useAi && process.env.OPENAI_API_KEY && base.headers.length > 0) {
    const llmRes = await tryLlmHeaderMapping(base.headers, base.sampleRows);
    if (llmRes?.mappings) {
      llmMappings = llmRes.mappings;
      aiUsed = true;
    }
  }

  const finalResult = llmMappings
    ? analyzeMessyInventoryCsv(rawCsv, answers, llmMappings)
    : base;

  return {
    ...finalResult,
    contentHash,
    aiUsed,
  };
}
