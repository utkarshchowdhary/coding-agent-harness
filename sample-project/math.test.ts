import { test } from "node:test";
import assert from "node:assert/strict";
import { add, multiply } from "./math.ts";

test("add", () => assert.equal(add(2, 3), 5));
test("multiply", () => assert.equal(multiply(2, 3), 6));
