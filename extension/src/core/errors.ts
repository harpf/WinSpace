/** Stable codes from section 12 of the technical plan. */
export type ErrorCode =
  | "ARCHIVE_INVALID"
  | "BLOCKED_BY_COMPANY"
  | "CHECKSUM_MISMATCH"
  | "CLEAN_REFUSED"
  | "CONFIG_INVALID"
  | "DELETE_REFUSED"
  | "DOWNLOAD_FAILED"
  | "LOCK_INVALID"
  | "LOCK_OUTDATED"
  | "MODULE_CONFLICT"
  | "MODULE_INVALID"
  | "MODULE_NOT_AVAILABLE"
  | "MODULE_NOT_LISTED"
  | "MODULE_VERSION_MISMATCH"
  | "MODULES_DIFFER"
  | "NOT_SUPPORTED"
  | "REPOSITORY_LOGIN"
  | "TEMPLATE_UNAVAILABLE"
  | "RULES_INVALID"
  | "FILE_EXISTS"
  | "SETUP_FAILED"
  | "SPACE_BUSY"
  | "SPACE_NOT_FOUND"
  | "TEST_RUN_FAILED"
  | "TOOL_NOT_AVAILABLE"
  | "VERSION_NOT_FOUND";

export class WinSpaceError extends Error {
  readonly code: ErrorCode;
  /** Several lines for a log, for example the output of a command. */
  readonly details: string | undefined;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions & { details?: string }) {
    super(message, options);
    this.name = "WinSpaceError";
    this.code = code;
    this.details = options?.details || undefined;
  }
}
