import assert from "node:assert/strict";
import { WinSpaceError, type ErrorCode } from "../../src/core/errors.ts";

/** For assert.rejects: the error has this code and its text fits. */
export function code(expected: ErrorCode, text?: RegExp) {
  return (e: unknown): true => {
    assert.ok(e instanceof WinSpaceError, String(e));
    assert.equal(e.code, expected, e.message);
    if (text) assert.match(e.message, text);
    return true;
  };
}
