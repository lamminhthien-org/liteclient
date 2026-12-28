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
    get to() { return chain; },
    get be() { return chain; },
    get been() { return chain; },
    get is() { return chain; },
    get that() { return chain; },
    get which() { return chain; },
    get and() { return chain; },
    get has() { return chain; },
    get have() { return chain; },
    get with() { return chain; },
    get at() { return chain; },
    get of() { return chain; },
    get same() { return chain; },
    get not() {
      negated = !negated;
      return chain;
    },
    get ok() {
      assert(Boolean(actual), `Expected ${formatValue(actual)} to be truthy`, `Expected ${formatValue(actual)} not to be truthy`);
      return chain;
    },
    get true() {
      assert(actual === true, `Expected ${formatValue(actual)} to be true`, `Expected ${formatValue(actual)} not to be true`);
      return chain;
    },
    get false() {
      assert(actual === false, `Expected ${formatValue(actual)} to be false`, `Expected ${formatValue(actual)} not to be false`);
      return chain;
    },
    get null() {
      assert(actual === null, `Expected ${formatValue(actual)} to be null`, `Expected ${formatValue(actual)} not to be null`);
      return chain;
    },
    get undefined() {
      assert(actual === undefined, `Expected ${formatValue(actual)} to be undefined`, `Expected ${formatValue(actual)} not to be undefined`);
      return chain;
    },
    get empty() {
      const isEmpty =
        actual == null ||
        (typeof actual === "string" && actual.length === 0) ||
        (Array.isArray(actual) && actual.length === 0) ||
        (typeof actual === "object" && Object.keys(actual).length === 0);
      assert(isEmpty, `Expected ${formatValue(actual)} to be empty`, `Expected ${formatValue(actual)} not to be empty`);
      return chain;
    },
    equal(expected) {
      assert(actual === expected, `Expected ${formatValue(actual)} to equal ${formatValue(expected)}`, `Expected ${formatValue(actual)} not to equal ${formatValue(expected)}`);
      return chain;
    },
    equals(expected) {
      return chain.equal(expected);
    },
    eql(expected) {
      assert(deepEqual(actual, expected), `Expected ${formatValue(actual)} to deeply equal ${formatValue(expected)}`, `Expected ${formatValue(actual)} not to deeply equal ${formatValue(expected)}`);
      return chain;
    },
    above(n) {
      assert(Number(actual) > n, `Expected ${formatValue(actual)} to be above ${n}`, `Expected ${formatValue(actual)} not to be above ${n}`);
      return chain;
    },
    below(n) {
      assert(Number(actual) < n, `Expected ${formatValue(actual)} to be below ${n}`, `Expected ${formatValue(actual)} not to be below ${n}`);
      return chain;
    },
    least(n) {
      assert(Number(actual) >= n, `Expected ${formatValue(actual)} to be at least ${n}`, `Expected ${formatValue(actual)} not to be at least ${n}`);
      return chain;
    },
    most(n) {
      assert(Number(actual) <= n, `Expected ${formatValue(actual)} to be at most ${n}`, `Expected ${formatValue(actual)} not to be at most ${n}`);
      return chain;
    },
    include(val) {
      let found = false;
      if (typeof actual === "string") found = actual.includes(String(val));
      else if (Array.isArray(actual)) found = actual.includes(val);
      else if (actual && typeof actual === "object") found = Object.prototype.hasOwnProperty.call(actual, val);
      assert(found, `Expected ${formatValue(actual)} to include ${formatValue(val)}`, `Expected ${formatValue(actual)} not to include ${formatValue(val)}`);
      return chain;
    },
    includes(val) {
      return chain.include(val);
    },
    property(prop, expectedVal) {
      const hasProp = actual != null && typeof actual === "object" && Object.prototype.hasOwnProperty.call(actual, prop);
      if (arguments.length >= 2) {
        assert(hasProp && deepEqual(actual[prop], expectedVal), `Expected property '${prop}' to equal ${formatValue(expectedVal)}`, `Expected property '${prop}' not to equal ${formatValue(expectedVal)}`);
      } else {
        assert(hasProp, `Expected ${formatValue(actual)} to have property '${prop}'`, `Expected ${formatValue(actual)} not to have property '${prop}'`);
      }
      return chain;
    },
    lengthOf(n) {
      const len = actual?.length;
      assert(len === n, `Expected length ${len} to equal ${n}`, `Expected length ${len} not to equal ${n}`);
      return chain;
    },
    a(type) {
      const t = String(type).toLowerCase();
      const isMatch =
        t === "array" ? Array.isArray(actual)
        : t === "null" ? actual === null
        : typeof actual === t;
      assert(isMatch, `Expected ${formatValue(actual)} to be a ${type}`, `Expected ${formatValue(actual)} not to be a ${type}`);
      return chain;
    },
    an(type) {
      return chain.a(type);
    },
    match(re) {
      const regex = re instanceof RegExp ? re : new RegExp(String(re));
      assert(regex.test(String(actual ?? "")), `Expected ${formatValue(actual)} to match ${regex}`, `Expected ${formatValue(actual)} not to match ${regex}`);
      return chain;
    },
    oneOf(list) {
      const arr = Array.isArray(list) ? list : [];
      assert(arr.includes(actual), `Expected ${formatValue(actual)} to be one of ${formatValue(arr)}`, `Expected ${formatValue(actual)} not to be one of ${formatValue(arr)}`);
      return chain;
    },
  };
  return chain;
}

export { createExpect };
