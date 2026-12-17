# 🛰️ OrbitPay Guard

**Guardrails for AI-agent payments on Stellar.** An agent may spend — but it
may not execute blindly. Every payment an agent requests is checked by a
policy engine *before* anything is built or signed. Payments that pass are
signed and submitted to Stellar; payments that fail are never signed, and
the denial reason is written to an append-only audit log.

Built for **Stellar Hacks: Full Orbit** (DoraHacks).

## The problem

AI agents are starting to hold wallets and pay for APIs, data, and services
on their own. One bad decision — a wrong recipient, a fat-fingered amount,
a payment into an illiquid pool, a missing invoice reference — and the money
is gone, because on-chain payments do not come with an undo button. Giving
an agent a raw signing key means trusting every single one of its decisions.
OrbitPay Guard puts a deterministic policy layer between the agent's intent
and the signature.

## How it works

```
agent request ──▶ policy engine ──▶ allowed? ──▶ build + sign + submit (Stellar)
                       │                              │
                       └── denied: reason codes       └── tx hash recorded
                           written to audit log
```

The policy engine (`src/policy.js`) is a pure function — no network, no
signing, no secrets — so it is trivial to unit-test and audit. It checks:

| Rule | Default | Denial code |
| --- | --- | --- |
| Per-transaction cap | 10 XLM | `PER_TX_CAP_EXCEEDED` |
| Daily cap (from audit log) | 25 XLM | `DAILY_CAP_EXCEEDED` |
| Recipient allowlist | explicit list | `DESTINATION_NOT_ALLOWLISTED` |
| Memo required (invoice hash / purpose, ≤ 28 bytes) | on | `MEMO_REQUIRED`, `MEMO_TOO_LONG` |
| Balance covers amount + reserve + fee headroom | 1 XLM reserve | `INSUFFICIENT_BALANCE` |
| Amount / destination sanity | — | `INVALID_AMOUNT`, `INVALID_DESTINATION` |

All applicable denial reasons are collected and returned at once, and every
decision — allowed or denied — is appended to `audit-log.jsonl`
(`src/audit.js`). The daily cap is computed from that same log, so the
record of what was spent and the limit on spending can never drift apart.

## Architecture

- `src/policy.js` — pure policy engine (`evaluatePayment`, `defaultPolicy`).
- `src/audit.js` — append-only JSONL audit log + daily-spend accounting.
- `src/demo.js` — end-to-end testnet demo (keypairs, Friendbot, one allowed
  payment submitted on-chain, one denied payment, Horizon verification).
- `test/policy.test.js` — unit tests (`node --test`, no test framework).
- `public/index.html` — static status page showing the policy and audit
  outcomes; when served from the repo root it also loads
  `demo-result.json` live. It is a display page only — the CLI is the
  product surface that actually moves money.

Only runtime dependency: [`@stellar/stellar-sdk`](https://www.npmjs.com/package/@stellar/stellar-sdk).
Node.js ≥ 18.

## Run it

```bash
git clone <this-repo>
cd orbitpay-guard
npm install
npm test        # 8 policy-engine unit tests
npm run demo    # one-command Stellar testnet demo
```

`npm run demo`:

1. Loads local **testnet** keypairs from `./.env`, creating them on first
   run (`.env` is gitignored, `chmod 600`, secrets are never printed).
2. Funds the agent wallet and recipient via Friendbot if needed.
3. Evaluates two agent requests against the policy:
   - **1.5 XLM** to the allowlisted recipient with memo `invoice:demo-001`
     → allowed, built, signed, submitted to Stellar testnet.
   - **50 XLM** with memo `invoice:demo-002` → denied
     (`PER_TX_CAP_EXCEEDED`, `DAILY_CAP_EXCEEDED`), never signed.
4. Re-fetches the submitted transaction from Horizon testnet to verify it,
   and writes the public proof (public keys + tx hash, no secrets) to
   `demo-result.json`.

Expected output ends with the verified tx hash, ledger number, and
`successful=true`.

## Testnet proof

Demo accounts (Stellar **testnet**, funded via Friendbot):

- Agent wallet: `GAG4FKOSX66KMXYDRU4PJN4DXZZO3YGUSJ2MFBTTKL75M4ZUWWGLZEB3`
  ([Horizon](https://horizon-testnet.stellar.org/accounts/GAG4FKOSX66KMXYDRU4PJN4DXZZO3YGUSJ2MFBTTKL75M4ZUWWGLZEB3) ·
  [explorer](https://stellar.expert/explorer/testnet/account/GAG4FKOSX66KMXYDRU4PJN4DXZZO3YGUSJ2MFBTTKL75M4ZUWWGLZEB3))
  - Friendbot funding tx:
    [`cf9efb1b3bd2a5a6c97b43e7670a840cece112a0f55d707f06738292e4c8583a`](https://stellar.expert/explorer/testnet/tx/cf9efb1b3bd2a5a6c97b43e7670a840cece112a0f55d707f06738292e4c8583a)
    (ledger 6292009, successful)
- Recipient: `GARE7O6V64AYCN7I6Z37ONOCI5JZ4WTH7JBCXBTVRD3ADKVBHU5QZPL2`
  ([Horizon](https://horizon-testnet.stellar.org/accounts/GARE7O6V64AYCN7I6Z37ONOCI5JZ4WTH7JBCXBTVRD3ADKVBHU5QZPL2) ·
  [explorer](https://stellar.expert/explorer/testnet/account/GARE7O6V64AYCN7I6Z37ONOCI5JZ4WTH7JBCXBTVRD3ADKVBHU5QZPL2))
  - Friendbot funding tx:
    [`7a58a910630becfe5fd415c1fec2ad7ade2f9cc05dfa79b416dad28b7ded36c8`](https://stellar.expert/explorer/testnet/tx/7a58a910630becfe5fd415c1fec2ad7ade2f9cc05dfa79b416dad28b7ded36c8)
    (ledger 6292010, successful)

Guarded payment tx: produced by `npm run demo` and recorded in
`demo-result.json` (tx hash + Horizon/explorer links).

Status 2026-12-17: the demo was run end to end in the build environment —
policy allowed the 1.5 XLM request, denied the 50 XLM request
(`PER_TX_CAP_EXCEEDED`, `DAILY_CAP_EXCEEDED`), and the allowed transaction
was built and signed — but that environment's egress policy refused the
POST to Horizon, so the guarded payment has not reached the network yet.
The Friendbot funding transactions above are on-chain and verified
(`successful=true`). Re-running `npm run demo` in an environment that
allows outbound POST to `horizon-testnet.stellar.org` submits the guarded
payment and writes the verified hash to `demo-result.json`; that hash
belongs here once it exists. Nothing is mocked: the denial path and the
signing path are the real code judges will run.

## Honest limitations

- **Testnet only.** No mainnet funds have moved; the policy defaults are
  demo-sized.
- **Policy is enforced locally**, in the same process that holds the
  signing key. A compromised host can bypass it. The trust boundary is
  "the agent's decisions are checked", not "the key is unreachable".
- Native XLM payments only; no issued assets, path payments, or Soroban
  contract calls yet.
- The web page is a static display; there is no hosted service.
- Daily-cap accounting trusts the local audit log file.

## Roadmap

1. **Soroban policy contract** — move caps/allowlist on-chain so enforcement
   survives a compromised agent host; agent gets a constrained signer.
2. **Multi-asset + path payments** with per-asset caps and slippage/liquidity
   checks before signing (never pay into a pool you cannot exit).
3. **Invoice-hash memos** verified against an off-chain invoice registry.
4. **Approval queue** — payments above a soft cap wait for a human tap
   instead of a hard denial.
5. Mainnet mode behind explicit opt-in, with the same audit trail.

## License

MIT
