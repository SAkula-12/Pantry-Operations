import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
export { mapPgErrorToStatus } from "./pg-errors";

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
