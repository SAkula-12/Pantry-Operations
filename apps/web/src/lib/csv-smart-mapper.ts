/**
 * Pure TypeScript deterministic smart CSV mapper & clarifying-question engine.
 * Safe for both Node.js BFF routes and browser (?demo=1) without node:* imports.
 */

export type PantryOptField =
  | "external_id"
  | "product_name"
  | "category"
  | "quantity"
  | "unit"
  | "label_date"
  | "date_type"
  | "received_date"
  | "storage_class"
  | "notes";

export interface ColumnMappingItem {
  csvHeader: string;
  targetField: PantryOptField | null;
  confidence: number; // 0.0 to 1.0
  reason: string;
}

export interface ClarifyingQuestion {
  id: string;
  kind: "column_select" | "unit_default" | "category_default" | "missing_date_hold";
  prompt: string;
  targetField?: PantryOptField;
  affectedRows: number[];
  options: string[];
  required: boolean;
  answered?: boolean;
}

export interface SmartImportAnswers {
  columnOverrides?: Record<string, PantryOptField | "">;
  defaultUnit?: string;
  defaultCategory?: string;
  confirmMissingDatesOnHold?: boolean;
  defaultReceivedDate?: string;
}

export interface SmartParsedLotRow {
  rowNumber: number;
  external_id: string;
  product_name: string;
  category: string;
  quantity: number;
  unit: string;
  received_date: string;
  date_type: string;
  label_date: string | null;
  storage_class: string;
  notes: string | null;
  eligibility_status: "pending_review" | "hold";
  hold_reason: string | null;
}

export interface SmartCsvPreviewResult {
  totalRows: number;
  headers: string[];
  sampleRows: string[][];
  mappings: ColumnMappingItem[];
  clarifyingQuestions: ClarifyingQuestion[];
  warnings: string[];
  parsedRows: SmartParsedLotRow[];
  errors: Array<{ rowNumber: number; field: string; reason: string }>;
  holdCount: number;
  canCommit: boolean;
}

const PII_HEADERS = new Set([
  "recipient_id",
  "recipient_name",
  "client_id",
  "client_name",
  "client_address",
  "beneficiary",
  "beneficiary_name",
  "address",
  "street_address",
  "phone",
  "phone_number",
  "ssn",
  "email",
  "dob",
  "date_of_birth",
  "household_name",
]);

const HEADER_SYNONYMS: Record<PantryOptField, Array<{ pattern: RegExp; confidence: number; reason: string }>> = {
  external_id: [
    { pattern: /^external_?id$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(sku|lot_?code|lot_?id|item_?id|barcode|id)$/, confidence: 0.9, reason: "Common lot/SKU identifier header" },
  ],
  product_name: [
    { pattern: /^product_?name$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(item|item_?name|product|desc|description|food_?item|name)$/, confidence: 0.9, reason: "Common product/description header" },
  ],
  category: [
    { pattern: /^category$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(cat|food_?category|group|dept|department|type)$/, confidence: 0.8, reason: "Common category header" },
  ],
  quantity: [
    { pattern: /^quantity$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(qty|count|amount|on_?hand|units_?count|num)$/, confidence: 0.9, reason: "Common quantity/count header" },
  ],
  unit: [
    { pattern: /^unit$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(uom|units|measure|pack_?unit|pkg|unit_?type)$/, confidence: 0.9, reason: "Common unit-of-measure header" },
  ],
  label_date: [
    { pattern: /^label_?date$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(exp|exp_?date|expiration|expiration_?date|best_?by|bb_?date|use_?by|sell_?by|discard_?by)$/, confidence: 0.92, reason: "Printed/expiration date header" },
    { pattern: /^date$/, confidence: 0.6, reason: "Ambiguous 'date' header (assumed printed/expiration date)" },
  ],
  date_type: [
    { pattern: /^date_?type$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(label_?type)$/, confidence: 0.85, reason: "Date label type header" },
  ],
  received_date: [
    { pattern: /^received_?date$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(rec_?date|date_?received|intake_?date|received_?at)$/, confidence: 0.9, reason: "Common intake/received date header" },
  ],
  storage_class: [
    { pattern: /^storage_?class$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(storage|storage_?type|temp|temperature)$/, confidence: 0.88, reason: "Common storage condition header" },
  ],
  notes: [
    { pattern: /^notes?$/, confidence: 1.0, reason: "Exact canonical match" },
    { pattern: /^(comments?|memo|remarks?)$/, confidence: 0.88, reason: "Common notes header" },
  ],
};

const KNOWN_UNITS = new Set([
  "can", "cans", "pack", "packs", "box", "boxes", "piece", "pieces",
  "case", "cases", "bag", "bags", "bottle", "bottles", "carton", "cartons",
  "lb", "lbs", "oz", "kg", "g", "gram", "grams",
]);

export function splitCsvLine(line: string): string[] {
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

export function normalizeDateValue(raw: string): string | null {
  const s = raw.trim();
  if (!s) return null;
  let y = 0;
  let m = 0;
  let d = 0;
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (iso) {
    y = Number(iso[1]);
    m = Number(iso[2]);
    d = Number(iso[3]);
  } else {
    const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
    if (!slash) return null;
    m = Number(slash[1]);
    d = Number(slash[2]);
    y = Number(slash[3]);
  }
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    return null;
  }
  return `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

function inferDateTypeFromHeader(header: string): string {
  const h = header.toLowerCase().replace(/\s+/g, "_");
  if (h.includes("best") || h.includes("bb")) return "best_by";
  if (h.includes("use") || h.includes("exp")) return "use_by";
  if (h.includes("sell")) return "sell_by";
  if (h.includes("discard")) return "discard_by";
  return "unknown";
}

function normalizeUnitToken(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned || !KNOWN_UNITS.has(cleaned)) return null;
  if (cleaned === "cans") return "can";
  if (cleaned === "packs") return "pack";
  if (cleaned === "boxes") return "box";
  if (cleaned === "pieces") return "piece";
  if (cleaned === "cases") return "case";
  if (cleaned === "bags") return "bag";
  if (cleaned === "bottles") return "bottle";
  if (cleaned === "cartons") return "carton";
  if (cleaned === "lbs") return "lb";
  if (cleaned === "grams" || cleaned === "g") return "gram";
  return cleaned;
}

export function analyzeMessyInventoryCsv(
  rawCsv: string,
  answers: SmartImportAnswers = {},
  llmMappings?: ColumnMappingItem[]
): SmartCsvPreviewResult {
  const lines = rawCsv
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);

  if (lines.length < 2) {
    return {
      totalRows: 0,
      headers: [],
      sampleRows: [],
      mappings: [],
      clarifyingQuestions: [],
      warnings: [],
      parsedRows: [],
      errors: [{ rowNumber: 1, field: "file", reason: "CSV must include a header row and at least one data row" }],
      holdCount: 0,
      canCommit: false,
    };
  }

  const headers = splitCsvLine(lines[0]);
  for (const h of headers) {
    const norm = h.toLowerCase().replace(/[\s-]+/g, "_");
    if (PII_HEADERS.has(norm)) {
      throw new Error(`Forbidden beneficiary PII column '${h}' detected in CSV`);
    }
  }

  const dataLines = lines.slice(1);
  if (dataLines.length > 10000) {
    throw new Error(`CSV exceeds 10000 row P0 limit (${dataLines.length} rows)`);
  }

  const rowsMatrix = dataLines.map((l) => splitCsvLine(l));
  const sampleRows = rowsMatrix.slice(0, 5);

  // 1. Auto-map headers deterministically (or merge LLM suggestions where heuristic is null)
  const mappings: ColumnMappingItem[] = headers.map((h) => {
    const override = answers.columnOverrides?.[h];
    if (override !== undefined) {
      return {
        csvHeader: h,
        targetField: override === "" ? null : override,
        confidence: 1.0,
        reason: "Confirmed by staff",
      };
    }

    const norm = h.toLowerCase().replace(/[\s-]+/g, "_");
    let bestField: PantryOptField | null = null;
    let bestConf = 0;
    let bestReason = "Unrecognized header";

    for (const [field, rules] of Object.entries(HEADER_SYNONYMS) as Array<
      [PantryOptField, Array<{ pattern: RegExp; confidence: number; reason: string }>]
    >) {
      for (const rule of rules) {
        if (rule.pattern.test(norm) && rule.confidence > bestConf) {
          bestField = field;
          bestConf = rule.confidence;
          bestReason = rule.reason;
        }
      }
    }

    if (bestField === null && llmMappings) {
      const llm = llmMappings.find((m) => m.csvHeader === h);
      if (llm && llm.targetField) {
        return llm;
      }
    }

    return {
      csvHeader: h,
      targetField: bestField,
      confidence: bestConf,
      reason: bestReason,
    };
  });

  const warnings: string[] = [];
  const clarifyingQuestions: ClarifyingQuestion[] = [];

  // Check duplicate target mappings
  const fieldToHeaders = new Map<PantryOptField, string[]>();
  for (const m of mappings) {
    if (m.targetField) {
      const list = fieldToHeaders.get(m.targetField) ?? [];
      list.push(m.csvHeader);
      fieldToHeaders.set(m.targetField, list);
    }
  }

  for (const [field, matchedHeaders] of fieldToHeaders.entries()) {
    if (matchedHeaders.length > 1) {
      warnings.push(`Multiple columns (${matchedHeaders.join(", ")}) mapped to '${field}'.`);
      clarifyingQuestions.push({
        id: `col_${field}`,
        kind: "column_select",
        targetField: field,
        prompt: `Multiple columns look like '${field}' (${matchedHeaders.join(", ")}). Which column should be used?`,
        affectedRows: [],
        options: matchedHeaders,
        required: true,
      });
    }
  }

  // Required column questions
  const requiredFields: Array<{ field: PantryOptField; prompt: string }> = [
    { field: "product_name", prompt: "Which column represents the product name?" },
    { field: "quantity", prompt: "Which column represents the item quantity?" },
  ];
  for (const req of requiredFields) {
    if (!fieldToHeaders.has(req.field)) {
      clarifyingQuestions.push({
        id: `col_${req.field}`,
        kind: "column_select",
        targetField: req.field,
        prompt: req.prompt,
        affectedRows: [],
        options: headers,
        required: true,
      });
    }
  }

  if (!fieldToHeaders.has("unit")) {
    clarifyingQuestions.push({
      id: "unit_default",
      kind: "unit_default",
      targetField: "unit",
      prompt: "No unit column was detected—what unit are these quantities measured in?",
      affectedRows: rowsMatrix.map((_, idx) => idx + 2),
      options: ["can", "pack", "box", "bag", "bottle", "carton", "piece", "lb", "kg", "gram"],
      required: true,
      answered: Boolean(answers.defaultUnit),
    });
  }

  if (!fieldToHeaders.has("category")) {
    clarifyingQuestions.push({
      id: "category_default",
      kind: "category_default",
      targetField: "category",
      prompt: "No category column was detected—select a default category for this batch:",
      affectedRows: rowsMatrix.map((_, idx) => idx + 2),
      options: ["canned_goods", "grains", "protein", "produce", "dairy", "mixed"],
      required: true,
      answered: Boolean(answers.defaultCategory),
    });
  }

  // 2. Parse rows using active mappings
  const colIndex = (field: PantryOptField): number => {
    const matched = fieldToHeaders.get(field);
    if (!matched || matched.length === 0) return -1;
    return headers.indexOf(matched[0]);
  };

  const idxExt = colIndex("external_id");
  const idxProd = colIndex("product_name");
  const idxCat = colIndex("category");
  const idxQty = colIndex("quantity");
  const idxUnit = colIndex("unit");
  const idxDate = colIndex("label_date");
  const idxDateType = colIndex("date_type");
  const idxRecDate = colIndex("received_date");
  const idxStorage = colIndex("storage_class");
  const idxNotes = colIndex("notes");

  const missingUnitRows: number[] = [];
  const missingDateRows: number[] = [];
  const parsedRows: SmartParsedLotRow[] = [];
  const errors: Array<{ rowNumber: number; field: string; reason: string }> = [];
  const todayIso = answers.defaultReceivedDate ?? new Date().toISOString().slice(0, 10);

  for (let i = 0; i < rowsMatrix.length; i += 1) {
    const rowNum = i + 2;
    const cols = rowsMatrix[i];
    const get = (pos: number) => (pos >= 0 && pos < cols.length ? cols[pos].trim() : "");

    const prodName = get(idxProd);
    const qtyRaw = get(idxQty);
    const extId = get(idxExt) || `IMPORT-ROW-${rowNum}`;
    const cat = get(idxCat) || answers.defaultCategory || "";
    const unitRaw = get(idxUnit);
    const rawNormalizedUnit = normalizeUnitToken(unitRaw);
    const normalizedUnit =
      rawNormalizedUnit ?? (answers.defaultUnit ? normalizeUnitToken(answers.defaultUnit) : null);

    if (!prodName && idxProd >= 0) {
      errors.push({ rowNumber: rowNum, field: "product_name", reason: "Product name is blank" });
      continue;
    }

    if (!/^[1-9]\d*$/.test(qtyRaw) && idxQty >= 0) {
      errors.push({ rowNumber: rowNum, field: "quantity", reason: `Invalid integer quantity '${qtyRaw}'` });
      continue;
    }

    if (!rawNormalizedUnit) {
      missingUnitRows.push(rowNum);
    }

    const rawLabelDate = get(idxDate);
    const parsedLabelDate = normalizeDateValue(rawLabelDate);
    let dateType = get(idxDateType) || (idxDate >= 0 ? inferDateTypeFromHeader(headers[idxDate]) : "unknown");
    if (!["best_by", "sell_by", "use_by", "discard_by", "none", "unknown"].includes(dateType)) {
      dateType = "unknown";
    }

    let eligibility: "pending_review" | "hold" = "pending_review";
    let holdReason: string | null = null;
    if (!parsedLabelDate || dateType === "unknown") {
      missingDateRows.push(rowNum);
      eligibility = "hold";
      holdReason = rawLabelDate
        ? `Unparseable date '${rawLabelDate}' placed on safety HOLD`
        : "Missing printed/expiration date placed on safety HOLD";
    }

    const rawRecDate = get(idxRecDate);
    const receivedDate = normalizeDateValue(rawRecDate) ?? todayIso;
    const rawStorage = get(idxStorage).toLowerCase();
    const storageClass = ["ambient", "refrigerated", "frozen"].includes(rawStorage) ? rawStorage : "ambient";

    parsedRows.push({
      rowNumber: rowNum,
      external_id: extId,
      product_name: prodName || `Item ${rowNum}`,
      category: cat || "unmapped",
      quantity: /^[1-9]\d*$/.test(qtyRaw) ? Number(qtyRaw) : 0,
      unit: normalizedUnit ?? "unknown",
      received_date: receivedDate,
      date_type: parsedLabelDate ? dateType : "unknown",
      label_date: parsedLabelDate,
      storage_class: storageClass,
      notes: get(idxNotes) || null,
      eligibility_status: eligibility,
      hold_reason: holdReason,
    });
  }

  if (missingUnitRows.length > 0 && fieldToHeaders.has("unit")) {
    const rowLabel =
      missingUnitRows.length === 1
        ? `Row ${missingUnitRows[0]} has a missing or unrecognized unit`
        : `Rows ${missingUnitRows.join(", ")} have missing or unrecognized units`;
    clarifyingQuestions.push({
      id: "unit_default",
      kind: "unit_default",
      targetField: "unit",
      prompt: `${rowLabel}—are these cans, boxes, bags, cartons, packs, or lbs?`,
      affectedRows: missingUnitRows,
      options: ["can", "pack", "box", "bag", "bottle", "carton", "piece", "lb", "kg", "gram"],
      required: true,
      answered: Boolean(answers.defaultUnit),
    });
  }

  if (missingDateRows.length > 0) {
    clarifyingQuestions.push({
      id: "missing_date_hold",
      kind: "missing_date_hold",
      targetField: "label_date",
      prompt: `${missingDateRows.length} row(s) (${missingDateRows.join(", ")}) are missing or have unparseable expiration dates—confirm placing them on safety HOLD?`,
      affectedRows: missingDateRows,
      options: ["confirm_hold"],
      required: true,
      answered: answers.confirmMissingDatesOnHold === true,
    });
  }

  const holdCount = parsedRows.filter((r) => r.eligibility_status === "hold").length;
  const unresolvedRequired = clarifyingQuestions.some((q) => q.required && !q.answered);
  const canCommit = errors.length === 0 && !unresolvedRequired && parsedRows.length > 0;

  return {
    totalRows: dataLines.length,
    headers,
    sampleRows,
    mappings,
    clarifyingQuestions,
    warnings,
    parsedRows,
    errors,
    holdCount,
    canCommit,
  };
}
