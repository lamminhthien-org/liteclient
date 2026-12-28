import { deepEqual, formatValue } from "./helpers.js";

function createExpect(actual) {
  let negated = false;

  function assert(condition, msg, negMsg) {
    const pass = negated ? !condition : Boolean(condition);
    if (!pass) {
      throw new Error(negated ? negMsg : msg);
    }
  }

  const chain = {
    get to() {
      return chain;
    },
    get be() {
      return chain;
    },
    get have() {
      return chain;
    },
    get not() {
      negated = !negated;
      return chain;
    },
    get ok() {
      assert(
        Boolean(actual),
        `Expected ${formatValue(actual)} to be truthy`,
        `Expected ${formatValue(actual)} not to be truthy`
      );
      return chain;
    },
    get true() {
      assert(
        actual === true,
        `Expected ${formatValue(actual)} to be true`,
        `Expected ${formatValue(actual)} not to be true`
      );
      return chain;
    },
    get false() {
      assert(
        actual === false,
        `Expected ${formatValue(actual)} to be false`,
        `Expected ${formatValue(actual)} not to be false`
      );
      return chain;
    },
    get null() {
      assert(
        actual === null,
        `Expected ${formatValue(actual)} to be null`,
        `Expected ${formatValue(actual)} not to be null`
      );
      return chain;
    },
    get undefined() {
      assert(
        actual === undefined,
        `Expected ${formatValue(actual)} to be undefined`,
        `Expected ${formatValue(actual)} not to be undefined`
      );
      return chain;
    },
    equal(expected) {
      assert(
        actual === expected,
        `Expected ${formatValue(actual)} to equal ${formatValue(expected)}`,
        `Expected ${formatValue(actual)} not to equal ${formatValue(expected)}`
      );
      return chain;
    },
    eql(expected) {
      assert(
        deepEqual(actual, expected),
        `Expected ${formatValue(actual)} to deeply equal ${formatValue(expected)}`,
        `Expected ${formatValue(actual)} not to deeply equal ${formatValue(expected)}`
      );
      return chain;
    },
    property(prop, expectedVal) {
      const hasProp =
        actual !== null &&
        actual !== undefined &&
        (typeof actual === "object" || typeof actual === "function") &&
        prop in actual;
      if (arguments.length >= 2) {
        const matches = hasProp && deepEqual(actual[prop], expectedVal);
        assert(
          matches,
          `Expected ${formatValue(actual)} to have property "${prop}" with value ${formatValue(expectedVal)}`,
          `Expected ${formatValue(actual)} not to have property "${prop}" with value ${formatValue(expectedVal)}`
        );
      } else {
        assert(
          hasProp,
          `Expected ${formatValue(actual)} to have property "${prop}"`,
          `Expected ${formatValue(actual)} not to have property "${prop}"`
        );
      }
      return chain;
    },
    include(val) {
      let found = false;
      if (typeof actual === "string") {
        found = actual.includes(String(val));
      } else if (Array.isArray(actual)) {
        found = actual.some((item) => deepEqual(item, val));
      } else if (actual && typeof actual === "object" && val && typeof val === "object") {
        found = Object.keys(val).every((k) => deepEqual(actual[k], val[k]));
      }
      assert(
        found,
        `Expected ${formatValue(actual)} to include ${formatValue(val)}`,
        `Expected ${formatValue(actual)} not to include ${formatValue(val)}`
      );
      return chain;
    },
    a(typeName) {
      const expected = String(typeName).toLowerCase();
      let actualType;
      if (actual === null) actualType = "null";
      else if (Array.isArray(actual)) actualType = "array";
      else actualType = typeof actual;
      assert(
        actualType === expected,
        `Expected ${formatValue(actual)} to be a ${expected}, got ${actualType}`,
        `Expected ${formatValue(actual)} not to be a ${expected}`
      );
      return chain;
    },
    an(typeName) {
      return chain.a(typeName);
    },
    above(n) {
      assert(
        typeof actual === "number" && actual > n,
        `Expected ${formatValue(actual)} to be above ${n}`,
        `Expected ${formatValue(actual)} not to be above ${n}`
      );
      return chain;
    },
    below(n) {
      assert(
        typeof actual === "number" && actual < n,
        `Expected ${formatValue(actual)} to be below ${n}`,
        `Expected ${formatValue(actual)} not to be below ${n}`
      );
      return chain;
    },
  };

  return chain;
}

export { createExpect };
