import { apiRequest } from "./api";
import type { Receipt, RiskRecord } from "./passport";
import type { Approval, RuleTrace } from "./types";

export interface EventRow {
  id: string;
  seq?: number;
  ts: number;
  kind: string;
  wallet_id?: string;
  agent_id?: string | null;
  target?: string | null;
  amount?: string | null;
  decision?: string | null;
  reason?: string | null;
  trace_json?: string | null;
  passport_hash?: string | null;
  /** Demo workspace only. The API returns the hash and the trace, not the receipt body. */
  passport?: Receipt;
  merchant?: string;
}

export interface EffectiveLimits {
  perTx?: string;
  daily?: string;
  frozen: boolean;
}

export interface EventTrace {
  rules: RuleTrace[];
  risk: RiskRecord | null;
  limits: EffectiveLimits | null;
  recipient: string | null;
  requestId: string | null;
}

const EMPTY_TRACE: EventTrace = { rules: [], risk: null, limits: null, recipient: null, requestId: null };

function readLimits(value: unknown): EffectiveLimits | null {
  // The gateway stores the contract's return tuple; older records use named fields.
  if (Array.isArray(value)) {
    return { perTx: String(value[0] ?? ""), daily: String(value[1] ?? ""), frozen: value[2] === true };
  }
  if (!value || typeof value !== "object") return null;
  const limits = value as Record<string, unknown>;
  return {
    perTx: limits.perTxLimit === undefined ? undefined : String(limits.perTxLimit),
    daily: limits.dailyLimit === undefined ? undefined : String(limits.dailyLimit),
    frozen: limits.frozen === true,
  };
}

export function readTrace(event: EventRow | null | undefined): EventTrace {
  if (!event?.trace_json) return EMPTY_TRACE;
  try {
    const parsed = JSON.parse(event.trace_json) as Record<string, unknown> & { policyEvaluation?: { trace?: RuleTrace[] }; risk?: RiskRecord };
    return {
      rules: Array.isArray(parsed.policyEvaluation?.trace) ? parsed.policyEvaluation.trace : [],
      risk: parsed.risk ?? null,
      limits: readLimits(parsed.effectiveLimits),
      recipient: typeof parsed.recipient === "string" ? parsed.recipient : null,
      requestId: parsed.requestId === undefined ? null : String(parsed.requestId),
    };
  } catch {
    return EMPTY_TRACE;
  }
}

const PAGE_SIZE = 200;
const MAX_PAGES = 10;

/** Reads a wallet's events, newest first. The API pages oldest first, 200 rows at a time. */
export async function fetchWalletEvents(walletId: string): Promise<EventRow[]> {
  const rows: EventRow[] = [];
  let after = 0;
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const response = await apiRequest<{ events?: EventRow[] }>(
      `/events?walletId=${encodeURIComponent(walletId)}${after > 0 ? `&after=${after}` : ""}`,
    );
    const batch = response.events ?? [];
    rows.push(...batch.map((event) => ({ ...event, wallet_id: walletId })));
    const last = batch.at(-1)?.seq;
    if (batch.length < PAGE_SIZE || typeof last !== "number" || last <= after) break;
    after = last;
  }
  return rows.sort((left, right) => right.ts - left.ts || (right.seq ?? 0) - (left.seq ?? 0));
}

/**
 * Finds the gateway decision behind an approval request. The approval row's `target` is the called
 * contract (the token), so the person being paid is only known from this record.
 */
export function decisionForApproval(approval: Approval, events: EventRow[]): EventRow | null {
  const hash = approval.passport_hash
    ?? events.find((event) => event.kind === "ApprovalRequested" && readTrace(event).requestId === String(approval.request_id))?.passport_hash;
  if (!hash) return null;
  return events.find((event) => event.kind === "gateway_intent" && event.passport_hash === hash) ?? null;
}

const EVENT_NAMES: Record<string, string> = {
  gateway_intent: "Payment proposed",
  approval_approved: "Owner approved",
  approval_denied: "Owner denied",
  CallExecuted: "Payment executed on chain",
  ApprovalRequested: "Approval requested on chain",
  ApprovalApproved: "Owner approval confirmed on chain",
  ApprovalDenied: "Owner denial confirmed on chain",
  ApprovalExpiredEvent: "Approval request expired",
  KeyAdded: "Session key added",
  KeyRevoked: "Session key revoked",
  PausedStateChanged: "Pause state changed",
  RiskRestrictionApplied: "Risk restriction confirmed on chain",
};

export function eventName(kind: string): string {
  const known = EVENT_NAMES[kind];
  if (known) return known;
  const words = kind.replace(/_/g, " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}
