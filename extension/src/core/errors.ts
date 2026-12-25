/** Stable codes from section 12 of the technical plan. */
export type ErrorCode =
  | "ARCHIVE_INVALID"
  | "CHECKSUM_MISMATCH"
  | "CLEAN_REFUSED"
  | "CONFIG_INVALID"
  | "DELETE_REFUSED"
  | "DOWNLOAD_FAILED"
  | "LOCK_INVALID"
  | "SPACE_BUSY";

export class WinSpaceError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "WinSpaceError";
    this.code = code;
  }
}
