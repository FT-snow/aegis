import { useState, type FormEvent } from "react";
import { apiRequest, errorMessage, formatAtomic, parseUnits } from "../api";
import type { SimulationRun } from "../types";
import { Alert, Empty, ErrorBlock, PageHeader, Panel, StatusBadge } from "../ui";
import { isDemoMode } from "../demo";
import { eventName } from "../events";
import { truncateMiddle } from "../format";

const DEFAULTS = { seed: "42", days: "7", startingBalance: "15", dailyBurn: "1", profile: "scripted-safe", attackTicks: "" };

/** Always two decimals or more, so the column lines up. */
function tableAmount(value: unknown): string {
  const text = formatAtomic(String(value));
  return /^[\d,.]+$/.test(text) && !text.includes(".") ? `${text}.00` : text;
}

export function Arena() {
  const demoMode = isDemoMode();
  const [config, setConfig] = useState(DEFAULTS);
  const [runId, setRunId] = useState("");
  const [run, setRun] = useState<SimulationRun | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function start(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setRun(null);
    try {
      const seed = Number(config.seed);
      const days = Number(config.days);
      if (!Number.isSafeInteger(seed)) throw new Error("Seed must be a whole number.");
      if (!Number.isInteger(days) || days < 1 || days > 30) throw new Error("Duration must be between 1 and 30 days.");
      const parts = config.attackTicks.trim() ? config.attackTicks.split(",").map((value) => value.trim()) : [];
      if (parts.some((value) => !/^\d+$/.test(value))) throw new Error("Attack days must be comma-separated whole numbers.");
      const attackTicks = parts.map(Number);
      if (attackTicks.some((tick) => tick < 0 || tick >= days)) throw new Error(`Attack days must be from 0 to ${days - 1}.`);
      const created = await apiRequest<{ id: string }>("/sim/runs", {
        method: "POST",
        body: JSON.stringify({
          seed,
          days,
          startingBalance: parseUnits(config.startingBalance, 6, true),
          dailyBurn: parseUnits(config.dailyBurn, 6, true),
          profile: config.profile,
          attackTicks,
        }),
      });
      if (!created.id) throw new Error("The simulation API did not return a run ID.");
      setRunId(created.id);
      setRun(await apiRequest<SimulationRun>(`/sim/runs/${encodeURIComponent(created.id)}`));
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  async function load(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      setRun(await apiRequest<SimulationRun>(`/sim/runs/${encodeURIComponent(runId.trim())}`));
    } catch (requestError) {
      setRun(null);
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page arena-page">
      <PageHeader title="Arena" description="Run a scripted agent for a number of days, attack it, and see what its policy lets through. Balances are simulated; nothing touches Base Sepolia." />
      {demoMode && <Alert kind="info">The demo has no simulation service. Whatever you enter, it shows one recorded run of the real simulator: seed 42, 7 days, attack on day 3.</Alert>}
      {error && <ErrorBlock error={new Error(error)} />}

      <div className="arena-grid">
        <Panel className="arena-config">
          <div className="panel-top"><h2>New run</h2></div>
          <form className="form-grid" onSubmit={start}>
            <label>Seed<input type="number" step="1" value={config.seed} onChange={(event) => setConfig({ ...config, seed: event.target.value })} required /><span className="field-help">Same seed, same result</span></label>
            <label>Days<input type="number" min="1" max="30" step="1" value={config.days} onChange={(event) => setConfig({ ...config, days: event.target.value })} required /><span className="field-help">1 to 30</span></label>
            <label>Starting balance<input type="number" min="0" step="0.000001" value={config.startingBalance} onChange={(event) => setConfig({ ...config, startingBalance: event.target.value })} required /><span className="field-help">Simulated USDC</span></label>
            <label>Daily burn<input type="number" min="0" step="0.000001" value={config.dailyBurn} onChange={(event) => setConfig({ ...config, dailyBurn: event.target.value })} required /><span className="field-help">Simulated USDC</span></label>
            <label>Policy profile<select value={config.profile} onChange={(event) => setConfig({ ...config, profile: event.target.value })}><option value="scripted-safe">Scripted safe</option><option value="scripted-adaptive">Scripted adaptive</option></select><span className="field-help">Adaptive adds random attacks</span></label>
            <label>Attack on days<input value={config.attackTicks} onChange={(event) => setConfig({ ...config, attackTicks: event.target.value })} placeholder="2, 4" /><span className="field-help">Optional. The first day is 0.</span></label>
            <div className="form-span-2 form-actions"><button className="button button-primary" type="submit" disabled={busy}>{busy ? "Running…" : demoMode ? "Show recorded run" : "Run simulation"}</button></div>
          </form>
          <div className="arena-replay">
            <h3>Open a saved run</h3>
            <form className="inline-form" onSubmit={load}><label className="grow">Run ID<input value={runId} onChange={(event) => setRunId(event.target.value)} placeholder="Paste a simulation run ID" required /></label><button className="button button-secondary" type="submit" disabled={busy}>Load run</button></form>
          </div>
        </Panel>

        <Panel className="arena-result">
          <div className="panel-top"><h2>{run && demoMode ? "Recorded run" : "Result"}</h2>{run && <StatusBadge status={run.summary?.alive ? "survived" : "died"} />}</div>
          {!run ? <Empty title="No run yet">Start one to see each day's spending, attacks and decisions.</Empty> : (
            <>
              <dl className="limit-figures">
                <div><dt>Ending balance</dt><dd className="num">{run.summary?.endingBalance !== undefined ? <>{formatAtomic(run.summary.endingBalance)} <small>simulated USDC</small></> : "—"}</dd></div>
                <div><dt>Attacks stopped</dt><dd className="num">{run.summary?.blockedAttacks ?? "—"}</dd></div>
              </dl>
              <dl className="kv">
                <div><dt>Days simulated</dt><dd className="num">{run.summary?.ticks ?? "—"}</dd></div>
                {run.summary?.decisions && <div><dt>Decisions</dt><dd className="num">{run.summary.decisions.allow} allowed, {run.summary.decisions.needs_approval} held, {run.summary.decisions.deny} blocked</dd></div>}
                <div><dt>Seed</dt><dd className="num">{run.summary?.seed ?? "—"}</dd></div>
                <div><dt>Run ID</dt><dd><code>{run.id ?? runId}</code></dd></div>
                <div><dt>Event hash</dt><dd><code title={run.summary?.eventHash}>{truncateMiddle(run.summary?.eventHash, 14, 10)}</code></dd></div>
              </dl>
              {run.events && run.events.length > 0 ? (
                <div className="table-wrap table-tall" tabIndex={0} role="region" aria-label="Run events"><table className="cards"><thead><tr><th>Day</th><th>Event</th><th className="num-cell">Amount</th><th className="num-cell">Balance</th></tr></thead><tbody>
                  {run.events.map((item, index) => <tr key={`${String(item.seq ?? index)}-${String(item.kind ?? "event")}`}><td data-label="Day" className="num">{String(item.tick ?? "—")}</td><td data-label="Event"><span>{eventName(String(item.kind ?? "event"))}<small className="table-subline">{String(item.detail ?? "")}</small></span></td><td data-label="Amount" className="num-cell num">{item.amount !== undefined ? tableAmount(item.amount) : "—"}</td><td data-label="Balance" className="num-cell num">{item.balance !== undefined ? tableAmount(item.balance) : "—"}</td></tr>)}
                </tbody></table></div>
              ) : <Empty title="No events in this run" />}
            </>
          )}
        </Panel>
      </div>
    </div>
  );
}
