import { useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiRequest, errorMessage, shortAddress } from "../api";
import type { Agent, Approval, Wallet } from "../types";
import { useAppData } from "../appdata";
import { Alert, Empty, ErrorBlock, Modal, OwnerUserOperationDialog, PageHeader, Panel, Skeleton, StatusBadge, type PreparedCall } from "../ui";
import { formatTimestamp, timeAgo, timeUntil } from "../format";
import { isDemoMode } from "../demo";
import { decisionForApproval, fetchWalletEvents, readTrace, type EventRow } from "../events";
import { Consequences, PaymentSummary, RequestFacts, type PaymentRequest } from "../approval";
import { passportForEvent, usdc } from "../receipt";

type Action = "approve" | "deny" | "whitelist";

/** The request as the API read it from the account contract while preparing the call. */
interface ChainApproval {
  recipient?: string;
  data?: string;
}

interface ApprovalAction {
  action: Action;
  wallet: Wallet;
  call: PreparedCall;
  amount: string | null;
  recipient: string | null;
  listed: PaymentRequest;
  note: string;
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const TRANSFER_CALL = /^0xa9059cbb0{24}([0-9a-fA-F]{40})([0-9a-fA-F]{64})$/;

function decodeTransfer(data: string | undefined): { recipient: string; amount: string } | null {
  const match = TRANSFER_CALL.exec(data ?? "");
  return match ? { recipient: `0x${match[1]}`, amount: BigInt(`0x${match[2]}`).toString() } : null;
}

const ACTION_TITLES: Record<Action, string> = {
  approve: "Approve this payment",
  deny: "Deny this payment",
  whitelist: "Approve and update the allowlist",
};

export function Approvals() {
  const { wallets, walletsLoading, walletsError, refresh } = useAppData();
  const [walletId, setWalletId] = useState("");
  const [approvals, setApprovals] = useState<Approval[] | null>(null);
  const [approvalsError, setApprovalsError] = useState("");
  const [events, setEvents] = useState<EventRow[]>([]);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [busy, setBusy] = useState<Action | "">("");
  const [actionError, setActionError] = useState("");
  const [recipient, setRecipient] = useState("");
  const [pendingAction, setPendingAction] = useState<ApprovalAction | null>(null);
  const [demoAction, setDemoAction] = useState<Action | null>(null);
  const [demoNotice, setDemoNotice] = useState("");
  const detailRef = useRef<HTMLDivElement>(null);
  const loadToken = useRef(0);
  const demoMode = isDemoMode();

  useEffect(() => {
    if (!walletId && wallets.length > 0) setWalletId(wallets[0].id);
  }, [wallets, walletId]);

  async function load(wallet: string) {
    const token = ++loadToken.current;
    setApprovalsError("");
    try {
      const [response, rows] = await Promise.all([
        apiRequest<{ approvals: Approval[] }>(`/approvals?walletId=${encodeURIComponent(wallet)}`),
        fetchWalletEvents(wallet).catch(() => [] as EventRow[]),
      ]);
      if (token !== loadToken.current) return;
      setApprovals(Array.isArray(response.approvals) ? response.approvals : []);
      setEvents(rows);
    } catch (error) {
      if (token !== loadToken.current) return;
      setApprovalsError(error instanceof ApiError && error.status === 401 ? "Your session expired. Sign in again." : errorMessage(error));
    }
  }

  useEffect(() => {
    if (!walletId) return;
    setApprovals(null);
    setSelectedId("");
    setActionError("");
    void load(walletId);
  }, [walletId]);

  useEffect(() => {
    apiRequest<{ agents: Agent[] }>("/agents")
      .then((response) => setAgents(Array.isArray(response.agents) ? response.agents : []))
      .catch(() => setAgents([]));
  }, []);

  const pending = useMemo(() => (approvals ?? []).filter((approval) => approval.status === "pending"), [approvals]);
  const decided = useMemo(() => (approvals ?? []).filter((approval) => approval.status !== "pending"), [approvals]);
  const selected = approvals?.find((approval) => approval.id === selectedId) ?? pending[0] ?? decided[0] ?? null;
  const wallet = wallets.find((entry) => entry.id === walletId);
  const agentName = (id: string | null | undefined) => agents.find((entry) => entry.id === id)?.name;

  const decision = selected ? decisionForApproval(selected, events) : null;
  const request: PaymentRequest | null = selected && wallet ? {
    amount: selected.amount,
    recipient: readTrace(decision).recipient,
    merchant: selected.merchant,
    agentName: agentName(selected.agent_id) ?? shortAddress(selected.agent_id),
    walletAddress: wallet.address,
    reason: selected.reason,
    expiresAt: selected.expires_at,
    rules: readTrace(decision).rules,
  } : null;
  const expired = Boolean(selected?.expires_at && selected.expires_at * 1000 < Date.now());
  const isPending = selected?.status === "pending";

  function choose(approval: Approval) {
    setSelectedId(approval.id);
    setActionError("");
    setDemoNotice("");
    setRecipient("");
    // On one-column layouts the detail sits below the list.
    if (window.matchMedia("(max-width: 900px)").matches) {
      requestAnimationFrame(() => detailRef.current?.scrollIntoView({ block: "start" }));
    }
  }

  async function decideInDemo(action: Action) {
    if (!selected || !request) return;
    setBusy(action);
    setActionError("");
    try {
      await apiRequest(`/approvals/${encodeURIComponent(String(selected.request_id))}/${action}`, {
        method: "POST",
        body: JSON.stringify({ walletId }),
      });
      setSelectedId(selected.id);
      setDemoNotice(`Demo only. ${usdc(request.amount)} to ${request.merchant ?? "the recipient"} is marked ${action === "deny" ? "denied" : "approved"} in this browser. Nothing was signed or sent.`);
      await load(walletId);
      refresh();
    } catch (error) {
      setActionError(errorMessage(error));
    } finally {
      setBusy("");
      setDemoAction(null);
    }
  }

  async function prepare(action: Action) {
    if (!selected || !request || !wallet) return;
    if (demoMode) {
      setDemoNotice("");
      setDemoAction(action);
      return;
    }
    const allowRecipient = recipient.trim();
    if (action === "whitelist" && allowRecipient && !ADDRESS.test(allowRecipient)) {
      setActionError("Enter the full recipient address, 0x followed by 40 characters, or leave it empty.");
      return;
    }
    setBusy(action);
    setActionError("");
    try {
      const response = await apiRequest<{ call: PreparedCall; approval?: ChainApproval }>(
        `/approvals/${encodeURIComponent(String(selected.request_id))}/${action}`,
        { method: "POST", body: JSON.stringify({ walletId, ...(action === "whitelist" && allowRecipient ? { recipient: allowRecipient } : {}) }) },
      );
      const transfer = decodeTransfer(response.approval?.data);
      setPendingAction({
        action,
        wallet,
        call: response.call,
        amount: transfer?.amount ?? null,
        recipient: transfer?.recipient ?? null,
        listed: request,
        note: action === "deny"
          ? "Signing closes this request. No funds move."
          : action === "approve"
            ? "Signing sends this payment. It cannot be undone, and the allowlist and limits stay as they are."
            : allowRecipient
              ? `Signing sends this payment and adds ${allowRecipient} to this key's allowlist. Later payments to it that stay within the limits go through without asking you.`
              : "Signing sends this payment and allows this key to make the same kind of token call. No recipient is added to the allowlist.",
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) setActionError("Your session expired. Sign in again.");
      else if (error instanceof ApiError && error.status === 409) setActionError("This request is no longer pending on chain. Refresh to see its current state.");
      else setActionError(errorMessage(error));
    } finally {
      setBusy("");
    }
  }

  const mismatch = pendingAction !== null && (
    (pendingAction.amount !== null && pendingAction.amount !== pendingAction.listed.amount)
    || (pendingAction.recipient !== null && pendingAction.listed.recipient !== null && pendingAction.recipient.toLowerCase() !== pendingAction.listed.recipient.toLowerCase())
  );

  const listItem = (approval: Approval) => {
    const to = approval.merchant ?? shortAddress(readTrace(decisionForApproval(approval, events)).recipient);
    return (
      <li key={approval.id}>
        <button type="button" className="queue-item" aria-current={selected?.id === approval.id ? "true" : undefined} onClick={() => choose(approval)}>
          <span><strong className="num">{usdc(approval.amount)}</strong><small>{to === "—" ? `Request ${approval.request_id}` : `to ${to}`}</small></span>
          <span>
            {approval.status === "pending"
              ? <small className="num">{approval.expires_at ? timeUntil(approval.expires_at) : "No expiry"}</small>
              : <><StatusBadge status={approval.status} /><small className="num">{timeAgo(approval.decided_at ?? approval.created_at)}</small></>}
          </span>
        </button>
      </li>
    );
  };

  return (
    <div className="page">
      <PageHeader
        title="Approvals"
        description={approvals === null ? "Payments your policy held for you." : pending.length === 0 ? "Nothing is waiting for you." : `${pending.length} ${pending.length === 1 ? "payment is" : "payments are"} waiting for your decision.`}
        actions={<>
          {wallets.length > 1 && (
            <label className="inline-select">
              <span>Wallet</span>
              <select value={walletId} onChange={(event) => setWalletId(event.target.value)}>
                {wallets.map((entry) => <option key={entry.id} value={entry.id}>{shortAddress(entry.address)}</option>)}
              </select>
            </label>
          )}
          <button className="button button-secondary" type="button" onClick={() => { refresh(); if (walletId) void load(walletId); }}>Refresh</button>
        </>}
      />

      {walletsError && <ErrorBlock error={new Error(walletsError)} retry={refresh} />}
      {approvalsError && <ErrorBlock error={new Error(approvalsError)} retry={walletId ? () => void load(walletId) : undefined} />}

      {wallets.length === 0 && !walletsLoading && !walletsError && (
        <Panel><Empty title="No wallets yet">Requests appear here once a wallet and an agent are set up.</Empty></Panel>
      )}
      {(walletsLoading || walletId) && approvals === null && !approvalsError && <Panel><Skeleton rows={4} /></Panel>}
      {approvals !== null && approvals.length === 0 && (
        <Panel><Empty title="Nothing to decide">Agents only ask when a payment falls outside the policy you set, such as a new recipient or an amount over a limit.</Empty></Panel>
      )}

      {selected && request && (
        <div className="approval-layout">
          <nav className="queue" aria-label="Approval requests">
            <h2>Waiting for you</h2>
            {pending.length > 0 ? <ul>{pending.map(listItem)}</ul> : <p className="muted">Nothing is waiting.</p>}
            {decided.length > 0 && <><h2>Decided</h2><ul>{decided.map(listItem)}</ul></>}
          </nav>

          <div className="approval-detail" ref={detailRef}>
            <Panel className="request">
              {demoNotice && <Alert kind="success">{demoNotice}</Alert>}
              <RequestFacts request={request} />
              {isPending ? (
                <>
                  <Consequences request={request} simulated={demoMode} />
                  {expired && <Alert kind="warning">This request has expired. The contract will reject an approval; you can still deny it to clear it from the queue.</Alert>}
                  {actionError && <Alert>{actionError}</Alert>}
                  <div className="request-actions">
                    <button className="button button-primary button-large" type="button" disabled={busy !== "" || expired} onClick={() => void prepare("approve")}>
                      {busy === "approve" ? "Preparing…" : `Approve ${usdc(request.amount)}`}
                    </button>
                    <button className="button button-danger button-large" type="button" disabled={busy !== ""} onClick={() => void prepare("deny")}>
                      {busy === "deny" ? "Preparing…" : "Deny"}
                    </button>
                    <span className="muted small">{demoMode ? "Demo: neither button signs or sends anything." : "Next, you review the exact call and sign in your own wallet."}</span>
                  </div>
                  {!demoMode && (
                    <details className="allow-recipient">
                      <summary>Approve and stop asking about this recipient</summary>
                      <p className="muted">Pays now and lets this agent pay the address below again, within the same limits, without asking you.</p>
                      <label>
                        Address to add to the allowlist
                        <input value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder="0x…" spellCheck={false} autoComplete="off" aria-describedby="allow-help" />
                      </label>
                      <p className="field-help" id="allow-help">Left empty, the payment is approved and the token call is allowed, but no recipient is added.</p>
                      {recipient.trim() !== "" && request.recipient && recipient.trim().toLowerCase() !== request.recipient.toLowerCase() && (
                        <Alert kind="warning">This is not the recipient of the current request.</Alert>
                      )}
                      <div className="row-actions">
                        {request.recipient && <button className="button button-secondary" type="button" onClick={() => setRecipient(request.recipient ?? "")}>Use this request's recipient</button>}
                        <button className="button button-secondary" type="button" disabled={busy !== "" || expired} onClick={() => void prepare("whitelist")}>{busy === "whitelist" ? "Preparing…" : "Approve and update allowlist"}</button>
                      </div>
                    </details>
                  )}
                </>
              ) : (
                <dl className="kv">
                  <div><dt>Decision</dt><dd><StatusBadge status={selected.status} /></dd></div>
                  <div><dt>Decided</dt><dd className="num">{selected.decided_at ? formatTimestamp(selected.decided_at) : "—"}</dd></div>
                  <div><dt>Transaction</dt><dd>{selected.decision_tx ? <code className="break-all">{selected.decision_tx}</code> : demoMode ? "None. Demo decisions stay in this browser." : "Not recorded"}</dd></div>
                </dl>
              )}
            </Panel>
            {decision
              ? passportForEvent(decision, events, request.agentName, demoMode)
              : <Panel><h2>Decision Passport</h2><p className="muted">No matching receipt is in the loaded records for request {String(selected.request_id)}.</p></Panel>}
          </div>
        </div>
      )}

      <Modal open={demoAction !== null} onClose={() => { if (busy === "") setDemoAction(null); }} title={demoAction ? ACTION_TITLES[demoAction] : ""}>
        {demoAction && request && (
          <div className="dialog-stack">
            <PaymentSummary amount={request.amount} recipient={request.recipient} merchant={request.merchant} note="Sample request. The address is not a real recipient." />
            <p>{demoAction === "deny" ? "The demo closes this request. No funds move." : "In a live wallet, this is where you would check the call and sign it in your own wallet. The demo only records your choice in this browser."}</p>
            <div className="row-actions">
              <button className={`button ${demoAction === "deny" ? "button-danger" : "button-primary"}`} type="button" disabled={busy !== ""} onClick={() => void decideInDemo(demoAction)}>
                {demoAction === "deny" ? "Simulate denial" : "Simulate approval"}
              </button>
              <button className="button button-secondary" type="button" onClick={() => setDemoAction(null)}>Keep waiting</button>
            </div>
          </div>
        )}
      </Modal>

      <OwnerUserOperationDialog
        open={pendingAction !== null}
        onClose={() => { setPendingAction(null); refresh(); if (walletId) void load(walletId); }}
        walletId={pendingAction?.wallet.id ?? walletId}
        ownerAddress={pendingAction?.wallet.owner_address ?? pendingAction?.wallet.ownerAddress ?? ""}
        call={pendingAction?.call ?? null}
        title={pendingAction ? ACTION_TITLES[pendingAction.action] : "Owner signature required"}
        summary={pendingAction && (
          <>
            <PaymentSummary amount={pendingAction.amount} recipient={pendingAction.recipient} note="Decoded from the request stored in the account contract." />
            {mismatch && <Alert>The amount or recipient on chain differs from the request you were viewing. Do not sign unless you can explain the difference.</Alert>}
          </>
        )}
        contextNote={pendingAction ? `${pendingAction.note} The request stays pending here until the operation's receipt is verified.` : undefined}
      />
    </div>
  );
}
