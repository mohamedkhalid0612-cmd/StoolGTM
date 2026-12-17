/** API error type used by the guard, services and handlers. The wire shape is `ApiError` in lib/contracts/org.ts. */
import type { ApiErrorCode } from "@/lib/contracts";

const STATUS: Record<ApiErrorCode, number> = {
  AUTOPILOT_CONFIRMATION_REQUIRED: 409,
  AUTOPILOT_TICK_NOT_CONFIGURED: 503,
  CAP_REACHED: 409,
  ORG_READ_ONLY: 409,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  ORG_NOT_FOUND: 404,
  VALIDATION_FAILED: 400,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  AI_NOT_CONFIGURED: 503,
  SITE_NOT_READABLE: 422,
  ICP_NOT_ENOUGH_INFO: 422,
  INTERNAL: 500,
};

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly fields?: Record<string, string>;

  constructor(code: ApiErrorCode, message: string, fields?: Record<string, string>) {
    super(message);
    this.name = "ApiError";
    this.code = code;
    this.status = STATUS[code];
    this.fields = fields;
  }

  toBody() {
    return { error: { code: this.code, message: this.message, ...(this.fields ? { fields: this.fields } : {}) } };
  }
}

export const notFound = () => new ApiError("NOT_FOUND", "Not found");
