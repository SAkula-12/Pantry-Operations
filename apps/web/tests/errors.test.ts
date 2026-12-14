import assert from "node:assert/strict";
import test from "node:test";
import { mapPgErrorToStatus } from "../src/lib/pg-errors.ts";

test("mapPgErrorToStatus maps PostgreSQL codes to PRD HTTP statuses", () => {
  assert.deepEqual(mapPgErrorToStatus("42501"), { status: 403, code: "FORBIDDEN" });
  assert.deepEqual(mapPgErrorToStatus("P0002"), { status: 404, code: "NOT_FOUND" });
  assert.deepEqual(mapPgErrorToStatus("23505"), { status: 409, code: "CONFLICT" });
  assert.deepEqual(mapPgErrorToStatus("40001"), { status: 409, code: "CONFLICT" });
  assert.deepEqual(mapPgErrorToStatus("23514", "insufficient allocatable stock"), {
    status: 409,
    code: "VALIDATION_OR_STATE_ERROR",
  });
  assert.deepEqual(mapPgErrorToStatus("22023", "invalid parameter"), {
    status: 422,
    code: "VALIDATION_OR_STATE_ERROR",
  });
});
