// OrbitPay Guard — pure policy engine.
// No network, no signing, no secrets here. Given a policy, a payment
// request from an AI agent, and a context snapshot, decide allow/deny
// BEFORE any transaction is built or signed.

export const REASONS = {
  INVALID_AMOUNT: "INVALID_AMOUNT",
  INVALID_DESTINATION: "INVALID_DESTINATION",
  PER_TX_CAP_EXCEEDED: "PER_TX_CAP_EXCEEDED",
  DAILY_CAP_EXCEEDED: "DAILY_CAP_EXCEEDED",
  DESTINATION_NOT_ALLOWLISTED: "DESTINATION_NOT_ALLOWLISTED",
  MEMO_REQUIRED: "MEMO_REQUIRED",
  MEMO_TOO_LONG: "MEMO_TOO_LONG",
  INSUFFICIENT_BALANCE: "INSUFFICIENT_BALANCE",
};

const MESSAGES = {
  INVALID_AMOUNT: "Amount must be a positive number of XLM.",
  INVALID_DESTINATION: "Destination must be a Stellar public key (G...).",
  PER_TX_CAP_EXCEEDED: "Amount exceeds the per-transaction cap.",
  DAILY_CAP_EXCEEDED: "Amount would exceed the daily spending cap.",
  DESTINATION_NOT_ALLOWLISTED: "Destination is not on the allowlist.",
  MEMO_REQUIRED: "A memo (invoice hash / purpose) is required.",
  MEMO_TOO_LONG: "Memo exceeds Stellar's 28-byte text memo limit.",
  INSUFFICIENT_BALANCE:
    "Balance cannot cover amount + reserve + network fee.",
};

// Stellar text memos are limited to 28 bytes.
const MEMO_MAX_BYTES = 28;
// Estimated network fee headroom (base fee is 100 stroops = 0.00001 XLM).
const FEE_HEADROOM_XLM = 0.001;

function isPublicKey(value) {
  return typeof value === "string" && /^G[A-Z2-7]{55}$/.test(value);
}

/**
 * @param {object} policy
 * @param {number} policy.maxPerTxXlm      Per-transaction cap in XLM.
 * @param {number} policy.dailyCapXlm      Daily cap in XLM.
 * @param {string[]} policy.allowlist      Allowed destination public keys.
 * @param {boolean} [policy.requireMemo]   Require a non-empty memo.
 * @param {number} [policy.minReserveXlm]  Balance that must remain after paying.
 * @param {object} request
 * @param {string} request.destination
 * @param {number} request.amountXlm
 * @param {string} [request.memo]
 * @param {object} [context]
 * @param {number} [context.spentTodayXlm] Already spent today (allowed payments).
 * @param {number} [context.balanceXlm]    Current native balance, if known.
 * @returns {{allowed: boolean, reasons: Array<{code: string, message: string}>}}
 */
export function evaluatePayment(policy, request, context = {}) {
  const reasons = [];
  const deny = (code) => reasons.push({ code, message: MESSAGES[code] });

  const amount = Number(request?.amountXlm);
  const spentToday = Number(context.spentTodayXlm ?? 0);
  const minReserve = Number(policy.minReserveXlm ?? 1);

  if (!Number.isFinite(amount) || amount <= 0) deny(REASONS.INVALID_AMOUNT);
  if (!isPublicKey(request?.destination)) deny(REASONS.INVALID_DESTINATION);

  if (Number.isFinite(amount) && amount > 0) {
    if (amount > policy.maxPerTxXlm) deny(REASONS.PER_TX_CAP_EXCEEDED);
    if (spentToday + amount > policy.dailyCapXlm)
      deny(REASONS.DAILY_CAP_EXCEEDED);
    if (
      context.balanceXlm !== undefined &&
      Number(context.balanceXlm) < amount + minReserve + FEE_HEADROOM_XLM
    ) {
      deny(REASONS.INSUFFICIENT_BALANCE);
    }
  }

  if (
    Array.isArray(policy.allowlist) &&
    policy.allowlist.length > 0 &&
    isPublicKey(request?.destination) &&
    !policy.allowlist.includes(request.destination)
  ) {
    deny(REASONS.DESTINATION_NOT_ALLOWLISTED);
  }

  const memo = typeof request?.memo === "string" ? request.memo.trim() : "";
  if (policy.requireMemo && memo.length === 0) deny(REASONS.MEMO_REQUIRED);
  if (new TextEncoder().encode(memo).length > MEMO_MAX_BYTES)
    deny(REASONS.MEMO_TOO_LONG);

  return { allowed: reasons.length === 0, reasons };
}

export function defaultPolicy(allowlist = []) {
  return {
    maxPerTxXlm: 10,
    dailyCapXlm: 25,
    allowlist,
    requireMemo: true,
    minReserveXlm: 1,
  };
}
