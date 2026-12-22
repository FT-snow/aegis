import { keccak256, stringToBytes, type Hex } from "viem";
import type { Passport, RuleTrace } from "./types";

export interface RiskRecord {
  score?: number;
  level?: string;
  action?: string;
  restrictionProposal?: { perTxLimit: string; dailyLimit: string; suspendedUntil: number; freezeAgent: boolean } | null;
  advisory?: boolean;
  factors?: Array<{ id: string; points: number; evidence: string }>;
  [key: string]: unknown;
}

/** A complete receipt body, as produced by createPassport in packages/kit. */
export interface Receipt extends Passport {
  sequence: number;
  previousHash: string | null;
  policyHash: string;
  passportHash: string;
  issuedAt: number;
  policy: {
    policyId: string;
    version: number;
    allowedRecipients: string[];
    limits: { perTx: string; daily: string; maxGasPerOp: string; dailyGasCapWei: string };
    [key: string]: unknown;
  };
  intent: { agentId: string; recipient: string; amount: string; reason?: string; dayBucket: number; callDataHash: string; [key: string]: unknown };
  context: { chainTimestamp: number; spentToday: string; [key: string]: unknown };
  evaluation: { result: string; dispatch: string; trace: RuleTrace[]; [key: string]: unknown };
  riskAssessmentHash?: string;
}

export interface SampleReceipt {
  key: string;
  merchant: string;
  secondsBefore: number;
  risk: RiskRecord;
  passport: Receipt;
}

/** Same wire format as canonicalJson in packages/kit: sorted keys, no whitespace. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const object = value as Record<string, unknown>;
    return `{${Object.keys(object).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(object[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function hashJson(value: unknown): Hex {
  return keccak256(stringToBytes(canonicalJson(value)));
}

function seal(receipt: Receipt): Receipt {
  const { passportHash: _previousSeal, ...body } = receipt;
  return { ...receipt, passportHash: hashJson(body) };
}

export interface ReceiptCheck {
  computedHash: Hex;
  passportHash: boolean;
  policyHash: boolean;
  previousHash: boolean;
}

/**
 * Recomputes the hashes of a receipt in the browser. It does not replay the policy decision; that
 * check belongs to verifyPassport in packages/kit.
 */
export function checkReceipt(receipt: Receipt, expectedPreviousHash: string | null): ReceiptCheck {
  const { passportHash, ...body } = receipt;
  const computedHash = hashJson(body);
  return {
    computedHash,
    passportHash: computedHash === passportHash,
    policyHash: hashJson(receipt.policy) === receipt.policyHash,
    previousHash: receipt.previousHash === expectedPreviousHash,
  };
}

function atTime(receipt: Receipt, at: number): Receipt {
  const day = Math.floor(at / 86_400);
  return {
    ...receipt,
    issuedAt: at,
    intent: { ...receipt.intent, dayBucket: day },
    context: { ...receipt.context, chainTimestamp: at },
    evaluation: {
      ...receipt.evaluation,
      trace: receipt.evaluation.trace.map((rule) => {
        if (rule.id === "session.validity") return { ...rule, observed: String(at) };
        if (rule.id === "bucket.current-day") return { ...rule, expected: String(day), observed: String(day) };
        return rule;
      }),
    },
  };
}

/** Re-dates a sample receipt and its risk record for the demo, then seals it onto the given chain head. */
export function moveReceiptInTime(sample: { risk: unknown; passport: unknown }, seconds: number, previousHash: string | null): { risk: RiskRecord; passport: Receipt } {
  const source = sample.passport as Receipt;
  const original = sample.risk as RiskRecord;
  const risk: RiskRecord = original.restrictionProposal
    ? { ...original, restrictionProposal: { ...original.restrictionProposal, suspendedUntil: original.restrictionProposal.suspendedUntil + seconds } }
    : original;
  return {
    risk,
    passport: seal({ ...atTime(source, source.issuedAt + seconds), previousHash, riskAssessmentHash: hashJson(risk) }),
  };
}

/**
 * Demo only: issues a receipt for a payment to a recipient that is not on the sample allowlist.
 * scripts/generate-samples.ts checks the result against the kit for amounts on both sides of each limit.
 */
export function issueHeldReceipt(template: Receipt, options: {
  sequence: number;
  previousHash: string | null;
  at: number;
  recipient: string;
  amount: string;
  reason: string;
  intentId: string;
}): Receipt {
  const dated = atTime(template, options.at);
  const amount = BigInt(options.amount);
  const word = (value: string) => value.padStart(64, "0");
  const { advisoryRisk: _noAssessment, ...context } = dated.context;
  const { riskAssessmentHash: _noAssessmentHash, ...body } = dated;
  const trace = dated.evaluation.trace
    .filter((rule) => rule.id !== "risk.advisory-assessment")
    .map((rule): RuleTrace => {
      const limit = (withinLimit: boolean, observed: string) => ({ ...rule, observed, status: withinLimit ? "pass" : "approval_required" });
      if (rule.id === "recipient.allowed") return { ...rule, observed: options.recipient };
      if (rule.id === "limit.per-tx") return limit(amount <= BigInt(template.policy.limits.perTx), `${options.amount} base units`);
      if (rule.id === "limit.daily") return limit(amount <= BigInt(template.policy.limits.daily), `0 + ${options.amount} base units`);
      return rule;
    });
  return seal({
    ...body,
    sequence: options.sequence,
    previousHash: options.previousHash,
    intent: {
      ...dated.intent,
      intentId: options.intentId,
      recipient: options.recipient,
      amount: options.amount,
      reason: options.reason,
      callDataHash: keccak256(`0xa9059cbb${word(options.recipient.slice(2))}${word(amount.toString(16))}`),
    },
    context: { ...context, chainTimestamp: options.at } as Receipt["context"],
    evaluation: { ...dated.evaluation, trace },
  });
}

const RULE_NAMES: Record<string, string> = {
  "chain.allowlist": "Network",
  "account.paused": "Wallet not paused",
  "risk.frozen": "Key not frozen",
  "risk.suspension": "Key not suspended",
  "risk.advisory-assessment": "Risk assessment",
  "session.active": "Session key active",
  "session.validity": "Session key in date",
  "bucket.current-day": "Budget day",
  "call.shape": "Plain token transfer",
  "target.allowed": "Token contract",
  "selector.allowed": "Transfer function",
  "recipient.allowed": "Recipient on allowlist",
  "limit.per-tx": "Limit per payment",
  "limit.daily": "Daily limit",
  "gas.per-operation": "Gas per operation",
  "gas.daily-reserve": "Daily gas reserve",
};

export function ruleName(id: string): string {
  return RULE_NAMES[id] ?? id.replace(/[._-]/g, " ");
}

// "Recipient on allowlist" next to a held payment reads as if the rule had passed.
const FAILURE_NAMES: Record<string, string> = {
  "chain.allowlist": "Network not allowed",
  "account.paused": "Wallet is paused",
  "risk.frozen": "Key is frozen",
  "risk.suspension": "Key is suspended",
  "risk.advisory-assessment": "Risk too high",
  "session.active": "Session key not active",
  "session.validity": "Session key out of date",
  "bucket.current-day": "Wrong budget day",
  "call.shape": "Not a plain token transfer",
  "target.allowed": "Token contract not allowed",
  "selector.allowed": "Function not allowed",
  "recipient.allowed": "Recipient not on allowlist",
  "limit.per-tx": "Over the limit per payment",
  "limit.daily": "Over the daily limit",
  "gas.per-operation": "Over the gas limit per operation",
  "gas.daily-reserve": "Over the daily gas reserve",
};

export function failureName(id: string): string {
  return FAILURE_NAMES[id] ?? `${ruleName(id)} failed`;
}

export type DecisionTone = "good" | "warn" | "bad" | "neutral";

export function decisionLabel(decision: string | null | undefined): { text: string; tone: DecisionTone } {
  switch (decision) {
    case "allow": return { text: "Allowed", tone: "good" };
    case "needs_approval": return { text: "Held for owner", tone: "warn" };
    case "deny": return { text: "Blocked", tone: "bad" };
    default: return { text: "Recorded", tone: "neutral" };
  }
}

export function isFailing(rule: RuleTrace): boolean {
  return rule.status !== "pass" && rule.status !== "allow";
}
