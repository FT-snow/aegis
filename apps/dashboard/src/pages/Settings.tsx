import { useEffect, useState } from "react";
import { apiRequest, errorMessage } from "../api";
import { useAppData } from "../appdata";
import { Alert, CopyButton, ErrorBlock, PageHeader, Panel, Skeleton, StatusBadge } from "../ui";
import { explorerAddressUrl, formatTimestamp, truncateMiddle } from "../format";
import { isDemoMode } from "../demo";

interface Health {
  service?: string;
  status?: string;
  environment?: string;
  chain?: { configured?: boolean; submission?: string };
}

export function Settings() {
  const { user, wallets, sessionExpiresAt, signOut } = useAppData();
  const demoMode = isDemoMode();
  const [health, setHealth] = useState<Health | null>(null);
  const [healthError, setHealthError] = useState("");
  const [loading, setLoading] = useState(true);
  const [logoutError, setLogoutError] = useState("");
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let current = true;
    apiRequest<Health>("/health")
      .then((response) => { if (current) setHealth(response); })
      .catch((error: unknown) => { if (current) setHealthError(errorMessage(error)); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, []);

  async function handleSignOut() {
    setLoggingOut(true);
    setLogoutError("");
    try {
      await signOut();
    } catch (error) {
      setLogoutError(errorMessage(error));
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <div className="page settings-page">
      <PageHeader title="Settings" description={demoMode ? "Sample account. No one is signed in." : "Your account, the network, and your enrolled wallets."} />
      <div className="two-column">
        <Panel>
          <div className="panel-top"><h2>Account</h2></div>
          <dl className="kv">
            <div><dt>Email</dt><dd>{user?.email ?? "—"}</dd></div>
            <div><dt>Account ID</dt><dd><code>{user?.id ?? "—"}</code>{user?.id && <CopyButton value={user.id} />}</dd></div>
            <div><dt>Session ends</dt><dd>{demoMode ? "No session in the demo" : sessionExpiresAt ? formatTimestamp(sessionExpiresAt) : "Not reported"}</dd></div>
          </dl>
          {logoutError && <Alert>{logoutError}</Alert>}
          <button className="button button-secondary settings-signout" type="button" disabled={loggingOut} onClick={() => void handleSignOut()}>{demoMode ? "Exit demo" : loggingOut ? "Signing out…" : "Sign out"}</button>
        </Panel>

        <Panel>
          <div className="panel-top"><h2>Network</h2></div>
          {loading ? <Skeleton rows={4} /> : healthError ? <ErrorBlock error={new Error(healthError)} /> : (
            <dl className="kv">
              {demoMode ? <>
                <div><dt>Environment</dt><dd>Demo in this browser</dd></div>
                <div><dt>Chain</dt><dd>Not connected</dd></div>
                <div><dt>Sending transactions</dt><dd>Off</dd></div>
              </> : <>
                <div><dt>Environment</dt><dd>{health?.environment ?? "Not reported"}</dd></div>
                <div><dt>Chain</dt><dd>Base Sepolia testnet (84532)</dd></div>
                <div><dt>Chain connection</dt><dd><StatusBadge status={health?.chain?.configured ? "configured" : health?.chain?.configured === false ? "unavailable" : "unknown"} /></dd></div>
                <div><dt>Sending transactions</dt><dd>{health?.chain?.submission ?? "Not reported"}</dd></div>
                <div><dt>Service health</dt><dd><StatusBadge status={health?.status ?? "unknown"} /></dd></div>
              </>}
            </dl>
          )}
        </Panel>

        <Panel>
          <div className="panel-top"><h2>Enrolled wallets</h2><span className="muted small">{wallets.length} total</span></div>
          {wallets.length === 0 ? <p className="muted">No wallets are enrolled on this account.</p> : (
            <ul className="line-list">
              {wallets.map((wallet) => {
                const owner = wallet.owner_address ?? wallet.ownerAddress;
                const explorer = demoMode ? null : explorerAddressUrl(owner);
                return <li key={wallet.id}><span><strong><code title={wallet.address}>{truncateMiddle(wallet.address, 10, 8)}</code></strong><small>Owner <code title={owner}>{owner ? truncateMiddle(owner, 10, 8) : "not reported"}</code></small></span>{explorer ? <a href={explorer} target="_blank" rel="noreferrer" className="text-button">Owner on BaseScan ↗</a> : null}</li>;
              })}
            </ul>
          )}
        </Panel>

        <Panel>
          <div className="panel-top"><h2>Your keys</h2></div>
          <p className="muted">Owner actions are signed in your own browser wallet. Aegis never asks for or stores your owner private key.</p>
          <p className="muted">Before you sign, check that the network is Base Sepolia and that the call matches what this dashboard shows.</p>
        </Panel>
      </div>
    </div>
  );
}
