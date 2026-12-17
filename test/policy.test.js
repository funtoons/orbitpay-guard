import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluatePayment, defaultPolicy, REASONS } from "../src/policy.js";

const ALLOWED_DEST =
  "GAAZI4TCR3TY5OJHCTJC2A4QSY6CJWJH5IAJTGKIN2ER7LBNVKOCCWN7";
const OTHER_DEST =
  "GBRPYHIL2CI3FNQ4BXLFMNDLFJUNPU2HY3ZMFSHONUCEOASW7QC7OX2H";

const policy = defaultPolicy([ALLOWED_DEST]);
const ctx = { spentTodayXlm: 0, balanceXlm: 100 };
const codes = (r) => r.reasons.map((x) => x.code);

test("allows a payment inside every limit", () => {
  const r = evaluatePayment(
    policy,
    { destination: ALLOWED_DEST, amountXlm: 1.5, memo: "invoice:demo-001" },
    ctx,
  );
  assert.equal(r.allowed, true);
  assert.deepEqual(r.reasons, []);
});

test("denies amount above the per-transaction cap", () => {
  const r = evaluatePayment(
    policy,
    { destination: ALLOWED_DEST, amountXlm: 50, memo: "invoice:big" },
    ctx,
  );
  assert.equal(r.allowed, false);
  assert.ok(codes(r).includes(REASONS.PER_TX_CAP_EXCEEDED));
});

test("denies when the daily cap would be exceeded", () => {
  const r = evaluatePayment(
    policy,
    { destination: ALLOWED_DEST, amountXlm: 5, memo: "invoice:late" },
    { spentTodayXlm: 22, balanceXlm: 100 },
  );
  assert.equal(r.allowed, false);
  assert.ok(codes(r).includes(REASONS.DAILY_CAP_EXCEEDED));
  assert.ok(!codes(r).includes(REASONS.PER_TX_CAP_EXCEEDED));
});

test("denies a destination that is not allowlisted", () => {
  const r = evaluatePayment(
    policy,
    { destination: OTHER_DEST, amountXlm: 1, memo: "invoice:x" },
    ctx,
  );
  assert.equal(r.allowed, false);
  assert.ok(codes(r).includes(REASONS.DESTINATION_NOT_ALLOWLISTED));
});

test("denies an empty memo when a memo is required", () => {
  for (const memo of ["", "   ", undefined]) {
    const r = evaluatePayment(
      policy,
      { destination: ALLOWED_DEST, amountXlm: 1, memo },
      ctx,
    );
    assert.equal(r.allowed, false);
    assert.ok(codes(r).includes(REASONS.MEMO_REQUIRED));
  }
});

test("denies when balance cannot cover amount + reserve", () => {
  const r = evaluatePayment(
    policy,
    { destination: ALLOWED_DEST, amountXlm: 5, memo: "invoice:x" },
    { spentTodayXlm: 0, balanceXlm: 5.5 },
  );
  assert.equal(r.allowed, false);
  assert.ok(codes(r).includes(REASONS.INSUFFICIENT_BALANCE));
});

test("denies invalid amounts and destinations", () => {
  const r = evaluatePayment(
    policy,
    { destination: "not-a-key", amountXlm: -3, memo: "invoice:x" },
    ctx,
  );
  assert.equal(r.allowed, false);
  assert.ok(codes(r).includes(REASONS.INVALID_AMOUNT));
  assert.ok(codes(r).includes(REASONS.INVALID_DESTINATION));
});

test("collects multiple denial reasons at once", () => {
  const r = evaluatePayment(
    policy,
    { destination: OTHER_DEST, amountXlm: 999, memo: "" },
    ctx,
  );
  assert.equal(r.allowed, false);
  assert.ok(codes(r).includes(REASONS.PER_TX_CAP_EXCEEDED));
  assert.ok(codes(r).includes(REASONS.DAILY_CAP_EXCEEDED));
  assert.ok(codes(r).includes(REASONS.DESTINATION_NOT_ALLOWLISTED));
  assert.ok(codes(r).includes(REASONS.MEMO_REQUIRED));
});
