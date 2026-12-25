/** Stable codes from section 12 of the technical plan. */
export type ErrorCode = "CONFIG_INVALID" | "CLEAN_REFUSED" | "DELETE_REFUSED" | "SPACE_BUSY";

export class WinSpaceError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WinSpaceError";
    this.code = code;
  }
}
