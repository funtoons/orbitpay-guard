import { appendFileSync, existsSync, readFileSync } from "node:fs";

// Append-only JSONL audit log. Every decision — allowed or denied —
// is recorded with its reasons, so an operator can replay exactly
// what the agent asked for and why it was (not) executed.
export class AuditLog {
  constructor(path = "audit-log.jsonl") {
    this.path = path;
    this.entries = [];
  }

  record(entry) {
    const row = { at: new Date().toISOString(), ...entry };
    this.entries.push(row);
    appendFileSync(this.path, JSON.stringify(row) + "\n");
    return row;
  }

  spentTodayXlm(now = new Date()) {
    const day = now.toISOString().slice(0, 10);
    let rows = this.entries;
    if (rows.length === 0 && existsSync(this.path)) {
      rows = readFileSync(this.path, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line));
    }
    return rows
      .filter(
        (r) => r.decision === "allowed" && r.at?.slice(0, 10) === day,
      )
      .reduce((sum, r) => sum + Number(r.amountXlm || 0), 0);
  }
}
