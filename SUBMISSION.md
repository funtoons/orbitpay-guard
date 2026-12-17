# DoraHacks submission — Stellar Hacks: Full Orbit

Event: https://dorahacks.io/hackathon/stellar-hacks-full-orbit
Deadline: 2026-12-29 12:00 (UTC-8) = 2026-12-30 03:00 WIB
Prizes: top 10 paid in XLM at market rate ($3,000 / $2,000 / $1,250 /
$1,000 / $750 / $400 x5). Submission is not a win; payout only if placed,
after Didit ID+selfie KYC and W-8BEN (non-US) within 14 days.
Requirements: public repo + README, runs on Stellar testnet/mainnet with
contract IDs or tx hashes, run instructions, demo video optional.
Eligibility: open online hackathon, no regional restriction found for
Indonesia in event materials checked 2026-12-17; confirm on the official
rules page at submit time.

## Title

OrbitPay Guard — policy guardrails for AI-agent payments on Stellar

## Description

AI agents are starting to hold wallets and pay for APIs, data, and
services on their own. Giving an agent a raw signing key means trusting
every single one of its decisions — one wrong recipient or fat-fingered
amount and the money is gone, because on-chain payments have no undo.

OrbitPay Guard puts a deterministic policy engine between the agent's
intent and the signature. Every payment an agent requests is checked
before anything is built or signed: per-transaction cap (10 XLM), daily
cap (25 XLM, computed from the same append-only audit log that records
every decision), recipient allowlist, mandatory memo (invoice reference,
≤28 bytes), and balance covering amount + reserve + fee headroom.
Payments that pass are signed and submitted to Stellar; payments that
fail are never signed, and every denial reason is written to the audit
log.

The policy engine is a pure function — no network, no signing, no
secrets — so it is trivial to unit-test and audit: 8 unit tests cover
allow, each denial rule, and multiple reasons collected at once.

## Tech

- Node.js ≥18, `@stellar/stellar-sdk` (only runtime dependency)
- Stellar testnet: Friendbot-funded agent + recipient wallets, Horizon
  verification of submitted transactions
- Pure policy engine (`src/policy.js`), append-only JSONL audit log
  (`src/audit.js`), one-command demo (`src/demo.js`), static status page
  (`public/index.html`)

## Repo

https://github.com/funtoons/orbitpay-guard

Run: `npm install && npm test && npm run demo`

## On-chain proof (Stellar testnet)

- Agent wallet: `GAG4FKOSX66KMXYDRU4PJN4DXZZO3YGUSJ2MFBTTKL75M4ZUWWGLZEB3`
  - Friendbot funding tx (ledger 6292009, successful):
    https://stellar.expert/explorer/testnet/tx/cf9efb1b3bd2a5a6c97b43e7670a840cece112a0f55d707f06738292e4c8583a
- Recipient: `GARE7O6V64AYCN7I6Z37ONOCI5JZ4WTH7JBCXBTVRD3ADKVBHU5QZPL2`
  - Friendbot funding tx (ledger 6292010, successful):
    https://stellar.expert/explorer/testnet/tx/7a58a910630becfe5fd415c1fec2ad7ade2f9cc05dfa79b416dad28b7ded36c8
- Guarded payment tx: pending one `npm run demo` in an environment that
  allows POST to Horizon testnet. On 2026-12-17 the demo ran end to end
  (1.5 XLM allowed + signed; 50 XLM denied with PER_TX_CAP_EXCEEDED and
  DAILY_CAP_EXCEEDED, never signed) but the build environment's egress
  policy refused the Horizon POST, so that payment is not on-chain yet.
  Paste the verified hash from `demo-result.json` here before submitting.

## Honest limitations

Testnet only; policy enforced locally in the signing process (a
compromised host can bypass it); native XLM only; static display page,
no hosted service. Roadmap: Soroban policy contract so enforcement
survives a compromised agent host, multi-asset caps, invoice-hash memo
verification, human approval queue above a soft cap.
