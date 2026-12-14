import { createHash } from "node:crypto";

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

function splitCsvLine(line: string): string[] {
  const fields: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "," && !inQuotes) {
      fields.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur.trim());
  return fields;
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
