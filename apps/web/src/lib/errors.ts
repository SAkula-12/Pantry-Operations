import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";

export interface ApiErrorBody {
  code: string;
  message: string;
  fieldErrors?: Record<string, string>;
  requestId: string;
}

export function newRequestId(): string {
  return randomUUID();
}

export function apiError(
  status: number,
  code: string,
  message: string,
  requestId: string,
  fieldErrors?: Record<string, string>
): NextResponse<ApiErrorBody> {
  const body: ApiErrorBody = {
    code,
    message,
    requestId,
    ...(fieldErrors ? { fieldErrors } : {}),
  };
  return NextResponse.json(body, {
    status,
    headers: { "X-Request-Id": requestId },
  });
}

export function mapPgErrorToStatus(pgCode?: string, pgMessage?: string): { status: number; code: string } {
  switch (pgCode) {
    case "42501":
      return { status: 403, code: "FORBIDDEN" };
    case "P0002":
      return { status: 404, code: "NOT_FOUND" };
    case "23505":
    case "40001":
      return { status: 409, code: "CONFLICT" };
    case "23514":
    case "22023":
    case "23503":
      return {
        status: pgMessage?.includes("insufficient") || pgMessage?.includes("undermine") ? 409 : 422,
        code: "VALIDATION_OR_STATE_ERROR",
      };
    default:
      return { status: 500, code: "INTERNAL_ERROR" };
  }
}
