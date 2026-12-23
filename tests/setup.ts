import { afterEach, expect } from "vitest";
import guard from "../scripts/netguard.cjs";

// A blocked call may be swallowed by the code under test, so check after every test.
afterEach(() => {
  expect(guard.takeViolations(), "attempted connections outside localhost").toEqual([]);
});
