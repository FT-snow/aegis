import { useEffect, useMemo, useState } from "react";
import { ApiError, apiRequest, errorMessage } from "../api";
import type { Agent, Wallet } from "../types";
import { useAppData } from "../appdata";
import { Alert, Empty, ErrorBlock, OwnerUserOperationDialog, PageHeader, Panel, Skeleton, StatusBadge, type PreparedCall } from "../ui";
import { Link } from "../router";
import { truncateMiddle } from "../format";
import { functionSelector } from "../keccak";
import { isDemoMode } from "../demo";
import { fetchWalletEvents, type EventRow } from "../events";
import { PolicyLimits } from "../policy";
import { DecisionLog } from "../receipt";

interface PolicyRow {
  agent: Agent;
  policy: Record<string, unknown> | null;
  error: string | null;
}

const FILTERS = [["all", "All"], ["needs_approval", "Held"], ["deny", "Blocked"], ["allow", "Allowed"]] as const;

export function Security() {
  const { wallets, walletsLoading, walletsError } = useAppData();
  const demoMode = isDemoMode();
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [agentsError, setAgentsError] = useState("");
  const [policies, setPolicies] = useState<PolicyRow[] | null>(null);
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [eventsError, setEventsError] = useState("");
  const [filter, setFilter] = useState("all");
  const [revokeError, setRevokeError] = useState("");
  const [revokeCall, setRevokeCall] = useState<PreparedCall | null>(null);
  const [revokeWallet, setRevokeWallet] = useState<Wallet | null>(null);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [revokeNote, setRevokeNote] = useState("");
  const [revokeBusyId, setRevokeBusyId] = useState("");
  const [pauseCall, setPauseCall] = useState<PreparedCall | null>(null);
  const [pauseWallet, setPauseWallet] = useState<Wallet | null>(null);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseNote, setPauseNote] = useState("");

  useEffect(() => {
    let current = true;
    apiRequest<{ agents: Agent[] }>("/agents")
      .then((response) => { if (current) setAgents(Array.isArray(response.agents) ? response.agents : []); })
      .catch((error: unknown) => { if (current) setAgentsError(error instanceof Error ? error.message : "Agent list failed"); });
    return () => { current = false; };
  }, []);

  // Policy history: the API returns the latest cached policy per (wallet, key).
  useEffect(() => {
    if (!agents) return;
    let current = true;
    (async () => {
      const rows: PolicyRow[] = [];
      await Promise.allSettled(agents.map(async (agent) => {
        const walletId = agent.wallet_id ?? agent.walletId ?? "";
        const key = agent.session_key_address ?? agent.sessionKeyAddress ?? "";
        if (!walletId || !key) return;
        try {
          const policy = await apiRequest<Record<string, unknown>>(
            `/policy?walletId=${encodeURIComponent(walletId)}&keyAddress=${encodeURIComponent(key)}`,
          );
          rows.push({ agent, policy, error: null });
        } catch (error) {
          rows.push({
            agent, policy: null,
            error: error instanceof ApiError && error.status === 404 ? "No policy is recorded yet. It appears after the agent's first proposal." : errorMessage(error),
          });
        }
      }));
      if (current) setPolicies(rows);
    })();
    return () => { current = false; };
  }, [agents]);

  useEffect(() => {
    if (walletsLoading) return;
    let current = true;
    void Promise.allSettled(wallets.map((wallet) => fetchWalletEvents(wallet.id))).then((results) => {
      if (!current) return;
      const failed = results.find((result) => result.status === "rejected");
      setEvents(results.flatMap((result) => result.status === "fulfilled" ? result.value : []).sort((left, right) => right.ts - left.ts));
      setEventsError(failed ? errorMessage(failed.reason) : "");
    });
    return () => { current = false; };
  }, [wallets, walletsLoading]);

  async function revokeAgent(agent: Agent) {
    setRevokeBusyId(agent.id);
    setRevokeError("");
    try {
      const walletId = agent.wallet_id ?? agent.walletId ?? "";
      const wallet = wallets.find((entry) => entry.id === walletId);
      if (!wallet || !(wallet.owner_address ?? wallet.ownerAddress)) throw new Error("Wallet owner address is unavailable.");
      const response = await apiRequest<{ call: PreparedCall }>(`/agents/${encodeURIComponent(agent.id)}/revoke`, {
        method: "POST",
        body: "{}",
      });
      setRevokeCall(response.call);
      setRevokeWallet(wallet);
      setRevokeNote(`This stops ${agent.name} from proposing or sending payments. The key stays active until the operation is confirmed on chain.`);
      setRevokeOpen(true);
    } catch (error) {
      setRevokeError(`${agent.name}'s key was not revoked: ${errorMessage(error)}`);
    } finally {
      setRevokeBusyId("");
    }
  }

  function buildPauseCalldata(wallet: Wallet, pause: boolean) {
    // pause() and unpause() take no arguments; the account itself is the call target.
    const selector = functionSelector(pause ? "pause()" : "unpause()");
    setPauseCall({ to: wallet.address, value: "0", data: selector });
    setPauseWallet(wallet);
    setPauseNote(
      `${pause ? "Pause" : "Unpause"} wallet ${truncateMiddle(wallet.address, 10, 8)}. ${pause ? "While it is paused, no agent key can act. You can still sign as the owner." : "Agent keys can act again within their policies."}`,
    );
    setPauseOpen(true);
  }

  const decisions = useMemo(() => (events ?? []).filter((event) => event.kind === "gateway_intent"), [events]);
  const visible = filter === "all" ? decisions : decisions.filter((event) => event.decision === filter);
  const agentName = (id: string | null | undefined) => agents?.find((agent) => agent.id === id)?.name;

  return (
    <div className="page">
      <PageHeader title="Security" description="What each agent key may do, how to stop it, and a receipt for every decision." />

      {demoMode && <Alert kind="info">Pausing and revoking need an owner signature, so both are off in the demo.</Alert>}
      {walletsError && <Alert>{walletsError}</Alert>}
      {agentsError && <ErrorBlock error={new Error(agentsError)} />}

      <div className="two-column">
        <Panel>
          <div className="panel-top"><h2>Stop everything</h2></div>
          <p className="muted">Pausing a wallet blocks every agent key on it. You can still act as the owner.</p>
          {wallets.length === 0 && !walletsLoading && <p className="muted">There are no wallets to pause.</p>}
          <ul className="line-list">
            {wallets.map((wallet) => (
              <li key={wallet.id}>
                <code title={wallet.address}>{truncateMiddle(wallet.address, 8, 6)}</code>
                <span className="row-actions">
                  <button className="button button-danger" type="button" disabled={demoMode} onClick={() => buildPauseCalldata(wallet, true)}>Pause</button>
                  <button className="button button-secondary" type="button" disabled={demoMode} onClick={() => buildPauseCalldata(wallet, false)}>Unpause</button>
                </span>
              </li>
            ))}
          </ul>
        </Panel>

        <Panel>
          <div className="panel-top"><h2>Session keys</h2>{agents && <span className="muted small num">{agents.length} total</span>}</div>
          {agents === null && !agentsError && <Skeleton rows={3} />}
          {agents?.length === 0 && <Empty title="No session keys" action={<Link to="/agents" className="button button-secondary">Add an agent</Link>}>Each agent acts through one key, limited by its policy.</Empty>}
          {revokeError && <Alert>{revokeError}</Alert>}
          {agents !== null && agents.length > 0 && (
            <ul className="line-list">
              {agents.map((agent) => (
                <li key={agent.id}>
                  <span>
                    <Link to={`/agents/${encodeURIComponent(agent.id)}`} className="row-link">{agent.name}</Link>
                    <small><code title={agent.session_key_address ?? agent.sessionKeyAddress ?? ""}>{truncateMiddle(agent.session_key_address ?? agent.sessionKeyAddress, 8, 6)}</code></small>
                  </span>
                  <StatusBadge status={agent.status} />
                  <button className="button button-danger" type="button" aria-label={`Revoke ${agent.name}`} disabled={demoMode || agent.status !== "active" || revokeBusyId === agent.id} onClick={() => void revokeAgent(agent)}>
                    {revokeBusyId === agent.id ? "Preparing…" : "Revoke"}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </div>

      {agents !== null && agents.length > 0 && (
        policies === null ? <Panel><h2>Policies</h2><Skeleton rows={3} /></Panel> : (
          <div className={policies.length > 1 ? "two-column" : ""}>
            {policies.map((row) => (
              <Panel key={row.agent.id}>
                <div className="panel-top"><h2>{row.agent.name}'s policy</h2>{row.policy && <span className="muted small num">Version {String(row.policy.version ?? "—")}</span>}</div>
                {row.policy ? <PolicyLimits record={row.policy} /> : <p className="muted">{row.error}</p>}
              </Panel>
            ))}
          </div>
        )
      )}

      <Panel>
        <div className="panel-top panel-top-wrap">
          <h2>Decision receipts</h2>
          <div className="segments" role="group" aria-label="Filter receipts">
            {FILTERS.map(([value, label]) => (
              <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}>
                {label} <span className="num">{value === "all" ? decisions.length : decisions.filter((event) => event.decision === value).length}</span>
              </button>
            ))}
          </div>
        </div>
        {eventsError && <Alert>Some receipts could not be loaded: {eventsError}</Alert>}
        {events === null && <Skeleton rows={5} />}
        {events !== null && decisions.length === 0 && <Empty title="No receipts yet">One is added each time an agent proposes a payment.</Empty>}
        {decisions.length > 0 && visible.length === 0 && <p className="muted">No receipts with this result.</p>}
        {visible.length > 0 && <DecisionLog key={filter} events={visible} chainOf={decisions} limit={10} expandable agentName={agentName} sample={demoMode} />}
      </Panel>

      <OwnerUserOperationDialog
        open={revokeOpen}
        onClose={() => { setRevokeOpen(false); setRevokeNote(""); setRevokeWallet(null); }}
        walletId={revokeWallet?.id ?? ""}
        ownerAddress={revokeWallet?.owner_address ?? revokeWallet?.ownerAddress ?? ""}
        call={revokeCall}
        title="Revoke session key"
        contextNote={revokeNote || undefined}
      />
      <OwnerUserOperationDialog
        open={pauseOpen}
        onClose={() => { setPauseOpen(false); setPauseNote(""); setPauseWallet(null); }}
        walletId={pauseWallet?.id ?? ""}
        ownerAddress={pauseWallet?.owner_address ?? pauseWallet?.ownerAddress ?? ""}
        call={pauseCall}
        title={pauseNote.startsWith("Pause ") ? "Pause wallet" : "Unpause wallet"}
        contextNote={pauseNote || undefined}
      />
    </div>
  );
}
