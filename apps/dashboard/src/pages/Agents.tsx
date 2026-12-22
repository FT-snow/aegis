import { useEffect, useMemo, useState, type FormEvent } from "react";
import { Check } from "lucide-react";
import { ApiError, apiRequest, errorMessage, shortAddress } from "../api";
import type { Agent } from "../types";
import { useAppData } from "../appdata";
import { Alert, CopyButton, Empty, ErrorBlock, Loading, Modal, OwnerUserOperationDialog, PageHeader, Panel, Skeleton, StatusBadge, type PreparedCall } from "../ui";
import { fetchWalletEvents, type EventRow } from "../events";
import { PolicyLimits } from "../policy";
import { DecisionLog } from "../receipt";
import { Link } from "../router";
import { formatTimestamp, randomHexCredential, truncateMiddle } from "../format";
import { isDemoMode } from "../demo";

interface CreateAgentBody {
  walletId: string;
  name: string;
  sessionKeyAddress: string;
  authorizationTxHash: string;
  profile: "scripted-safe" | "scripted-adaptive";
  agentCredential: string;
}

const AGENT_ENROLLMENT_HINTS: Record<string, string> = {
  AEGIS_ACCOUNT_NOT_DEPLOYED: "Deploy the selected smart wallet on Base Sepolia before enrolling an agent.",
  SESSION_KEY_NOT_ACTIVE: "This session key is not active on the selected wallet. The owner must authorize it on-chain first.",
  SESSION_KEY_AUTHORIZATION_FAILED: "The authorization transaction did not succeed. Check the transaction on BaseScan and try again with a successful KeyAdded transaction.",
  SESSION_KEY_AUTHORIZATION_NOT_FINAL: "The authorization is not confirmed deeply enough yet. Wait for at least five Base Sepolia confirmations, then retry.",
  KEY_ADDED_EVENT_NOT_FOUND: "That transaction does not contain a KeyAdded event for this wallet and session key.",
  ONCHAIN_OWNER_MISMATCH: "The selected wallet's on-chain owner does not match its enrolled owner. Resolve that mismatch before adding an agent.",
};

function agentEnrollmentError(error: unknown): string {
  const message = errorMessage(error);
  return AGENT_ENROLLMENT_HINTS[message] ?? message;
}

function CreateAgentDialog({ open, onClose, onCreated, wallets }: { open: boolean; onClose: () => void; onCreated: () => Promise<void>; wallets: Array<{ id: string; address: string; deployment_status?: string | null }> }) {
  const { refresh } = useAppData();
  const [walletId, setWalletId] = useState("");
  const [name, setName] = useState("");
  const [keyAddress, setKeyAddress] = useState("");
  const [txHash, setTxHash] = useState("");
  const [profile, setProfile] = useState<"scripted-safe" | "scripted-adaptive">("scripted-safe");
  const [credential, setCredential] = useState("");
  const [credentialRevealed, setCredentialRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [issues, setIssues] = useState<string[]>([]);
  const [created, setCreated] = useState<Agent | null>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    if (open && wallets.length > 0 && walletId === "") setWalletId(wallets[0].id);
  }, [open, wallets, walletId]);

  function reset() {
    setWalletId("");
    setName("");
    setKeyAddress("");
    setTxHash("");
    setProfile("scripted-safe");
    setCredential("");
    setCredentialRevealed(false);
    setError("");
    setIssues([]);
    setCreated(null);
    setStep(0);
    setBusy(false);
  }

  function close() {
    onClose();
    if (created) refresh();
    reset();
  }

  const deployableWallets = wallets.filter((wallet) => wallet.deployment_status === "deployed");

  function canContinue() {
    if (step === 0) return name.trim().length > 0;
    if (step === 1) return deployableWallets.some((wallet) => wallet.id === walletId);
    if (step === 2) return /^0x[0-9a-fA-F]{40}$/.test(keyAddress.trim()) && /^0x[0-9a-fA-F]{64}$/.test(txHash.trim());
    return true;
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIssues([]);
    setBusy(true);
    const generated = randomHexCredential(32);
    setCredential(generated);
    try {
      const body: CreateAgentBody = {
        walletId,
        name: name.trim(),
        sessionKeyAddress: keyAddress.trim(),
        authorizationTxHash: txHash.trim(),
        profile,
        agentCredential: generated,
      };
      const response = await apiRequest<{ agent: Agent }>("/agents", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setCreated(response.agent);
      await onCreated();
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 400 && requestError.payload && typeof requestError.payload === "object") {
        const payload = requestError.payload as { issues?: Array<{ path?: string[]; message?: string }>; error?: string };
        if (Array.isArray(payload.issues)) {
          setIssues(payload.issues.map((issue) => `${(issue.path ?? []).join(".")}: ${issue.message ?? "invalid"}`));
        }
        setError(payload.error ?? errorMessage(requestError));
      } else {
        setError(agentEnrollmentError(requestError));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={close} title="Create agent">
      <div className="dialog-stack">
        {created ? (
          <>
            <Alert kind="success">
              Agent enrolled. The API keeps only a peppered HMAC of the credential, never the credential itself.
            </Alert>
            <dl className="kv-ledger">
              <div><dt>Agent ID</dt><dd><code>{created.id}</code> <CopyButton value={created.id} /></dd></div>
              <div><dt>Session key</dt><dd><code className="break-all">{created.session_key_address ?? created.sessionKeyAddress ?? "—"}</code></dd></div>
              <div><dt>Profile</dt><dd>{created.profile}</dd></div>
              <div><dt>Status</dt><dd><StatusBadge status={created.status} /></dd></div>
            </dl>
            <Alert kind="warning">
              This credential is shown once. Copy it into the agent&apos;s environment before you close this window; it cannot be recovered later.
            </Alert>
            <div className="credential-row">
              <code className="break-all">{credentialRevealed ? credential : "•".repeat(24)}</code>
              <div className="row-actions">
                <CopyButton value={credential} label="Copy credential" />
                {!credentialRevealed && <button type="button" className="text-button" onClick={() => setCredentialRevealed(true)}>Reveal</button>}
              </div>
            </div>
          </>
        ) : (
          <>
            <ol className="wizard-steps" aria-label="Agent setup steps">
              {["Identity", "Wallet", "Authorization", "Review"].map((label, index) => (
                <li key={label} aria-current={index === step ? "step" : undefined} className={index === step ? "wizard-step current" : index < step ? "wizard-step complete" : "wizard-step"}>
                  {index < step && <><Check size={14} aria-hidden="true" /><span className="sr-only">Done: </span></>}{label}
                </li>
              ))}
            </ol>
            {error && <Alert>{error}</Alert>}
            {issues.length > 0 && (
              <Alert>
                <ul className="issue-list">
                  {issues.map((issue) => <li key={issue}>{issue}</li>)}
                </ul>
              </Alert>
            )}
            <form className="form-stack" onSubmit={submit}>
              {step === 0 && <>
                <p className="muted">Name the agent and choose how it behaves.</p>
                <label>Agent name<input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} autoFocus required placeholder="Research agent" /></label>
                <label>Execution profile<select value={profile} onChange={(event) => setProfile(event.target.value === "scripted-adaptive" ? "scripted-adaptive" : "scripted-safe")}><option value="scripted-safe">Careful · scripted safe</option><option value="scripted-adaptive">Adaptive · scripted adaptive</option></select><span className="field-help">You cannot choose a model yet.</span></label>
              </>}
                {step === 1 && <>
                  <p className="muted">Choose a deployed Base Sepolia smart wallet. Each agent is attached to one wallet.</p>
                  {deployableWallets.length === 0 ? (
                    <Alert kind="info">
                      No deployed wallet is available. Create and deploy one on Base Sepolia before enrolling an agent. <Link to="/wallets" className="text-button">Open Wallets</Link>
                    </Alert>
                  ) : (
                    <label>Smart wallet<select value={walletId} onChange={(event) => setWalletId(event.target.value)} required>{deployableWallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{truncateMiddle(wallet.address, 10, 8)}</option>)}</select></label>
                  )}
                {walletId && deployableWallets.find((wallet) => wallet.id === walletId) && <div className="wizard-summary"><span>Network</span><strong>Base Sepolia · 84532</strong><code>{deployableWallets.find((wallet) => wallet.id === walletId)?.address}</code></div>}
              </>}
              {step === 2 && <>
                <p className="muted">The session public key must already be authorized by the wallet owner. Never paste a private key here.</p>
                <Alert kind="info">This step verifies an existing owner-authorized <code>KeyAdded</code> transaction; it does not create or authorize a session key. The API still requires the wallet to be deployed, the key to be active, and the transaction to have at least five confirmations.</Alert>
                <label>Session public address<input value={keyAddress} onChange={(event) => setKeyAddress(event.target.value)} placeholder="0x…" pattern="^0x[0-9a-fA-F]{40}$" spellCheck={false} autoComplete="off" required /></label>
                <label>Confirmed KeyAdded transaction<input value={txHash} onChange={(event) => setTxHash(event.target.value)} placeholder="0x…" pattern="^0x[0-9a-fA-F]{64}$" spellCheck={false} autoComplete="off" required /><span className="field-help">The API verifies the on-chain authorization event and confirmation depth before enrollment.</span></label>
              </>}
              {step === 3 && <>
                <p className="muted">Review what will be enrolled. The on-chain key authorization must already be confirmed.</p>
                <dl className="kv-ledger wizard-summary-list">
                  <div><dt>Agent</dt><dd>{name || "—"} · {profile}</dd></div>
                  <div><dt>Wallet</dt><dd><code>{deployableWallets.find((wallet) => wallet.id === walletId)?.address ?? "—"}</code></dd></div>
                  <div><dt>Session key</dt><dd><code>{keyAddress || "—"}</code></dd></div>
                  <div><dt>Authorization record</dt><dd><code>{txHash || "—"}</code></dd></div>
                </dl>
                <p className="field-help">Enrollment records the agent after chain verification. Financial limits remain enforced by the wallet&apos;s on-chain policy.</p>
              </>}
              <div className="modal-actions-inline wizard-controls">
                {step > 0 && <button className="button button-secondary" type="button" onClick={() => setStep((current) => current - 1)}>Back</button>}
                {step < 3 ? <button className="button button-primary" type="button" disabled={!canContinue()} onClick={() => setStep((current) => current + 1)}>Continue</button> : <button className="button button-primary" type="submit" disabled={busy || !canContinue()}>{busy ? "Verifying enrollment…" : "Enroll agent"}</button>}
              </div>
            </form>
          </>
        )}
      </div>
    </Modal>
  );
}

export function Agents() {
  const { wallets, walletsLoading, walletsError } = useAppData();
  const demoMode = isDemoMode();
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [agentsError, setAgentsError] = useState("");
  const [createFor, setCreateFor] = useState<string | null>(null);

  async function loadAgents() {
    try {
      const response = await apiRequest<{ agents: Agent[] }>("/agents");
      setAgents(Array.isArray(response.agents) ? response.agents : []);
      setAgentsError("");
    } catch (error) {
      setAgentsError(errorMessage(error));
    }
  }

  useEffect(() => {
    void loadAgents();
  }, []);

  const grouped = useMemo(() => {
    const byWallet = new Map<string, Agent[]>();
    for (const agent of agents ?? []) {
      const key = agent.wallet_id ?? agent.walletId ?? "";
      const list = byWallet.get(key) ?? [];
      list.push(agent);
      byWallet.set(key, list);
    }
    return byWallet;
  }, [agents]);

  return (
    <div className="page">
      <PageHeader
        title="Agents"
        description={demoMode ? "One sample agent. No agent service is connected in the demo." : "Each agent spends from one wallet with its own session key and policy."}
        actions={
          demoMode && wallets[0] ? <Link className="button button-primary" to="/tasks">Assign a task</Link> : <button
            className="button button-primary"
            type="button"
            disabled={wallets.length === 0}
            title={wallets.length === 0 ? "Create a wallet first" : undefined}
            onClick={() => setCreateFor(wallets[0]?.id ?? null)}
          >
            Create agent
          </button>
        }
      />

      {walletsError && <Alert>{walletsError}</Alert>}
      {agentsError && <ErrorBlock error={new Error(agentsError)} retry={() => void loadAgents()} />}
      {agents === null && !agentsError && <Panel><Skeleton rows={3} /></Panel>}

      {agents !== null && agents.length === 0 && !agentsError && (
        <Panel>
          <Empty
            title="No agents enrolled"
            action={wallets.length > 0 ? <button className="button button-primary" type="button" onClick={() => setCreateFor(wallets[0].id)}>Create an agent</button> : <Link to="/wallets" className="button button-primary">Create a wallet first</Link>}
          >
            An agent proposes payments from one of your wallets, inside the policy you set for its key.
          </Empty>
        </Panel>
      )}

      {agents !== null && agents.length > 0 && (
        <div className="page-stack">
          {[...grouped.entries()].map(([walletId, list], index) => {
            const wallet = wallets.find((entry) => entry.id === walletId);
            return (
              <Panel key={walletId || index}>
                <div className="panel-top">
                  <h2>{wallet ? <>Wallet <code title={wallet.address}>{truncateMiddle(wallet.address, 10, 8)}</code></> : <span className="muted">Wallet {shortAddress(walletId)}</span>}</h2>
                  {demoMode ? <Link className="text-button" to="/tasks">Assign a task</Link> : <button className="text-button" type="button" onClick={() => setCreateFor(walletId)}>Create agent</button>}
                </div>
                <div className="table-wrap">
                  <table className="cards">
                    <thead>
                      <tr><th>Name</th><th>Status</th><th>Mode</th><th>Session key</th><th>Stopped</th><th>Added</th></tr>
                    </thead>
                    <tbody>
                      {list.map((agent) => (
                        <tr key={agent.id}>
                          <td data-label="Name"><Link to={`/agents/${encodeURIComponent(agent.id)}`} className="row-link">{agent.name}</Link></td>
                          <td data-label="Status"><StatusBadge status={agent.status} /></td>
                          <td data-label="Mode">{agent.profile === "scripted-safe" ? "Careful" : agent.profile === "scripted-adaptive" ? "Adaptive" : agent.profile}</td>
                          <td data-label="Session key"><code title={agent.session_key_address ?? agent.sessionKeyAddress ?? ""}>{truncateMiddle(agent.session_key_address ?? agent.sessionKeyAddress, 10, 8)}</code></td>
                          <td data-label="Stopped">{agent.died_at ? formatTimestamp(agent.died_at) : "—"}</td>
                          <td data-label="Added" className="num">{agent.created_at ? formatTimestamp(agent.created_at) : "—"}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Panel>
            );
          })}
        </div>
      )}

      {walletsLoading && <Panel><Loading label="Loading wallets" /></Panel>}

      <CreateAgentDialog
        open={!demoMode && createFor !== null}
        onClose={() => setCreateFor(null)}
        onCreated={loadAgents}
        wallets={wallets.map((wallet) => ({ id: wallet.id, address: wallet.address, deployment_status: wallet.deployment_status ?? wallet.deploymentStatus ?? null }))}
      />
    </div>
  );
}

export function AgentDetail({ agentId }: { agentId: string }) {
  const demoMode = isDemoMode();
  const { wallets } = useAppData();
  const [agent, setAgent] = useState<Agent | null>(null);
  const [agentError, setAgentError] = useState("");
  const [agentLoading, setAgentLoading] = useState(true);
  const [policy, setPolicy] = useState<Record<string, unknown> | null>(null);
  const [policyError, setPolicyError] = useState("");
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [eventsError, setEventsError] = useState("");
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeBusy, setRevokeBusy] = useState(false);
  const [revokeError, setRevokeError] = useState("");
  const [revokeCall, setRevokeCall] = useState<PreparedCall | null>(null);

  useEffect(() => {
    let current = true;
    setAgentLoading(true);
    apiRequest<{ agent: Agent }>(`/agents/${encodeURIComponent(agentId)}`)
      .then((response) => {
        if (!current) return;
        setAgent(response.agent);
        const walletId = response.agent.wallet_id ?? response.agent.walletId ?? "";
        const key = response.agent.session_key_address ?? response.agent.sessionKeyAddress ?? "";
        if (walletId && key) {
          apiRequest<Record<string, unknown>>(`/policy?walletId=${encodeURIComponent(walletId)}&keyAddress=${encodeURIComponent(key)}`)
            .then((policyResponse) => { if (current) { setPolicy(policyResponse); setPolicyError(""); } })
            .catch((policyRequestError: unknown) => {
              if (!current) return;
              if (policyRequestError instanceof ApiError && policyRequestError.status === 404) {
                setPolicy(null);
                setPolicyError("No policy is recorded for this session key yet. It appears after the agent's first proposal.");
              } else {
                setPolicyError(errorMessage(policyRequestError));
              }
            });
        }
        if (walletId) {
          fetchWalletEvents(walletId)
            .then((rows) => { if (current) setEvents(rows); })
            .catch((eventsRequestError: unknown) => { if (current) setEventsError(errorMessage(eventsRequestError)); });
        }
      })
      .catch((error: unknown) => { if (current) setAgentError(errorMessage(error)); })
      .finally(() => { if (current) setAgentLoading(false); });
    return () => { current = false; };
  }, [agentId]);

  async function revoke() {
    if (!agent) return;
    const walletId = agent.wallet_id ?? agent.walletId ?? "";
    const wallet = wallets.find((entry) => entry.id === walletId);
    if (!wallet?.owner_address && !wallet?.ownerAddress) {
      setRevokeError("The wallet owner address is unavailable. Refresh the wallet list before preparing revocation.");
      return;
    }
    setRevokeBusy(true);
    setRevokeError("");
    try {
      const response = await apiRequest<{ call: PreparedCall; statusChangesOnlyAfter?: string }>(
        `/agents/${encodeURIComponent(agent.id)}/revoke`,
        { method: "POST", body: "{}" },
      );
      setRevokeCall(response.call);
      setRevokeOpen(true);
    } catch (error) {
      setRevokeError(errorMessage(error));
    } finally {
      setRevokeBusy(false);
    }
  }

  if (agentLoading) return <div className="page"><PageHeader title="Agent" /><Panel><Skeleton rows={5} /></Panel></div>;
  if (agentError || !agent) {
    return (
      <div className="page">
        <PageHeader title="Agent" actions={<Link to="/agents" className="button button-secondary">All agents</Link>} />
        <ErrorBlock error={new Error(agentError || "Agent not found.")} retry={() => window.location.reload()} />
      </div>
    );
  }

  const walletId = agent.wallet_id ?? agent.walletId ?? "";
  const key = agent.session_key_address ?? agent.sessionKeyAddress ?? "";
  const agentEvents = events?.filter((event) => event.agent_id === agentId);

  return (
    <div className="page">
      <PageHeader
        title={agent.name}
        description={<>Agent on wallet <Link to={`/wallets/${encodeURIComponent(walletId)}`} className="inline-link">{shortAddress(agent.wallet_address ?? walletId)}</Link></>}
        actions={<><Link to={`/tasks?agent=${encodeURIComponent(agent.id)}`} className="button button-primary">Assign a task</Link><Link to="/agents" className="button button-secondary">All agents</Link></>}
      />

      <div className="two-column">
        <Panel>
          <div className="panel-top"><h2>What it may spend</h2>{policy && <span className="muted small num">Policy version {String(policy.version ?? "—")}</span>}</div>
          {policyError ? <p className="muted">{policyError}</p> : policy ? <PolicyLimits record={policy} /> : <Skeleton rows={4} />}
        </Panel>

        <Panel>
          <div className="panel-top"><h2>Identity</h2><StatusBadge status={agent.status} /></div>
          <dl className="kv">
            <div><dt>Session key</dt><dd><code title={key}>{truncateMiddle(key, 10, 8)}</code>{key && <CopyButton value={key} />}</dd></div>
            <div><dt>Agent ID</dt><dd><code>{agent.id}</code><CopyButton value={agent.id} /></dd></div>
            <div><dt>Mode</dt><dd>{agent.profile === "scripted-safe" ? "Careful" : agent.profile === "scripted-adaptive" ? "Adaptive" : agent.profile}</dd></div>
            <div><dt>Added</dt><dd className="num">{agent.created_at ? formatTimestamp(agent.created_at) : "—"}</dd></div>
            {agent.died_at && <div><dt>Stopped</dt><dd className="num">{formatTimestamp(agent.died_at)}{agent.death_cause ? `, ${agent.death_cause.replace(/_/g, " ")}` : ""}</dd></div>}
          </dl>
          <div className="danger-row">
            <p className="muted small">{demoMode ? "Revoking needs an owner signature, so it is off in the demo." : "Revoking stops this agent from acting once the owner-signed operation is confirmed."}</p>
            <button className="button button-danger" type="button" disabled={demoMode || revokeBusy || agent.status !== "active"} onClick={() => void revoke()}>
              {revokeBusy ? "Preparing…" : agent.status === "active" ? "Revoke session key" : "Key not active"}
            </button>
          </div>
          {revokeError && <Alert>{revokeError}</Alert>}
        </Panel>
      </div>

      <Panel>
        <div className="panel-top"><h2>Decisions and activity</h2><span className="muted small">Newest first</span></div>
        {eventsError && <ErrorBlock error={new Error(eventsError)} />}
        {!events && !eventsError && <Skeleton rows={4} />}
        {agentEvents?.length === 0 && <Empty title="No activity yet">A receipt is added each time this agent proposes a payment.</Empty>}
        {events && agentEvents && agentEvents.length > 0 && (
          <DecisionLog events={agentEvents} chainOf={events} limit={10} expandable agentName={() => agent.name} sample={demoMode} />
        )}
      </Panel>

      <OwnerUserOperationDialog
        open={revokeOpen}
        onClose={() => { setRevokeOpen(false); setRevokeError(""); }}
        walletId={agent?.wallet_id ?? agent?.walletId ?? ""}
        ownerAddress={wallets.find((entry) => entry.id === (agent?.wallet_id ?? agent?.walletId))?.owner_address ??
          wallets.find((entry) => entry.id === (agent?.wallet_id ?? agent?.walletId))?.ownerAddress ?? ""}
        call={revokeCall}
        title="Revoke session key"
        contextNote="Revocation takes effect only after the confirmed KeyRevoked event. Until then the key can still sign user operations."
      />
    </div>
  );
}
