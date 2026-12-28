import assert from "node:assert/strict";
import { test } from "node:test";
import { greeting } from "./greeting.js";

test("greets by the time of day", () => {
  assert.equal(greeting("Jörg", 4), "Good night, Jörg!");
  assert.equal(greeting("Jörg", 5), "Good morning, Jörg!");
  assert.equal(greeting("Jörg", 12), "Good afternoon, Jörg!");
  assert.equal(greeting("Jörg", 23), "Good evening, Jörg!");
});

test("refuses what is not an hour", () => {
  for (const hour of [-1, 24, 1.5]) assert.throws(() => greeting("Jörg", hour), RangeError);
});
