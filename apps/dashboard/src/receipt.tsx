import { useId, useMemo, useState, type ReactNode } from "react";
import { formatAtomic, shortAddress } from "./api";
import { eventName, readTrace, type EventRow } from "./events";
import { formatTimestamp, timeAgo } from "./format";
import { Check, X } from "lucide-react";
import { checkReceipt, decisionLabel, failureName, isFailing, ruleName, type Receipt } from "./passport";
import type { RuleTrace } from "./types";
import { StatusBadge } from "./ui";

export function usdc(amount: string | null | undefined): string {
  return `${formatAtomic(amount)} USDC`;
}

/** Turns the evaluator's machine wording into something a person can compare at a glance. */
function readable(rule: RuleTrace): { expected: string; observed: string } {
  const amounts = (text: string) => text
    .replace(/(\d+) effective base units/, (_match, value: string) => usdc(value))
    .replace(/(\d+)(?: \+ (\d+))? base units/, (_match, first: string, second?: string) =>
      second ? `${formatAtomic(first)} + ${usdc(second)}` : usdc(first));
  switch (rule.id) {
    case "limit.per-tx":
    case "limit.daily":
      return { expected: amounts(rule.expected), observed: amounts(rule.observed) };
    case "recipient.allowed":
    case "target.allowed":
      return { expected: "On this key's allowlist", observed: shortAddress(rule.observed) };
    case "session.validity":
      return { expected: rule.expected.startsWith("0 ≤") && rule.expected.endsWith("∞") ? "No expiry set" : rule.expected, observed: formatTimestamp(Number(rule.observed)) };
    case "call.shape":
      return { expected: "Transfer of the configured token", observed: rule.status === "pass" ? "Transfer of the configured token" : rule.observed };
    case "chain.allowlist":
      return { expected: rule.expected.replace(/^chainId ∈ \[(.*)\]$/, "Chain $1"), observed: `Chain ${rule.observed}` };
    case "bucket.current-day":
      return { expected: `Day ${rule.expected}`, observed: `Day ${rule.observed}` };
    case "risk.frozen":
      return { expected: "Not frozen", observed: sentence(rule.observed) };
    case "risk.suspension":
      return { expected: "Not suspended", observed: sentence(rule.observed) };
    case "risk.advisory-assessment":
      return { expected: "Low or moderate", observed: sentence(rule.observed) };
    default:
      return { expected: sentence(rule.expected), observed: sentence(rule.observed) };
  }
}

function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function ruleOutcome(rule: RuleTrace): { text: string; tone: string } {
  if (!isFailing(rule)) return { text: "Pass", tone: "good" };
  return rule.status === "blocked" ? { text: "Blocks", tone: "bad" } : { text: "Needs owner", tone: "warn" };
}

export function RuleTable({ rules }: { rules: RuleTrace[] }) {
  const ordered = [...rules.filter(isFailing), ...rules.filter((rule) => !isFailing(rule))];
  return (
    <div className="table-wrap">
      <table className="cards">
        <thead><tr><th>Rule</th><th>Policy requires</th><th>This payment</th><th>Result</th></tr></thead>
        <tbody>
          {ordered.map((rule) => {
            const text = readable(rule);
            const outcome = ruleOutcome(rule);
            return (
              <tr key={rule.id} title={rule.explanation}>
                <td data-label="Rule"><strong>{ruleName(rule.id)}</strong></td>
                <td data-label="Policy requires">{text.expected}</td>
                <td data-label="This payment" className="num">{text.observed}</td>
                <td data-label="Result"><span className={`badge badge-${outcome.tone}`}>{outcome.text}</span></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

export function FailingRules({ rules }: { rules: RuleTrace[] }) {
  const failing = rules.filter(isFailing);
  if (rules.length === 0) return null;
  const passed = rules.length - failing.length;
  return (
    <ul className="rule-reasons">
      {failing.map((rule) => {
        const text = readable(rule);
        return (
          <li key={rule.id} data-tone={ruleOutcome(rule).tone}>
            <strong>{failureName(rule.id)}</strong>
            <span>{rule.id === "recipient.allowed" ? text.observed : `${text.observed}, policy requires ${text.expected.charAt(0).toLowerCase()}${text.expected.slice(1)}`}</span>
          </li>
        );
      })}
      <li data-tone="good"><strong>{failing.length === 0 ? `All ${passed} rules passed` : `${passed} other ${passed === 1 ? "rule" : "rules"} passed`}</strong></li>
    </ul>
  );
}

function CheckLine({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <li data-ok={ok}>{ok ? <Check size={16} aria-hidden="true" /> : <X size={16} aria-hidden="true" />}<span><span className="sr-only">{ok ? "Passed: " : "Failed: "}</span>{children}</span></li>;
}

export interface PassportProps {
  decision: string | null | undefined;
  amount: string | null | undefined;
  recipient: string | null | undefined;
  merchant?: string;
  agentName?: string;
  reason?: string | null;
  issuedAt: number;
  rules: RuleTrace[];
  hash: string | null | undefined;
  /** The full body, when available. Only then can the seal be recomputed here. */
  receipt?: Receipt;
  expectedPreviousHash?: string | null;
  sample?: boolean;
  /** Lets the reader change the amount and watch the seal break. */
  tamper?: boolean;
  headingLevel?: 2 | 3 | 4;
}

/** The Decision Passport: the one light object on a dark screen. */
export function PassportCard(props: PassportProps) {
  const { receipt, rules, tamper = false, headingLevel = 3 } = props;
  const Heading = `h${headingLevel}` as "h2" | "h3" | "h4";
  const inputId = useId();
  const original = formatAtomic(props.amount);
  const [draft, setDraft] = useState(original);
  // Unparseable input still counts as an edit: it is hashed exactly as typed.
  const [whole, fraction = ""] = draft.trim().split(".");
  const amount = /^\d+$/.test(whole) && /^\d{0,6}$/.test(fraction) ? BigInt(`${whole}${fraction.padEnd(6, "0")}`).toString() : draft;
  const edited = tamper && amount !== props.amount;
  const shown = useMemo(
    () => receipt && edited ? { ...receipt, intent: { ...receipt.intent, amount } } : receipt,
    [receipt, edited, amount],
  );
  const check = useMemo(() => shown ? checkReceipt(shown, props.expectedPreviousHash ?? null) : null, [shown, props.expectedPreviousHash]);
  const label = decisionLabel(props.decision);
  const intact = check ? check.passportHash && check.policyHash && check.previousHash : null;

  return (
    <article className={`passport${intact === false ? " passport-broken" : ""}`}>
      <header className="passport-head">
        <Heading>Decision Passport{receipt ? ` no. ${receipt.sequence}` : ""}</Heading>
        {props.sample && <span className="passport-sample">Sample data</span>}
      </header>

      <div className="passport-verdict">
        <div>
          {tamper ? (
            <>
              <label className="passport-edit" htmlFor={inputId}>Try to change the amount</label>
              <span className="passport-amount passport-amount-edit">
                <input id={inputId} inputMode="decimal" autoComplete="off" maxLength={9} value={draft} size={Math.max(draft.length, 3)} onChange={(event) => setDraft(event.target.value)} />
                <span>USDC</span>
              </span>
            </>
          ) : <p className="passport-amount num">{usdc(props.amount)}</p>}
          <p className="passport-to">to {props.merchant ? <><strong>{props.merchant}</strong> <code title={props.recipient ?? undefined}>{shortAddress(props.recipient)}</code></> : <code>{props.recipient ?? "recipient not recorded"}</code>}</p>
        </div>
        <span className="passport-stamp" data-tone={intact === false ? "bad" : label.tone}>{intact === false ? "Seal broken" : label.text}</span>
      </div>

      <dl className="passport-facts">
        {props.agentName && <div><dt>Asked by</dt><dd>{props.agentName}</dd></div>}
        <div><dt>Issued</dt><dd className="num">{formatTimestamp(props.issuedAt)}</dd></div>
        {props.reason && <div className="passport-wide"><dt>Agent's stated reason</dt><dd>{props.reason}</dd></div>}
      </dl>

      <FailingRules rules={rules} />

      <footer className="passport-seal">
        {receipt && <p><span>Seal of the receipt before</span><code>{receipt.previousHash ?? "None. This is the first receipt."}</code></p>}
        <p><span>{edited ? "Seal of the edited receipt" : "This receipt's seal"}</span><code aria-live={tamper ? "polite" : undefined}>{edited ? check?.computedHash : props.hash ?? "Not recorded"}</code></p>
        {check ? (
          <ul className="passport-checks">
            <CheckLine ok={check.passportHash}>{check.passportHash ? "Contents match the seal" : "Contents no longer match the seal"}</CheckLine>
            <CheckLine ok={check.policyHash}>Policy snapshot intact</CheckLine>
            <CheckLine ok={check.previousHash}>{receipt?.sequence === 1 ? "Starts the chain" : `Linked to no. ${(receipt?.sequence ?? 1) - 1}`}</CheckLine>
          </ul>
        ) : <p className="passport-note">The API returned this receipt's hash and rule results, not its full body, so the seal cannot be recomputed here.</p>}
        {check && <p className="passport-note">{edited
          ? <>Changing one figure changes the whole seal. <button type="button" className="passport-reset" onClick={() => setDraft(original)}>Restore {original} USDC</button></>
          : "Recomputed just now in this browser with keccak-256."}</p>}
      </footer>
    </article>
  );
}

function passportForEvent(event: EventRow, events: EventRow[], agentName: string | undefined, sample: boolean) {
  const { rules, recipient } = readTrace(event);
  const receipt = event.passport;
  const previous = receipt && receipt.sequence > 1
    ? events.find((item) => item.passport?.sequence === receipt.sequence - 1)?.passport_hash ?? ""
    : null;
  return (
    <PassportCard
      decision={event.decision} amount={event.amount} recipient={recipient} merchant={event.merchant} agentName={agentName}
      reason={event.reason} issuedAt={event.ts} rules={rules} hash={event.passport_hash} receipt={receipt}
      expectedPreviousHash={previous} sample={sample} headingLevel={4}
    />
  );
}

export { passportForEvent };

/** Decisions as linked receipts, newest first. Expandable rows open the full passport and every rule. */
export function DecisionLog({ events, limit, agentName, sample, expandable = false, chainOf }: {
  events: EventRow[];
  limit: number;
  agentName: (id: string | null | undefined) => string | undefined;
  sample: boolean;
  expandable?: boolean;
  /** All loaded events, used to check links between receipts when `events` is filtered. */
  chainOf?: EventRow[];
}) {
  const [openId, setOpenId] = useState("");
  const [count, setCount] = useState(limit);
  const baseId = useId();
  return (
    <>
      <ol className="decision-log">
        {events.slice(0, count).map((event) => {
          const { rules, risk, limits, recipient } = readTrace(event);
          const label = decisionLabel(event.decision);
          const isDecision = event.kind === "gateway_intent";
          const failing = rules.filter(isFailing);
          const open = openId === event.id;
          const panelId = `${baseId}-${event.id}`;
          const summary = (
            <>
              <span className="decision-main">
                <strong>{isDecision && event.amount ? <><span className="num">{usdc(event.amount)}</span> to {event.merchant ?? shortAddress(recipient)}</> : eventName(event.kind)}</strong>
                <small>
                  {isDecision
                    ? failing.length > 0 ? failing.map((rule) => failureName(rule.id)).join(", ") : rules.length > 0 ? `All ${rules.length} rules passed` : "No rule trace recorded"
                    : event.reason && event.reason !== event.kind ? event.reason : event.amount && event.amount !== "0" ? usdc(event.amount) : agentName(event.agent_id) ?? "Wallet event"}
                </small>
              </span>
              <span className="decision-side">
                {event.decision && isDecision && <span className={`badge badge-${label.tone}`}>{label.text}</span>}
                <small className="num" title={formatTimestamp(event.ts)}>{timeAgo(event.ts)}</small>
              </span>
            </>
          );
          return (
            <li key={event.id} className="decision-row" data-tone={isDecision ? label.tone : "neutral"}>
              {expandable && isDecision
                ? <button type="button" className="decision-summary" aria-expanded={open} aria-controls={panelId} onClick={() => setOpenId(open ? "" : event.id)}>{summary}</button>
                : <div className="decision-summary">{summary}</div>}
              {expandable && isDecision && open && (
                <div id={panelId} className="decision-detail">
                  {passportForEvent(event, chainOf ?? events, agentName(event.agent_id), sample)}
                  <div className="decision-evidence">
                    {rules.length > 0 && <RuleTable rules={rules} />}
                    <dl className="kv">
                      <div><dt>Risk score (advisory)</dt><dd className="num">{risk?.score !== undefined ? `${risk.score} of 100, ${risk.level ?? "level not recorded"}` : "No assessment attached"}</dd></div>
                      {risk?.factors?.map((factor) => <div key={factor.id}><dt>+{factor.points} points</dt><dd>{factor.evidence}</dd></div>)}
                      <div>
                        <dt>Proposed restriction</dt>
                        <dd>{risk?.restrictionProposal
                          ? <>{usdc(risk.restrictionProposal.perTxLimit)} per payment, {usdc(risk.restrictionProposal.dailyLimit)} per day{risk.restrictionProposal.freezeAgent ? ", freeze the key" : ""}{risk.restrictionProposal.suspendedUntil > 0 ? `, suspend until ${formatTimestamp(risk.restrictionProposal.suspendedUntil)}` : ""}. <StatusBadge status="proposal_only" /></>
                          : "None"}</dd>
                      </div>
                      {limits && <div><dt>Limits in force</dt><dd className="num">{limits.perTx ? `${usdc(limits.perTx)} per payment` : "Policy limits"}{limits.daily ? `, ${usdc(limits.daily)} per day` : ""}{limits.frozen ? ". Key frozen" : ""}</dd></div>}
                    </dl>
                    <details><summary>Raw trace JSON</summary><pre className="json-block" tabIndex={0}>{event.trace_json}</pre></details>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ol>
      {expandable && events.length > count && (
        <button type="button" className="button button-secondary" onClick={() => setCount(count + limit)}>Show more ({events.length - count} left)</button>
      )}
    </>
  );
}
