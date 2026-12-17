// OrbitPay Guard demo — one command: npm run demo
//
// 1. Loads (or creates) local TESTNET keypairs. Secrets live only in
//    ./.env (gitignored, chmod 600) and are never printed.
// 2. Funds the accounts via Friendbot if they do not exist yet.
// 3. Asks the policy engine about two agent payment requests:
//      a. 1.5 XLM to an allowlisted account with a memo  -> allowed,
//         built, signed, submitted to Stellar testnet.
//      b. 50 XLM (above the 10 XLM per-tx cap)           -> denied,
//         never signed, reason written to the audit log.
// 4. Verifies the submitted transaction hash back from Horizon.

import * as StellarSdk from "@stellar/stellar-sdk";
import { existsSync, readFileSync, writeFileSync, chmodSync } from "node:fs";
import { evaluatePayment, defaultPolicy } from "./policy.js";
import { AuditLog } from "./audit.js";

const HORIZON_URL = "https://horizon-testnet.stellar.org";
const FRIENDBOT_URL = "https://friendbot.stellar.org";
const server = new StellarSdk.Horizon.Server(HORIZON_URL);

function loadOrCreateKeys() {
  const envPath = new URL("../.env", import.meta.url).pathname;
  let env = {};
  if (existsSync(envPath)) {
    for (const line of readFileSync(envPath, "utf8").split("\n")) {
      const m = line.match(/^([A-Z_]+)=(.+)$/);
      if (m) env[m[1]] = m[2].trim();
    }
  }
  let changed = false;
  for (const name of ["STELLAR_SECRET", "STELLAR_DESTINATION_SECRET"]) {
    if (!env[name]) {
      env[name] = StellarSdk.Keypair.random().secret();
      changed = true;
    }
  }
  if (changed) {
    writeFileSync(
      envPath,
      `STELLAR_SECRET=${env.STELLAR_SECRET}\nSTELLAR_DESTINATION_SECRET=${env.STELLAR_DESTINATION_SECRET}\n`,
      { mode: 0o600 },
    );
    chmodSync(envPath, 0o600);
    console.log("Created local testnet keypairs in .env (gitignored).");
  }
  return {
    source: StellarSdk.Keypair.fromSecret(env.STELLAR_SECRET),
    destination: StellarSdk.Keypair.fromSecret(env.STELLAR_DESTINATION_SECRET),
  };
}

async function ensureFunded(publicKey, label) {
  try {
    const account = await server.loadAccount(publicKey);
    const native = account.balances.find((b) => b.asset_type === "native");
    console.log(`${label}: ${publicKey} balance ${native.balance} XLM`);
    return Number(native.balance);
  } catch (err) {
    if (err?.response?.status !== 404) throw err;
    console.log(`${label}: ${publicKey} not funded yet, calling Friendbot...`);
    const res = await fetch(`${FRIENDBOT_URL}?addr=${encodeURIComponent(publicKey)}`);
    if (!res.ok) throw new Error(`Friendbot failed: HTTP ${res.status}`);
    const account = await server.loadAccount(publicKey);
    const native = account.balances.find((b) => b.asset_type === "native");
    console.log(`${label}: funded, balance ${native.balance} XLM`);
    return Number(native.balance);
  }
}

async function main() {
  const { source, destination } = loadOrCreateKeys();
  const audit = new AuditLog(
    new URL("../audit-log.jsonl", import.meta.url).pathname,
  );
  const policy = defaultPolicy([destination.publicKey()]);

  console.log("OrbitPay Guard — Stellar TESTNET demo");
  console.log(
    `Policy: max ${policy.maxPerTxXlm} XLM/tx, max ${policy.dailyCapXlm} XLM/day, ` +
      `allowlist=[${destination.publicKey()}], memo required, ` +
      `min reserve ${policy.minReserveXlm} XLM`,
  );

  let balance = await ensureFunded(source.publicKey(), "Agent wallet");
  await ensureFunded(destination.publicKey(), "Recipient");

  const requests = [
    {
      label: "Request A (should pass)",
      destination: destination.publicKey(),
      amountXlm: 1.5,
      memo: "invoice:demo-001",
    },
    {
      label: "Request B (should be denied)",
      destination: destination.publicKey(),
      amountXlm: 50,
      memo: "invoice:demo-002",
    },
  ];

  let txHash = null;
  for (const req of requests) {
    const context = {
      spentTodayXlm: audit.spentTodayXlm(),
      balanceXlm: balance,
    };
    const verdict = evaluatePayment(policy, req, context);
    console.log(
      `\n${req.label}: ${req.amountXlm} XLM -> ${req.destination} memo="${req.memo}"`,
    );

    if (!verdict.allowed) {
      const reasons = verdict.reasons.map((r) => `${r.code}: ${r.message}`);
      console.log(`  DENIED by policy — not signed, not submitted.`);
      for (const reason of reasons) console.log(`  - ${reason}`);
      audit.record({
        decision: "denied",
        destination: req.destination,
        amountXlm: req.amountXlm,
        memo: req.memo,
        reasons,
      });
      continue;
    }

    console.log("  ALLOWED by policy — building and signing transaction...");
    const account = await server.loadAccount(source.publicKey());
    const tx = new StellarSdk.TransactionBuilder(account, {
      fee: StellarSdk.BASE_FEE,
      networkPassphrase: StellarSdk.Networks.TESTNET,
    })
      .addOperation(
        StellarSdk.Operation.payment({
          destination: req.destination,
          asset: StellarSdk.Asset.native(),
          amount: String(req.amountXlm),
        }),
      )
      .addMemo(StellarSdk.Memo.text(req.memo))
      .setTimeout(Number(process.env.DEMO_TX_TIMEOUT_SECONDS || 120))
      .build();
    tx.sign(source);
    // Always export the signed envelope locally (gitignored) so the exact
    // transaction can be submitted through another approved route
    // (e.g. Stellar Lab) if direct POST egress is unavailable.
    writeFileSync(
      new URL("../signed-tx.xdr", import.meta.url).pathname,
      tx.toXDR() + "\n",
      { mode: 0o600 },
    );
    console.log(
      `  Signed XDR exported to signed-tx.xdr (local hash ` +
        `${Buffer.from(tx.hash()).toString("hex")}).`,
    );
    if (process.env.DEMO_EXPORT_ONLY === "1") {
      console.log("  DEMO_EXPORT_ONLY=1: skipping submission.");
      audit.record({
        decision: "allowed_exported_not_submitted",
        destination: req.destination,
        amountXlm: req.amountXlm,
        memo: req.memo,
        localTxHash: Buffer.from(tx.hash()).toString("hex"),
      });
      continue;
    }
    try {
      const result = await server.submitTransaction(tx);
      txHash = result.hash;
      balance -= req.amountXlm;
      console.log(`  Submitted. Tx hash: ${txHash}`);
      console.log(`  Explorer: https://stellar.expert/explorer/testnet/tx/${txHash}`);
      audit.record({
        decision: "allowed",
        destination: req.destination,
        amountXlm: req.amountXlm,
        memo: req.memo,
        txHash,
      });
    } catch (err) {
      // Policy allowed it and the transaction was built + signed, but
      // submission itself failed (network / egress policy). Record that
      // honestly and keep evaluating the remaining requests.
      console.log(
        `  SUBMIT FAILED after signing (local tx hash ${Buffer.from(tx.hash()).toString("hex")}): ` +
          `${err?.response?.data?.detail ?? err.message ?? err}`,
      );
      audit.record({
        decision: "allowed_submit_failed",
        destination: req.destination,
        amountXlm: req.amountXlm,
        memo: req.memo,
        localTxHash: Buffer.from(tx.hash()).toString("hex"),
      });
    }
  }

  if (!txHash) {
    if (process.env.DEMO_EXPORT_ONLY === "1") {
      console.log(
        "\nExport-only run complete: signed XDR is in signed-tx.xdr. " +
          "Submit it via Stellar Lab (testnet) or " +
          "`curl -X POST --data-urlencode tx@signed-tx.xdr " +
          "https://horizon-testnet.stellar.org/transactions` " +
          "before its timebounds expire, then verify the hash on Horizon.",
      );
      return;
    }
    console.error(
      "\nNo transaction reached the network. Policy checks and signing " +
        "worked; submission (POST to Horizon) did not. The signed XDR is " +
        "in signed-tx.xdr; submit it through an approved route before " +
        "its timebounds expire.",
    );
    process.exit(2);
  }

  // Verify the hash really exists on Horizon testnet.
  const verifyUrl = `${HORIZON_URL}/transactions/${txHash}`;
  const res = await fetch(verifyUrl);
  if (!res.ok) throw new Error(`Horizon verification failed: HTTP ${res.status}`);
  const onChain = await res.json();
  console.log(
    `\nVerified on Horizon testnet: hash=${onChain.hash} ` +
      `ledger=${onChain.ledger} successful=${onChain.successful} ` +
      `memo="${onChain.memo ?? ""}"`,
  );

  const proof = {
    network: "testnet",
    agentWallet: source.publicKey(),
    recipient: destination.publicKey(),
    txHash,
    horizonUrl: verifyUrl,
    explorerUrl: `https://stellar.expert/explorer/testnet/tx/${txHash}`,
    ledger: onChain.ledger,
    successful: onChain.successful,
    verifiedAt: new Date().toISOString(),
  };
  writeFileSync(
    new URL("../demo-result.json", import.meta.url).pathname,
    JSON.stringify(proof, null, 2) + "\n",
  );
  console.log("Wrote demo-result.json (public keys + tx hash only, no secrets).");
}

main().catch((err) => {
  console.error("Demo failed:", err?.response?.data ?? err.message ?? err);
  process.exit(1);
});
