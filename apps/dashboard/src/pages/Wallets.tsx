import { useEffect, useMemo, useState, type FormEvent } from "react";
import { createWalletClient, custom, getAddress, isAddress, type Address, type EIP1193Provider } from "viem";
import { baseSepolia } from "viem/chains";
import { ApiError, apiRequest, errorMessage, formatAtomic, parseUnits, shortAddress } from "../api";
import type { Agent, Wallet } from "../types";
import { useAppData } from "../appdata";
import { Alert, CopyButton, Empty, ErrorBlock, Loading, Modal, PageHeader, Panel, StatusBadge } from "../ui";
import { Link } from "../router";
import { explorerAddressUrl, formatTimestamp, truncateMiddle } from "../format";
import { isDemoMode } from "../demo";

declare global {
  interface Window {
    ethereum?: EIP1193Provider;
  }
}

type SignPath = "injected" | "external";
type ConnectionState = "checking" | "unavailable" | "disconnected" | "connecting" | "connected" | "wrong-network";
type WalletFlowState = "idle" | "requesting-challenge" | "awaiting-signature" | "signing" | "verifying" | "verified";

interface ChallengeResponse {
  challengeId: string;
  nonce: string;
  message: string;
  walletAddress: string;
  factory: string;
  expiresAt: number;
}

interface PendingChallenge extends ChallengeResponse {
  ownerAddress: Address;
  salt: string;
}

interface EnrollResponse {
  wallet: { id: string; chainId: number; address: string; ownerAddress: string; env: string; deploymentStatus: string; factory: string; salt: string };
}

const FAUCETS = [
  { name: "Base faucet (ETH for gas)", url: "https://faucet.base.org" },
  { name: "Alchemy Base Sepolia faucet", url: "https://www.alchemy.com/faucets/base-sepolia" },
  { name: "Circle testnet faucet (USDC)", url: "https://faucet.circle.com" },
];

function createInjectedWalletClient(provider: EIP1193Provider) {
  return createWalletClient({ chain: baseSepolia, transport: custom(provider) });
}

function rpcErrorCode(error: unknown): number | null {
  let current: unknown = error;
  for (let depth = 0; depth < 3; depth += 1) {
    if (!current || typeof current !== "object") return null;
    const code = Reflect.get(current, "code");
    if (typeof code === "number") return code;
    current = Reflect.get(current, "cause");
  }
  return null;
}

function walletErrorMessage(error: unknown): string {
  switch (rpcErrorCode(error)) {
    case 4001:
      return "The request was declined in your wallet. Approve it to continue.";
    case 4100:
      return "The wallet has not authorized this account. Reconnect and try again.";
    case 4902:
      return "Base Sepolia could not be added to the wallet. Add the network manually, then reconnect.";
    default:
      return errorMessage(error);
  }
}

async function switchToBaseSepolia(client: ReturnType<typeof createInjectedWalletClient>): Promise<number> {
  try {
    await client.switchChain({ id: baseSepolia.id });
  } catch (error) {
    if (rpcErrorCode(error) !== 4902) throw error;
    await client.addChain({ chain: baseSepolia });
    await client.switchChain({ id: baseSepolia.id });
  }
  const chainId = await client.getChainId();
  if (chainId !== baseSepolia.id) throw new Error("Switch your wallet to Base Sepolia (84532) to continue.");
  return chainId;
}

function deploymentLabel(status: string | null | undefined): { text: string; group: "good" | "warn" | "bad" } {
  switch (status) {
    case "deployed":
      return { text: "Deployed", group: "good" };
    case "submitted":
      return { text: "Deployment submitted", group: "warn" };
    case "failed":
      return { text: "Deployment failed", group: "bad" };
    default:
      return { text: "Counterfactual · undeployed", group: "warn" };
  }
}

function CreateWalletDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { refresh } = useAppData();
  const [connectedAddress, setConnectedAddress] = useState<Address | null>(null);
  const [walletChainId, setWalletChainId] = useState<number | null>(null);
  const [connectionState, setConnectionState] = useState<ConnectionState>("checking");
  const [manualOwnerMode, setManualOwnerMode] = useState(false);
  const [manualOwnerAddress, setManualOwnerAddress] = useState("");
  const [salt, setSalt] = useState("0");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [challenge, setChallenge] = useState<PendingChallenge | null>(null);
  const [signature, setSignature] = useState("");
  const [signPath, setSignPath] = useState<SignPath | null>(null);
  const [created, setCreated] = useState<EnrollResponse["wallet"] | null>(null);
  const hasInjected = typeof window !== "undefined" && Boolean(window.ethereum);
  const ownerAddress = manualOwnerMode ? manualOwnerAddress : connectedAddress ?? "";

  function clearChallenge() {
    setChallenge(null);
    setSignature("");
    setSignPath(null);
    setFlowState("idle");
  }

  const [flowState, setFlowState] = useState<WalletFlowState>("idle");

  useEffect(() => {
    if (!open) return;
    const provider = window.ethereum;
    if (!provider) {
      setConnectionState("unavailable");
      return;
    }

    let active = true;
    const client = createInjectedWalletClient(provider);
    setConnectionState("checking");

    const syncConnection = async () => {
      try {
        const [accounts, chainId] = await Promise.all([client.getAddresses(), client.getChainId()]);
        if (!active) return;
        const address = accounts[0] ? getAddress(accounts[0]) : null;
        setConnectedAddress(address);
        setWalletChainId(chainId);
        setConnectionState(!address ? "disconnected" : chainId === baseSepolia.id ? "connected" : "wrong-network");
      } catch {
        if (!active) return;
        setConnectedAddress(null);
        setWalletChainId(null);
        setConnectionState("disconnected");
      }
    };

    const onAccountsChanged = (accounts: Address[]) => {
      const address = accounts[0] ? getAddress(accounts[0]) : null;
      setConnectedAddress(address);
      clearChallenge();
      if (!address) {
        setConnectionState("disconnected");
        return;
      }
      void client.getChainId().then((chainId) => {
        if (!active) return;
        setWalletChainId(chainId);
        setConnectionState(chainId === baseSepolia.id ? "connected" : "wrong-network");
      }).catch(() => {
        if (!active) return;
        setWalletChainId(null);
        setConnectionState("disconnected");
      });
    };

    const onChainChanged = (chainIdHex: string) => {
      const chainId = Number.parseInt(chainIdHex, 16);
      const validChainId = Number.isSafeInteger(chainId) ? chainId : null;
      setWalletChainId(validChainId);
      setConnectionState((current) => {
        if (current === "unavailable" || current === "disconnected" || current === "checking") return current;
        return validChainId === baseSepolia.id ? "connected" : "wrong-network";
      });
      clearChallenge();
    };

    const onDisconnect = () => {
      setConnectedAddress(null);
      setWalletChainId(null);
      setConnectionState("disconnected");
      clearChallenge();
    };

    void syncConnection();
    provider.on("accountsChanged", onAccountsChanged);
    provider.on("chainChanged", onChainChanged);
    provider.on("disconnect", onDisconnect);
    return () => {
      active = false;
      provider.removeListener("accountsChanged", onAccountsChanged);
      provider.removeListener("chainChanged", onChainChanged);
      provider.removeListener("disconnect", onDisconnect);
    };
  }, [open]);

  async function connectOwner() {
    setError("");
    const provider = window.ethereum;
    if (!provider) {
      setError("No browser wallet was detected. Use the advanced external-owner option instead.");
      setConnectionState("unavailable");
      return;
    }
    setConnectionState("connecting");
    try {
      const client = createInjectedWalletClient(provider);
      const accounts = await client.requestAddresses();
      if (!accounts[0]) throw new Error("Unlock your wallet and select an owner account.");
      const currentChainId = await client.getChainId();
      const chainId = currentChainId === baseSepolia.id ? currentChainId : await switchToBaseSepolia(client);
      const address = getAddress(accounts[0]);
      setConnectedAddress(address);
      setWalletChainId(chainId);
      setConnectionState("connected");
      setManualOwnerMode(false);
      setManualOwnerAddress("");
      clearChallenge();
    } catch (requestError) {
      setConnectionState(connectedAddress ? (walletChainId === baseSepolia.id ? "connected" : "wrong-network") : "disconnected");
      setError(walletErrorMessage(requestError));
    }
  }

  function reset() {
    setManualOwnerMode(false);
    setManualOwnerAddress("");
    setSalt("0");
    setError("");
    clearChallenge();
    setCreated(null);
    setBusy(false);
  }

  function close() {
    onClose();
    if (created) refresh();
    reset();
  }

  async function requestChallenge(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setBusy(true);
    setFlowState("requesting-challenge");
    try {
      if (!isAddress(ownerAddress)) throw new Error("Connect an owner wallet or enter a valid owner address.");
      const normalizedOwner = getAddress(ownerAddress);
      const normalizedSalt = salt.trim() === "" ? "0" : salt.trim();
      if (!manualOwnerMode) {
        const provider = window.ethereum;
        if (!provider || !connectedAddress) throw new Error("Connect the owner wallet, or use the advanced external-owner option.");
        const client = createInjectedWalletClient(provider);
        const [accounts, chainId] = await Promise.all([client.getAddresses(), client.getChainId()]);
        if (chainId !== baseSepolia.id) throw new Error("Switch your connected wallet to Base Sepolia (84532) before requesting a challenge.");
        if (!accounts[0] || getAddress(accounts[0]) !== normalizedOwner) throw new Error("The connected wallet account changed. Reconnect and request a new challenge.");
      }
      const response = await apiRequest<ChallengeResponse>("/wallets/challenge", {
        method: "POST",
        body: JSON.stringify({ ownerAddress: normalizedOwner, chainId: baseSepolia.id, salt: normalizedSalt }),
      });
      setChallenge({ ...response, ownerAddress: normalizedOwner, salt: normalizedSalt });
      setSignature("");
      setFlowState("awaiting-signature");
    } catch (requestError) {
      setError(errorMessage(requestError));
      setFlowState("idle");
    } finally {
      setBusy(false);
    }
  }

  async function signWithInjected() {
    if (!challenge) return;
    setError("");
    setBusy(true);
    setFlowState("signing");
    try {
      const provider = window.ethereum;
      if (!provider) throw new Error("No browser wallet was detected. Use the external-signature fallback instead.");
      const client = createInjectedWalletClient(provider);
      const [accounts, chainId] = await Promise.all([client.getAddresses(), client.getChainId()]);
      const account = accounts[0];
      if (!account) throw new Error("Connect the owner wallet before signing.");
      if (chainId !== baseSepolia.id) throw new Error("Switch your wallet to Base Sepolia (84532), then try signing again.");
      if (getAddress(account) !== challenge.ownerAddress) throw new Error("The connected account does not match this challenge’s owner. Reconnect the correct account and request a new challenge.");

      const signatureHex = await client.signMessage({ account, message: challenge.message });
      if (!/^0x[0-9a-fA-F]{130}$/.test(signatureHex)) throw new Error("The wallet returned a signature in an unexpected format.");

      const [latestAccounts, latestChainId] = await Promise.all([client.getAddresses(), client.getChainId()]);
      if (latestChainId !== baseSepolia.id || !latestAccounts[0] || getAddress(latestAccounts[0]) !== challenge.ownerAddress) {
        throw new Error("The wallet account or network changed during signing. Request a fresh challenge and sign again.");
      }
      setSignature(signatureHex);
      await enroll(signatureHex, "injected");
    } catch (requestError) {
      setError(walletErrorMessage(requestError));
      setFlowState("awaiting-signature");
    } finally {
      setBusy(false);
    }
  }

  async function enroll(signatureHex: string, path: SignPath) {
    if (!challenge) return;
    setError("");
    setBusy(true);
    setFlowState("verifying");
    try {
      const response = await apiRequest<EnrollResponse>("/wallets", {
        method: "POST",
        body: JSON.stringify({
          ownerAddress: challenge.ownerAddress,
          chainId: baseSepolia.id,
          salt: challenge.salt,
          challengeId: challenge.challengeId,
          nonce: challenge.nonce,
          signature: signatureHex,
        }),
      });
      setCreated(response.wallet);
      setSignPath(path);
      setFlowState("verified");
    } catch (requestError) {
      setError(errorMessage(requestError));
      setFlowState("awaiting-signature");
    } finally {
      setBusy(false);
    }
  }

  async function submitPasted(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await enroll(signature.trim(), "external");
  }

  return (
    <Modal open={open} onClose={close} title="Create wallet">
      <div className="dialog-stack">
        {created ? (
          <>
            <Alert kind="success">
              The API verified the owner signature and enrolled this wallet via {signPath === "injected" ? "your connected browser wallet" : "an external signature"}.
            </Alert>
            <dl className="kv-ledger">
              <div><dt>Wallet address</dt><dd><code className="break-all">{created.address}</code> <CopyButton value={created.address} /></dd></div>
              <div><dt>Predicted from factory</dt><dd><code className="break-all">{created.factory}</code></dd></div>
              <div><dt>Salt</dt><dd className="num">{created.salt}</dd></div>
              <div><dt>Deployment status</dt><dd><StatusBadge status={created.deploymentStatus} /></dd></div>
            </dl>
            <p className="muted small">
              The wallet exists as a record and derives at its factory address. Until it is deployed, the first user operation deploys it.
              Fund it before use — see the funding instructions on the wallet page.
            </p>
          </>
        ) : !challenge ? (
          <>
            <p className="muted">
              Connect the owner wallet to fill the owner address automatically. AEGIS requests a one-time challenge and verifies your signature before enrollment. The wallet network must be Base Sepolia (84532).
            </p>
            {error && <Alert>{error}</Alert>}
            <div className="wallet-connect-block">
              <div>
                <strong>Owner wallet</strong>
                <p className="muted small">
                  {connectionState === "checking" ? "Checking for an existing wallet connection…" :
                    connectionState === "unavailable" ? "No browser wallet detected. You can still use external signing." :
                      connectionState === "connecting" ? "Waiting for your wallet…" :
                        connectedAddress ? `${shortAddress(connectedAddress)} · ${walletChainId === baseSepolia.id ? "Base Sepolia · 84532" : `Switch from chain ${walletChainId ?? "unknown"} to Base Sepolia`}` :
                          "Not connected"}
                </p>
              </div>
              {hasInjected && (
                <button className="button button-secondary" type="button" disabled={busy || connectionState === "connecting"} onClick={() => void connectOwner()}>
                  {connectionState === "connecting" ? "Connecting…" : connectionState === "wrong-network" ? "Switch to Base Sepolia" : connectedAddress ? "Reconnect wallet" : "Connect wallet"}
                </button>
              )}
            </div>
            {connectedAddress && !manualOwnerMode && (
              <div className="connected-owner">
                <span>Owner address</span>
                <code className="break-all">{connectedAddress}</code>
              </div>
            )}
            {manualOwnerMode && (
              <label>
                External owner address
                <input value={manualOwnerAddress} onChange={(event) => setManualOwnerAddress(event.target.value)} placeholder="0x…" pattern="^0x[0-9a-fA-F]{40}$" autoComplete="off" spellCheck={false} required />
              </label>
            )}
            <form className="form-stack" onSubmit={requestChallenge}>
              <label>
                Salt
                <input value={salt} onChange={(event) => setSalt(event.target.value)} inputMode="numeric" pattern="^(0|[1-9][0-9]{0,77})$" required disabled={busy} />
                <span className="field-help">Whole number. Changing it derives a different account address.</span>
              </label>
              <div className="modal-actions-inline">
                <button className="button button-primary" type="submit" disabled={busy || !ownerAddress || (!manualOwnerMode && walletChainId !== baseSepolia.id)}>
                  {flowState === "requesting-challenge" ? "Requesting challenge…" : "Request owner challenge"}
                </button>
                {!manualOwnerMode && <button className="text-button" type="button" onClick={() => { setManualOwnerAddress(connectedAddress ?? ""); setManualOwnerMode(true); clearChallenge(); }}>Advanced: use an external owner</button>}
                {manualOwnerMode && connectedAddress && <button className="text-button" type="button" onClick={() => { setManualOwnerMode(false); setManualOwnerAddress(""); clearChallenge(); }}>Use connected wallet instead</button>}
              </div>
            </form>
          </>
        ) : (
          <>
            {error && <Alert>{error}</Alert>}
            {flowState === "awaiting-signature" && <Alert kind="info">Challenge ready. Sign this exact message with the owner account; no transaction will be sent.</Alert>}
            {flowState === "signing" && <Alert kind="info">Waiting for your wallet to sign the owner challenge…</Alert>}
            {flowState === "verifying" && <Alert kind="info">Signature received. AEGIS is verifying it with the backend…</Alert>}
            <dl className="kv-ledger">
              <div><dt>Owner</dt><dd><code className="break-all">{challenge.ownerAddress}</code></dd></div>
              <div><dt>Derived wallet address</dt><dd><code className="break-all">{challenge.walletAddress}</code></dd></div>
              <div><dt>Factory</dt><dd><code className="break-all">{challenge.factory}</code></dd></div>
              <div><dt>Network</dt><dd>Base Sepolia · 84532</dd></div>
              <div><dt>Salt</dt><dd className="num">{challenge.salt}</dd></div>
              <div><dt>Challenge expires</dt><dd>{formatTimestamp(challenge.expiresAt)}</dd></div>
            </dl>
            <details className="message-details">
              <summary>Challenge message to sign</summary>
              <pre className="json-block">{challenge.message}</pre>
              <CopyButton value={challenge.message} label="Copy message" />
            </details>
            {hasInjected && !manualOwnerMode && (
              <div className="sign-path-block">
                <p className="path-label">Browser wallet <span className="badge badge-good">Base Sepolia required</span></p>
                {connectedAddress && <p className="muted small">Connected {shortAddress(connectedAddress)} · chain {walletChainId ?? "unknown"}</p>}
                {(!connectedAddress || getAddress(connectedAddress) !== challenge.ownerAddress || walletChainId !== baseSepolia.id) && (
                  <button className="button button-secondary" type="button" disabled={busy} onClick={() => void connectOwner()}>
                    {connectionState === "connecting" ? "Connecting…" : walletChainId !== baseSepolia.id ? "Connect / switch network" : "Connect owner account"}
                  </button>
                )}
                <button className="button button-primary" type="button" disabled={busy} onClick={() => void signWithInjected()}>
                  {flowState === "signing" ? "Waiting for signature…" : flowState === "verifying" ? "Verifying signature…" : "Sign challenge in wallet"}
                </button>
              </div>
            )}
            <details className="sign-path-block external-signing" open={!hasInjected || undefined}>
              <summary className="path-label">Advanced: use an external signature</summary>
              <p className="muted small">Sign the exact challenge message with the owner key using an EIP-191 personal-sign tool, then paste its 65-byte signature. AEGIS still verifies it through the existing API.</p>
              <form className="form-stack" onSubmit={submitPasted}>
                <label>
                  EIP-191 signature
                  <input value={signature} onChange={(event) => setSignature(event.target.value)} placeholder="0x + 130 hex characters" pattern="^0x[0-9a-fA-F]{130}$" spellCheck={false} autoComplete="off" required />
                </label>
                <button className="button button-secondary" type="submit" disabled={busy || !signature.trim()}>
                  {flowState === "verifying" ? "Verifying signature…" : "Submit signature for verification"}
                </button>
              </form>
            </details>
          </>
        )}
      </div>
    </Modal>
  );
}

export function Wallets() {
  const { wallets, walletsLoading, walletsError, refresh } = useAppData();
  const demoMode = isDemoMode();
  const [agents, setAgents] = useState<Agent[] | null>(null);
  const [agentsError, setAgentsError] = useState("");
  const [search, setSearch] = useState("");
  const [createOpen, setCreateOpen] = useState(false);

  useEffect(() => {
    let current = true;
    apiRequest<{ agents: Agent[] }>("/agents")
      .then((response) => { if (current) setAgents(Array.isArray(response.agents) ? response.agents : []); })
      .catch((error: unknown) => {
        if (!current) return;
        if (error instanceof ApiError && error.status === 401) return;
        setAgentsError(errorMessage(error));
      });
    return () => { current = false; };
  }, []);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return wallets;
    return wallets.filter((wallet) =>
      wallet.address.toLowerCase().includes(query) ||
      (wallet.owner_address ?? wallet.ownerAddress ?? "").toLowerCase().includes(query) ||
      wallet.id.toLowerCase().includes(query));
  }, [wallets, search]);

  return (
    <div className="page">
      <PageHeader
        title="Wallets"
        description={demoMode ? "A sample Prakhar workspace. This wallet is simulated locally and does not exist on Base Sepolia." : "Smart accounts derived by the Aegis factory on Base Sepolia."}
        actions={demoMode && wallets[0]
          ? <Link className="button button-primary" to="/tasks">Assign a task</Link>
          : <button className="button button-primary" type="button" onClick={() => setCreateOpen(true)}>Create wallet</button>}
      />

      {walletsError && <ErrorBlock error={new Error(walletsError)} retry={refresh} />}
      {agentsError && <Alert kind="info">Agent assignment data: {agentsError}</Alert>}

      {wallets.length > 0 && (
        <div className="page-toolbar reveal" style={{ ["--index" as string]: 1 }}>
          <label className="search-field">
            <span className="sr-only">Search wallets</span>
            <input
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search by address, owner, or wallet id"
              aria-label="Search wallets"
            />
          </label>
          <span className="muted small">{filtered.length} of {wallets.length}</span>
        </div>
      )}

      {walletsLoading && <Panel><Loading label="Loading wallets" /></Panel>}

      {!walletsLoading && wallets.length === 0 && !walletsError && (
        <Panel index={1}>
          <Empty
            title="No wallets yet"
            action={demoMode && wallets[0]
              ? <Link className="button button-primary" to={`/wallets/${encodeURIComponent(wallets[0].id)}`}>Open demo wallet</Link>
              : <button className="button button-primary" type="button" onClick={() => setCreateOpen(true)}>Create your first wallet</button>}
          >
            Enroll a smart account by deriving it from the Aegis factory and signing the owner challenge.
          </Empty>
        </Panel>
      )}

      {!walletsLoading && filtered.length === 0 && wallets.length > 0 && (
        <Panel index={1}><Empty title="No matches">No wallet matches that search.</Empty></Panel>
      )}

      <div className="card-grid">
        {filtered.map((wallet, index) => {
          const deployment = deploymentLabel(wallet.deployment_status ?? wallet.deploymentStatus);
          const explorer = demoMode ? null : explorerAddressUrl(wallet.address);
          const walletAgents = (agents ?? []).filter((agent) => agent.wallet_id === wallet.id || agent.walletId === wallet.id);
          return (
            <Panel key={wallet.id} className="wallet-card" index={index + 1}>
              <div className="panel-top">
                <h2 className="wallet-name"><code title={wallet.address}>{truncateMiddle(wallet.address, 10, 8)}</code></h2>
                <span className={`badge badge-${demoMode ? "warn" : deployment.group}`}>{demoMode ? "Sample wallet" : deployment.text}</span>
              </div>
              <dl className="kv-ledger">
                <div>
                  <dt>Address</dt>
                  <dd className="dd-actions"><code className="break-all">{wallet.address}</code> <CopyButton value={wallet.address} /></dd>
                </div>
                <div>
                  <dt>Balance</dt>
                  <dd className="num">
                    {wallet.balance ? `${formatAtomic(wallet.balance.atomic, wallet.balance.decimals)} ${wallet.balance.symbol}` : (wallet.balanceError ? "Unavailable" : "—")}
                  </dd>
                </div>
                <div>
                  <dt>Chain</dt>
                  <dd className="num">{demoMode ? "84532 · simulated" : wallet.chain_id ?? wallet.chainId ?? "—"}</dd>
                </div>
                <div>
                  <dt>Agents</dt>
                  <dd className="num">{agents === null ? "…" : walletAgents.length}</dd>
                </div>
              </dl>
              {wallet.balanceError && wallet.balanceError !== "RPC_OR_CHAIN_NOT_CONFIGURED" && (
                <p className="muted small">Balance read failed: {wallet.balanceError}</p>
              )}
              <div className="row-actions">
                <Link to={`/wallets/${encodeURIComponent(wallet.id)}`} className="button button-secondary button-small">Details</Link>
                {explorer && (
                  <a className="button button-secondary button-small" href={explorer} target="_blank" rel="noreferrer">Explorer ↗</a>
                )}
              </div>
            </Panel>
          );
        })}
      </div>

      <CreateWalletDialog open={!demoMode && createOpen} onClose={() => setCreateOpen(false)} />
    </div>
  );
}

export function WalletDetail({ walletId }: { walletId: string }) {
  const { wallets, refresh } = useAppData();
  const [detail, setDetail] = useState<(Wallet & { testnetOnly?: boolean }) | null>(null);
  const [detailError, setDetailError] = useState("");
  const [detailLoading, setDetailLoading] = useState(true);
  const [agents, setAgents] = useState<Agent[]>([]);
  const [agentsError, setAgentsError] = useState("");
  const [policies, setPolicies] = useState<Record<string, unknown>>({});
  const [policiesError, setPoliciesError] = useState("");
  const [recipient, setRecipient] = useState("");
  const [amount, setAmount] = useState("");
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState("");
  const [transferResult, setTransferResult] = useState<unknown>(null);
  const [transferOpen, setTransferOpen] = useState(false);

  async function loadAll() {
    setDetailLoading(true);
    setDetailError("");
    setAgentsError("");
    setPoliciesError("");
    try {
      const response = await apiRequest<{ wallet: Wallet; balance?: Wallet["balance"]; error?: string; testnetOnly?: boolean }>(
        `/wallets/${encodeURIComponent(walletId)}`,
      );
      setDetail({ ...response.wallet, balance: response.balance ?? response.wallet.balance ?? null, testnetOnly: response.testnetOnly });
      if (response.error) setDetailError(response.error);
    } catch (error) {
      setDetailError(errorMessage(error));
      setDetail(null);
    } finally {
      setDetailLoading(false);
    }
    try {
      const response = await apiRequest<{ agents: Agent[] }>(`/agents?walletId=${encodeURIComponent(walletId)}`);
      const list = Array.isArray(response.agents) ? response.agents : [];
      setAgents(list);
      const loaded: Record<string, unknown> = {};
      await Promise.allSettled(list
        .filter((agent) => typeof agent.session_key_address === "string" || typeof agent.sessionKeyAddress === "string")
        .map(async (agent) => {
          const key = agent.session_key_address ?? agent.sessionKeyAddress ?? "";
          try {
            const policy = await apiRequest<Record<string, unknown>>(
              `/policy?walletId=${encodeURIComponent(walletId)}&keyAddress=${encodeURIComponent(key)}`,
            );
            loaded[agent.id] = policy;
          } catch {
            loaded[agent.id] = null; // POLICY_NOT_FOUND and similar
          }
        }));
      setPolicies(loaded);
    } catch (error) {
      setAgentsError(errorMessage(error));
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [walletId]);

  async function prepareTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isDemoMode()) {
      setTransferError("Owner transfers are disabled in local demo mode. Create a sample task to explore the simulated approval flow.");
      return;
    }
    setTransferError("");
    setTransferResult(null);
    setTransferBusy(true);
    try {
      const atomic = parseUnits(amount, 6);
      const result = await apiRequest<unknown>(`/wallets/${encodeURIComponent(walletId)}/transfers/prepare`, {
        method: "POST",
        body: JSON.stringify({ recipient: recipient.trim(), amount: atomic }),
      });
      setTransferResult(result);
      setTransferOpen(true);
      refresh();
    } catch (requestError) {
      setTransferError(errorMessage(requestError));
    } finally {
      setTransferBusy(false);
    }
  }

  const wallet = detail ?? wallets.find((entry) => entry.id === walletId) ?? null;
  const demoMode = isDemoMode();

  return (
    <div className="page">
      <PageHeader
        title="Wallet"
        description={wallet ? shortAddress(wallet.address) : "Loading wallet"}
        actions={<Link to="/wallets" className="button button-secondary">All wallets</Link>}
      />
      {detailError && detail && <Alert kind="info">{detailError}</Alert>}
      {detailError && !detail && <ErrorBlock error={new Error(detailError)} retry={loadAll} />}
      {detailLoading && !detail && <Panel><Loading label="Loading wallet" /></Panel>}

      {wallet && (
        <div className="page-stack">
          <Panel index={1}>
            <div className="panel-top">
              <h2>Account</h2>
              <StatusBadge status={demoMode ? "simulated" : wallet.deployment_status ?? wallet.deploymentStatus ?? undefined} />
            </div>
            <dl className="kv-ledger">
              <div><dt>Wallet ID</dt><dd><code>{wallet.id}</code></dd></div>
              <div>
                <dt>Address</dt>
                <dd className="dd-actions"><code className="break-all">{wallet.address}</code> <CopyButton value={wallet.address} /></dd>
              </div>
              <div><dt>Owner</dt><dd><code className="break-all">{wallet.owner_address ?? wallet.ownerAddress ?? "—"}</code></dd></div>
              <div><dt>Chain ID</dt><dd className="num">{wallet.chain_id ?? wallet.chainId ?? "—"}</dd></div>
              <div><dt>Environment</dt><dd>{wallet.env ?? "—"}</dd></div>
              <div><dt>Deployment</dt><dd>{demoMode ? "Not deployed · local sample" : deploymentLabel(wallet.deployment_status ?? wallet.deploymentStatus).text}</dd></div>
              <div><dt>Deployment tx</dt><dd><code className="break-all">{wallet.deployment_tx_hash ?? "—"}</code></dd></div>
              <div>
                <dt>USDC balance</dt>
                <dd className="num">{wallet.balance ? `${formatAtomic(wallet.balance.atomic, wallet.balance.decimals)} ${wallet.balance.symbol}` : "—"}</dd>
              </div>
            </dl>
            {!isDemoMode() && explorerAddressUrl(wallet.address) && (
              <a className="button button-secondary button-small" href={explorerAddressUrl(wallet.address)!} target="_blank" rel="noreferrer">
                View on BaseScan ↗
              </a>
            )}
          </Panel>

          <Panel index={2}>
            <div className="panel-top"><h2>{demoMode ? "Sample balance" : "Funding"}</h2></div>
            {demoMode ? (
              <Alert kind="info">The displayed 184.27 USDC is illustrative browser data. This sample wallet is not deployed, cannot be funded, and has no connection to Base Sepolia.</Alert>
            ) : (
              <>
                <p className="muted">
                  Base Sepolia is testnet. Fund gas with ETH and operations with test USDC from public faucets (external services — availability is not guaranteed):
                </p>
                <ul className="faucet-list">
                  {FAUCETS.map((faucet) => (
                    <li key={faucet.url}><a href={faucet.url} target="_blank" rel="noreferrer" className="text-button">{faucet.name} ↗</a></li>
                  ))}
                </ul>
              </>
            )}
          </Panel>

          <Panel index={3}>
            <div className="panel-top"><h2>Assigned agents</h2><Link to="/agents" className="text-button">Manage</Link></div>
            {agentsError && <Alert kind="info">{agentsError}</Alert>}
            {agents.length === 0 ? (
              <Empty title="No agents on this wallet" action={<Link to="/agents" className="button button-secondary">Add an agent</Link>}>
                Agents hold session keys scoped to this account&apos;s policy.
              </Empty>
            ) : (
              <ul className="simple-list">
                {agents.map((agent) => (
                  <li key={agent.id}>
                    <Link to={`/agents/${encodeURIComponent(agent.id)}`} className="row-link">
                      <strong>{agent.name}</strong>
                      <StatusBadge status={agent.status} />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel index={4}>
            <div className="panel-top"><h2>Policy overview</h2><span className="muted small">Latest cached policy per session key</span></div>
            {agents.length === 0 && <p className="muted">No session keys — no policies to show.</p>}
            {agents.map((agent) => {
              const key = agent.session_key_address ?? agent.sessionKeyAddress ?? "";
              const policy = policies[agent.id];
              return (
                <div key={agent.id} className="policy-block">
                  <p><strong>{agent.name}</strong> <code className="muted">{truncateMiddle(key, 8, 6)}</code></p>
                  {policy === undefined ? <Loading label="Loading policy" /> : policy === null ? (
                    <p className="muted small">No policy cached for this key yet (HTTP 404 from the policy endpoint).</p>
                  ) : (
                    <details>
                      <summary>Policy v{String((policy as { version?: unknown }).version ?? "?")} · <code>{String((policy as { policyHash?: unknown }).policyHash ?? "").slice(0, 18)}…</code></summary>
                      <pre className="json-block">{JSON.stringify((policy as { policy?: unknown }).policy, null, 2)}</pre>
                    </details>
                  )}
                </div>
              );
            })}
            {policiesError && <Alert kind="info">{policiesError}</Alert>}
          </Panel>

          {!isDemoMode() && <Panel index={5}>
            <div className="panel-top"><h2>Prepare owner transfer</h2></div>
            <p className="muted">Prepares an unsigned USDC transfer call for owner signature. Nothing is submitted here.</p>
            {transferError && <Alert>{transferError}</Alert>}
            <form className="form-grid" onSubmit={prepareTransfer}>
              <label className="form-span-2">
                Recipient address
                <input value={recipient} onChange={(event) => setRecipient(event.target.value)} placeholder="0x…" pattern="^0x[0-9a-fA-F]{40}$" spellCheck={false} required />
              </label>
              <label>
                Amount (USDC)
                <input type="number" inputMode="decimal" min="0.000001" step="0.000001" value={amount} onChange={(event) => setAmount(event.target.value)} required />
              </label>
              <div className="form-actions">
                <button className="button button-primary" type="submit" disabled={transferBusy}>{transferBusy ? "Preparing…" : "Prepare transfer"}</button>
              </div>
            </form>
          </Panel>}
        </div>
      )}

      <Modal open={transferOpen} onClose={() => setTransferOpen(false)} title="Prepared transfer call">
        <Alert kind="info">Owner must sign this in their wallet — AEGIS does not sign for you.</Alert>
        {transferResult !== null && <pre className="json-block">{JSON.stringify(transferResult, null, 2)}</pre>}
      </Modal>
    </div>
  );
}

export { FAUCETS };
