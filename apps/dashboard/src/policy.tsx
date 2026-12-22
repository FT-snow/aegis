import { useMemo } from "react";
import { formatAtomic } from "./api";
import { explorerTxUrl, truncateMiddle } from "./format";
import { CopyButton } from "./ui";

interface PolicyBody {
  allowedRecipients?: string[];
  limits?: { perTx?: string; daily?: string };
  approvals?: { enabled?: boolean; maxPending?: number };
}

/** A session key's policy as the numbers an owner cares about, with the raw record one click away. */
export function PolicyLimits({ record }: { record: Record<string, unknown> }) {
  const policy = useMemo(() => (record.policy && typeof record.policy === "object" ? record.policy : {}) as PolicyBody, [record]);
  const hash = typeof record.policyHash === "string" ? record.policyHash : "";
  const txUrl = explorerTxUrl(typeof record.txHash === "string" ? record.txHash : null);
  const recipients = policy.allowedRecipients ?? [];
  return (
    <>
      <dl className="limit-figures">
        <div><dt>Per payment</dt><dd className="num">{policy.limits?.perTx ? <>{formatAtomic(policy.limits.perTx)} <small>USDC</small></> : "—"}</dd></div>
        <div><dt>Per day</dt><dd className="num">{policy.limits?.daily ? <>{formatAtomic(policy.limits.daily)} <small>USDC</small></> : "—"}</dd></div>
      </dl>
      <dl className="kv">
        <div>
          <dt>Pays without asking</dt>
          <dd>{recipients.length === 0 ? "No one. Every recipient needs your approval." : <span>{recipients.slice(0, 4).map((address, index) => <span key={address}>{index > 0 && ", "}<code title={address}>{truncateMiddle(address, 6, 4)}</code></span>)}{recipients.length > 4 && ` and ${recipients.length - 4} more`}</span>}</dd>
        </div>
        <div><dt>Outside the policy</dt><dd>{policy.approvals?.enabled ? `Held for you, up to ${policy.approvals.maxPending ?? "—"} at a time` : "Blocked"}</dd></div>
        <div><dt>Policy hash</dt><dd>{hash ? <><code title={hash}>{truncateMiddle(hash, 10, 8)}</code><CopyButton value={hash} /></> : "—"}{txUrl && <a href={txUrl} target="_blank" rel="noreferrer" className="text-button">Transaction ↗</a>}</dd></div>
      </dl>
      <details><summary>Policy JSON</summary><pre className="json-block" tabIndex={0}>{JSON.stringify(record.policy, null, 2)}</pre></details>
    </>
  );
}
