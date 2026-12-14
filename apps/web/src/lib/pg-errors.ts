export function mapPgErrorToStatus(
  pgCode?: string,
  pgMessage?: string
): { status: number; code: string } {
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
        status:
          pgMessage?.includes("insufficient") || pgMessage?.includes("undermine")
            ? 409
            : 422,
        code: "VALIDATION_OR_STATE_ERROR",
      };
    default:
      return { status: 500, code: "INTERNAL_ERROR" };
  }
}
