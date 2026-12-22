import { useEffect, useMemo, useState } from "react";
import { Check } from "lucide-react";
import { apiRequest, errorMessage, formatAtomic, shortAddress } from "../api";
import type { Agent, Wallet } from "../types";
import { useAppData } from "../appdata";
import { Alert, Empty, ErrorBlock, PageHeader, Panel, Skeleton, StatusBadge } from "../ui";
import { Link } from "../router";
import { timeAgo, timeUntil } from "../format";
import { decisionForApproval, fetchWalletEvents, readTrace, type EventRow } from "../events";
import { DecisionLog, usdc } from "../receipt";

interface Health {
  status?: string;
  environment?: string;
  timestamp?: string;
  chain?: { configured?: boolean; submission?: string };
  services?: Record<string, boolean>;
}

interface TransactionRow {
  id: string;
  recipient?: string;
  merchant?: string;
  amount?: string;
  status: string;
  created_at?: number;
}

function totalBalance(wallets: Wallet[]): string | null {
  if (wallets.length === 0 || wallets.some((wallet) => !wallet.balance || wallet.balance.symbol.toUpperCase() !== "USDC")) return null;
  const balances = wallets.map((wallet) => wallet.balance!);
  const decimals = balances[0].decimals;
  if (balances.some((balance) => balance.decimals !== decimals)) return null;
  try {
    return formatAtomic(balances.reduce((sum, balance) => sum + BigInt(balance.atomic), 0n).toString(), decimals);
  } catch {
    return null;
  }
}

export function Overview() {
  const { wallets, walletsLoading, walletsError, approvals, approvalsError, refresh, refreshVersion, demoMode } = useAppData();
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState("");
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [agentsError, setAgentsError] = useState("");
  const [events, setEvents] = useState<EventRow[] | null>(null);
  const [eventsError, setEventsError] = useState("");
  const [transactions, setTransactions] = useState<TransactionRow[] | null>(null);
  const [transactionsError, setTransactionsError] = useState("");

  useEffect(() => {
    let current = true;
    apiRequest<Health>("/health")
      .then((response) => { if (current) { setHealth(response); setHealthError(""); } })
      .catch((error: unknown) => { if (current) setHealthError(errorMessage(error)); });
    apiRequest<{ agents: Agent[] }>("/agents")
      .then((response) => { if (current) { setAgents(Array.isArray(response.agents) ? response.agents : []); setAgentsError(""); } })
      .catch((error: unknown) => { if (current) setAgentsError(errorMessage(error)); });
    apiRequest<{ transactions?: TransactionRow[] }>("/transactions")
      .then((response) => { if (current) { setTransactions(response.transactions ?? []); setTransactionsError(""); } })
      .catch((error: unknown) => { if (current) setTransactionsError(errorMessage(error)); });
    return () => { current = false; };
  }, [refreshVersion]);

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
  }, [wallets, walletsLoading, refreshVersion]);

  const pending = useMemo(() => (approvals ?? [])
    .filter((approval) => approval.status === "pending")
    .sort((left, right) => (left.expires_at ?? Infinity) - (right.expires_at ?? Infinity)), [approvals]);
  const agentName = (id: string | null | undefined) => agents?.find((agent) => agent.id === id)?.name;
  const next = pending[0];
  const nextRecipient = next ? next.merchant ?? readTrace(decisionForApproval(next, events ?? [])).recipient : null;
  const balance = totalBalance(wallets);
  const activeAgents = agents?.filter((agent) => agent.status === "active").length ?? 0;
  const services = Object.values(health?.services ?? {});
  const walletReady = wallets.length > 0;
  const needsSetup = !walletsLoading && !walletsError && agents !== null && !agentsError && !(walletReady && activeAgents > 0);
  const firstLoad = walletsLoading && wallets.length === 0;

  return (
    <div className="page">
      <PageHeader
        title="Overview"
        description={approvals === null ? "Wallets, agents and decisions in this workspace." : pending.length > 0 ? `${pending.length} ${pending.length === 1 ? "payment is" : "payments are"} waiting for your decision.` : "Nothing is waiting for your decision."}
        actions={<>
          <Link to="/tasks" className={`button ${pending.length > 0 || needsSetup ? "button-secondary" : "button-primary"}`}>Assign a task</Link>
          <button className="button button-secondary" type="button" onClick={refresh}>Refresh</button>
        </>}
      />

      {walletsError && <ErrorBlock error={new Error(walletsError)} retry={refresh} />}
      {approvalsError && <Alert>Some approval requests could not be loaded, so the count may be low: {approvalsError}</Alert>}

      {needsSetup && (
        <Panel className="setup">
          <div>
            <h2>{walletReady ? "Your wallet is ready. Add an agent next." : "Set up a wallet, then an agent"}</h2>
            <p className="muted">{walletReady ? "Authorize an agent's session key so it can propose payments within your policy." : "Create a smart wallet on the Base Sepolia testnet, then authorize an agent to act within its limits."}</p>
          </div>
          <ol className="setup-steps">
            <li data-done={walletReady}><span aria-hidden="true">{walletReady && <Check size={12} />}</span>Smart wallet{walletReady ? ": ready" : ": not created"}</li>
            <li data-done={activeAgents > 0}><span aria-hidden="true">{activeAgents > 0 && <Check size={12} />}</span>Active agent{activeAgents > 0 ? ": ready" : ": none yet"}</li>
          </ol>
          <Link to={walletReady ? "/agents" : "/wallets"} className="button button-primary">{walletReady ? "Set up an agent" : "Create a wallet"}</Link>
        </Panel>
      )}

      <div className="overview-lead">
        <Panel className="next-decision">
          <h2>Waiting for you</h2>
          {approvals === null ? <Skeleton rows={3} /> : !next ? (
            <p className="muted">When an agent proposes a payment outside your policy, it stops here until you decide.</p>
          ) : (
            <>
              <p className="request-amount num">{usdc(next.amount)}</p>
              <p>{nextRecipient ? <>to <strong title={nextRecipient}>{next.merchant ?? shortAddress(nextRecipient)}</strong>, </> : ""}asked by {agentName(next.agent_id) ?? "an agent"}{next.expires_at ? <span className="muted num">, {timeUntil(next.expires_at)}</span> : ""}</p>
              {next.reason && <p className="muted">“{next.reason}”</p>}
              <Link to="/approvals" className="button button-primary">{pending.length > 1 ? `Review ${pending.length} requests` : "Review request"}</Link>
            </>
          )}
        </Panel>
        <Panel className="figures">
          <dl>
            <div className="figure-lead"><dt>{demoMode ? "Sample balance" : wallets.length > 1 ? "Balance, all wallets" : "Wallet balance"}</dt><dd className="num">{firstLoad ? "…" : balance === null ? <span className="muted">Not available</span> : <>{balance} <small>USDC</small></>}</dd></div>
            <div><dt>Wallets</dt><dd className="num">{firstLoad ? "…" : walletsError ? "—" : wallets.length}</dd></div>
            <div><dt>Active agents</dt><dd className="num">{agents === null ? (agentsError ? "—" : "…") : activeAgents}</dd></div>
          </dl>
          {!demoMode && wallets.length > 0 && balance === null && !firstLoad && <p className="muted small">A balance is shown only when every wallet reports test USDC.</p>}
        </Panel>
      </div>

      <div className="overview-grid">
        <Panel>
          <div className="panel-top"><h2>Recent decisions</h2><Link to="/security" className="text-button">Open receipts</Link></div>
          {eventsError && <Alert>Some activity could not be loaded: {eventsError}</Alert>}
          {events === null ? <Skeleton rows={5} /> : events.length === 0
            ? <Empty title="No decisions yet">Each time an agent proposes a payment, its receipt is added here.</Empty>
            : <DecisionLog events={events} limit={5} agentName={agentName} sample={demoMode} />}
        </Panel>

        <div className="panel-column">
          <Panel>
            <div className="panel-top"><h2>Agents</h2><Link to="/agents" className="text-button">View all</Link></div>
            {agentsError ? <Alert>{agentsError}</Alert> : agents === null ? <Skeleton rows={2} /> : agents.length === 0
              ? <p className="muted">No agents yet.</p>
              : <ul className="line-list">{agents.slice(0, 4).map((agent) => (
                <li key={agent.id}><Link to={`/agents/${encodeURIComponent(agent.id)}`} className="row-link">{agent.name}</Link><StatusBadge status={agent.status} /></li>
              ))}</ul>}
          </Panel>
          <Panel>
            <div className="panel-top"><h2>Service</h2>{health?.status && <StatusBadge status={demoMode ? "simulated" : health.status} />}</div>
            {healthError ? <ErrorBlock error={new Error(healthError)} retry={refresh} /> : !health ? <Skeleton rows={3} /> : (
              <dl className="kv">
                <div><dt>Base Sepolia</dt><dd>{demoMode ? "Not connected in the demo" : health.chain?.configured ? "Connected" : health.chain?.configured === false ? "Not configured" : "Not reported"}</dd></div>
                <div><dt>Sending transactions</dt><dd>{demoMode ? "Off in the demo" : health.chain?.submission ?? "Not reported"}</dd></div>
                {!demoMode && services.length > 0 && <div><dt>Services ready</dt><dd className="num">{services.filter(Boolean).length} of {services.length}</dd></div>}
                <div><dt>Checked</dt><dd>{health.timestamp ? timeAgo(Date.parse(health.timestamp) / 1000) : "—"}</dd></div>
              </dl>
            )}
          </Panel>
        </div>
      </div>

      <Panel>
        <div className="panel-top"><h2>Recent payments</h2><Link to="/transactions" className="text-button">View all</Link></div>
        {transactionsError ? <Alert>Payments could not be loaded: {transactionsError}</Alert> : transactions === null ? <Skeleton rows={3} /> : transactions.length === 0
          ? <p className="muted">No payments recorded yet.</p>
          : <ul className="line-list">{transactions.slice(0, 4).map((row) => (
            <li key={row.id}>
              <span><strong>{row.merchant ?? shortAddress(row.recipient)}</strong><small>{row.created_at ? timeAgo(row.created_at) : "Time not recorded"}</small></span>
              <StatusBadge status={row.status} />
              <span className="num line-amount">{row.amount ? usdc(row.amount) : "—"}</span>
            </li>
          ))}</ul>}
      </Panel>
    </div>
  );
}
