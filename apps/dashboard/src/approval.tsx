import type { ReactNode } from "react";
import { shortAddress } from "./api";
import { formatTimestamp, timeUntil } from "./format";
import { FailingRules, usdc } from "./receipt";
import type { RuleTrace } from "./types";

export interface PaymentRequest {
  amount: string;
  recipient: string | null;
  merchant?: string;
  agentName: string;
  walletAddress: string;
  reason: string;
  expiresAt?: number;
  rules: RuleTrace[];
}

/** Amount, recipient, reason: the facts an owner must read before deciding. */
export function RequestFacts({ request, headingLevel = 2 }: { request: PaymentRequest; headingLevel?: 2 | 3 }) {
  const Heading = `h${headingLevel}` as "h2" | "h3";
  return (
    <>
      <Heading className="request-amount num">Pay {usdc(request.amount)}</Heading>
      <dl className="request-facts">
        <div>
          <dt>To</dt>
          <dd>
            {request.merchant && <strong>{request.merchant}</strong>}
            {request.recipient
              ? <code className="full-address">{request.recipient}</code>
              : <span className="text-warn">The recipient is not in the loaded records. It is read from the chain and shown before you sign.</span>}
          </dd>
        </div>
        <div><dt>From</dt><dd><span>Wallet <code title={request.walletAddress}>{shortAddress(request.walletAddress)}</code>, asked by {request.agentName}</span></dd></div>
        <div><dt>Agent's reason</dt><dd>{request.reason || "The agent gave no reason."}</dd></div>
        {request.expiresAt !== undefined && <div><dt>Expires</dt><dd className="num">{formatTimestamp(request.expiresAt)} ({timeUntil(request.expiresAt)})</dd></div>}
        {request.rules.length > 0 && <div><dt>Why it was held</dt><dd><FailingRules rules={request.rules} /></dd></div>}
      </dl>
    </>
  );
}

export function Consequences({ request, simulated }: { request: PaymentRequest; simulated: boolean }) {
  const payee = request.merchant ?? (request.recipient ? shortAddress(request.recipient) : "the recipient");
  return (
    <div className="consequences">
      <div data-tone="good">
        <h3>If you approve</h3>
        <p>{simulated
          ? <>The demo marks this request approved. In a live wallet, <strong>{usdc(request.amount)}</strong> would leave the wallet for {payee}, and that cannot be undone.</>
          : <><strong>{usdc(request.amount)}</strong> of test funds leaves this wallet for {payee} once your signed operation is included. It cannot be undone.</>}</p>
        <p>This is a single exception. The allowlist and limits stay as they are.</p>
      </div>
      <div data-tone="bad">
        <h3>If you deny</h3>
        <p>No funds move and this request closes for good. The agent would have to ask again.</p>
      </div>
    </div>
  );
}

export function PaymentSummary({ amount, recipient, merchant, note }: { amount: string | null; recipient: string | null; merchant?: string; note: ReactNode }) {
  return (
    <div className="payment-summary">
      <p className="request-amount num">{amount ? usdc(amount) : "Amount could not be decoded"}</p>
      <p>to {merchant && <strong>{merchant} </strong>}<code className="full-address">{recipient ?? "an address that could not be read"}</code></p>
      <p className="muted small">{note}</p>
    </div>
  );
}
