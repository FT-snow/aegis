import { useEffect, useState } from "react";
import { ApiError, apiRequest, errorMessage, formatAtomic } from "../api";
import { useAppData } from "../appdata";
import { Alert, Empty, ErrorBlock, PageHeader, Panel, Skeleton, StatusBadge } from "../ui";
import { explorerTxUrl, formatTimestamp, truncateMiddle } from "../format";
import { Link } from "../router";
import { isDemoMode } from "../demo";

interface TransactionRow {
  id: string;
  wallet_id: string;
  agent_id?: string | null;
  userop_hash?: string | null;
  tx_hash?: string | null;
  token?: string;
  recipient: string;
  merchant?: string;
  amount: string;
  status: string;
  source: string;
  created_at: number;
  [key: string]: unknown;
}

const SOURCE_LABELS: Record<string, string> = {
  "owner-dashboard": "Owner dashboard",
  "agent-gateway": "Agent gateway",
  "agent-approval": "Agent approval",
};

export function Transactions() {
  const { wallets, walletsLoading } = useAppData();
  const demoMode = isDemoMode();
  const [walletId, setWalletId] = useState("");
  const [rows, setRows] = useState<TransactionRow[] | null>(null);
  const [error, setError] = useState("");
  const [notAvailable, setNotAvailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!walletId && wallets.length > 0) setWalletId(wallets[0].id);
  }, [wallets]);

  useEffect(() => {
    if (!walletId) {
      setLoading(false);
      return;
    }
    let current = true;
    setLoading(true);
    setError("");
    setNotAvailable(false);
    apiRequest<{ transactions?: TransactionRow[] }>(`/transactions?walletId=${encodeURIComponent(walletId)}`)
      .then((response) => {
        if (!current) return;
        setRows(Array.isArray(response.transactions) ? response.transactions : []);
      })
      .catch((requestError: unknown) => {
        if (!current) return;
        if (requestError instanceof ApiError && requestError.status === 404) {
          // The transactions listing route may not exist on this API build yet.
          setNotAvailable(true);
          setRows([]);
          return;
        }
        setError(errorMessage(requestError));
      })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [walletId, attempt]);

  return (
    <div className="page">
      <PageHeader
        title="Transactions"
        description={demoMode ? "Sample payments kept in this browser. None of them reached a chain." : "Transfers this wallet has prepared, submitted or confirmed on Base Sepolia."}
        actions={wallets.length > 1 && (
          <label className="inline-select">
            <span>Wallet</span>
            <select value={walletId} onChange={(event) => setWalletId(event.target.value)}>
              {wallets.map((wallet) => <option key={wallet.id} value={wallet.id}>{truncateMiddle(wallet.address, 8, 6)}</option>)}
            </select>
          </label>
        )}
      />

      {wallets.length === 0 && !walletsLoading && (
        <Panel><Empty title="No wallets yet" action={<Link to="/wallets" className="button button-primary">Create a wallet</Link>}>Payments appear here once a wallet has some.</Empty></Panel>
      )}

      {walletId && loading && <Panel><Skeleton rows={5} /></Panel>}
      {error && <ErrorBlock error={new Error(error)} retry={() => setAttempt((count) => count + 1)} />}

      {notAvailable && (
        <Panel>
          <Alert kind="info">
            This version of the Aegis API cannot list transactions. Decisions are still listed under Security.
          </Alert>
        </Panel>
      )}

      {!loading && !notAvailable && !error && walletId && rows && rows.length === 0 && (
        <Panel>
          <Empty title="No transactions yet" action={null}>
            A payment is listed here as soon as it is prepared.
          </Empty>
        </Panel>
      )}

      {!loading && !notAvailable && !error && rows && rows.length > 0 && (
        <Panel>
          <div className="table-wrap">
            <table className="cards">
              <thead>
                <tr><th>Recipient</th><th>Status</th><th>Started by</th><th>Created</th><th>Transaction</th><th className="num-cell">Amount</th></tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  // A UserOperation hash is not a transaction hash, so only the latter gets an explorer link.
                  const txUrl = explorerTxUrl(row.tx_hash);
                  return (
                    <tr key={row.id}>
                      <td data-label="Recipient"><span>{row.merchant && <strong>{row.merchant}</strong>}<code className={row.merchant ? "table-subline" : ""} title={row.recipient}>{truncateMiddle(row.recipient, 10, 6)}</code></span></td>
                      <td data-label="Status"><StatusBadge status={row.status} /></td>
                      <td data-label="Started by">{SOURCE_LABELS[row.source] ?? row.source}</td>
                      <td data-label="Created" className="num">{formatTimestamp(row.created_at)}</td>
                      <td data-label="Transaction">{txUrl
                        ? <a href={txUrl} target="_blank" rel="noreferrer" className="text-button">{truncateMiddle(row.tx_hash, 8, 4)} ↗</a>
                        : row.userop_hash
                          ? <span>Operation <code title={row.userop_hash}>{truncateMiddle(row.userop_hash, 8, 4)}</code></span>
                          : <span className="muted">{demoMode ? "None, sample" : "Not sent yet"}</span>}</td>
                      <td data-label="Amount" className="num-cell num"><strong>{formatAtomic(row.amount)} USDC</strong></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Panel>
      )}
    </div>
  );
}
