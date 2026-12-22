import {
  useEffect,
  useId,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from "react";
import { getAddress, type Address, type Hex, type EIP1193Provider } from "viem";
import { getUserOperationHash } from "viem/account-abstraction";
import { ApiError, apiRequest, errorMessage, prettyJson } from "./api";
import { useRouter } from "./router";
import { Link } from "./router";

export function Alert({ children, kind = "error" }: { children: ReactNode; kind?: "error" | "info" | "success" | "warning" }) {
  return <div className={`alert alert-${kind}`} role={kind === "error" ? "alert" : "status"}>{children}</div>;
}

export function Skeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="skeleton-stack" role="status" aria-label="Loading">
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="skeleton" style={{ ["--w" as string]: `${[92, 74, 84, 58][index % 4]}%` }} />
      ))}
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty-state">
      <h3>{title}</h3>
      {children && <p>{children}</p>}
      {action}
    </div>
  );
}

const STATUS_GROUPS: Record<string, "good" | "warn" | "bad" | "neutral"> = {
  active: "good",
  deployed: "good",
  allow: "good",
  confirmed: "good",
  ok: "good",
  approved: "good",
  success: "good",
  succeeded: "good",
  completed: "good",
  survived: "good",
  configured: "good",
  running: "good",
  approved_simulation: "good",
  pass: "good",
  pending: "warn",
  pending_approval: "warn",
  approval_required: "warn",
  included: "warn",
  unavailable: "warn",
  queued: "warn",
  planning: "warn",
  waiting_for_payment: "warn",
  waiting_for_approval: "warn",
  resuming: "warn",
  needs_approval: "warn",
  "counterfactual-undeployed": "warn",
  undeployed: "warn",
  submitted: "warn",
  degraded: "warn",
  proposal_only: "warn",
  denied: "bad",
  denied_simulation: "bad",
  deny: "bad",
  blocked: "bad",
  revoked: "bad",
  frozen: "bad",
  failed: "bad",
  dead: "bad",
  died: "bad",
};

const STATUS_LABELS: Record<string, string> = {
  ok: "Operational",
  allow: "Allowed",
  deny: "Blocked",
  needs_approval: "Held for owner",
  approval_required: "Needs owner",
  pending_approval: "Awaiting approval",
  waiting_for_approval: "Awaiting approval",
  waiting_for_payment: "Awaiting payment",
  approved_simulation: "Approved (demo)",
  denied_simulation: "Denied (demo)",
  "counterfactual-undeployed": "Not deployed yet",
  proposal_only: "Proposal only",
};

function statusLabel(value: string): string {
  const text = STATUS_LABELS[value] ?? value.replace(/[_-]/g, " ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function StatusBadge({ status, prefix }: { status: string | null | undefined; prefix?: string }) {
  const value = typeof status === "string" && status.length > 0 ? status : "unknown";
  const group = STATUS_GROUPS[value] ?? "neutral";
  return (
    <span className={`badge badge-${group}`}>
      {prefix ? `${prefix} ` : ""}
      {statusLabel(value)}
    </span>
  );
}

export function CopyButton({ value, label = "Copy", className = "" }: { value: string; label?: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => { if (timer.current !== null) window.clearTimeout(timer.current); }, []);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const area = document.createElement("textarea");
      area.value = value;
      area.style.position = "fixed";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      document.execCommand("copy");
      area.remove();
    }
    setCopied(true);
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1800);
  }
  return (
    <button type="button" className={`text-button copy-button ${className}`} onClick={() => void copy()}>
      <span aria-live="polite">{copied ? "Copied" : label}</span>
    </button>
  );
}

export function Modal({
  open,
  onClose,
  title,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const onCancel = (event: Event) => { event.preventDefault(); onClose(); };
    const onBackdrop = (event: ReactMouseEvent<HTMLDialogElement>) => {
      if (event.target === dialog) onClose();
    };
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("click", onBackdrop as never);
    return () => {
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("click", onBackdrop as never);
    };
  }, [onClose]);
  return (
    <dialog ref={ref} className="modal" aria-labelledby={headingId}>
      <div className="modal-body">
        <div className="modal-head">
          <h2 id={headingId} className="modal-title">{title}</h2>
          <button type="button" className="button button-secondary button-small" onClick={onClose}>Close</button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function JsonBlock({ value, compact = false }: { value: unknown; compact?: boolean }) {
  return <pre className="json-block" tabIndex={0}>{compact ? JSON.stringify(value) : prettyJson(value)}</pre>;
}

export function PageHeader({ title, description, actions }: { title: string; description?: ReactNode; actions?: ReactNode }) {
  useEffect(() => { document.title = `${title} · AEGIS`; }, [title]);
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p className="muted page-desc">{description}</p>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </header>
  );
}

export function Panel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <section className={`panel ${className}`}>{children}</section>;
}

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div className="loading-block" role="status">
      <span className="loading-spinner" aria-hidden="true" />
      <span>{label}…</span>
    </div>
  );
}

export function ErrorBlock({ error, retry }: { error: unknown; retry?: () => void }) {
  const status = error instanceof ApiError ? error.status : null;
  return (
    <Alert>
      <span>{errorMessage(error)}</span>
      {status !== null && <span className="muted"> (HTTP {status})</span>}
      {retry && (
        <>
          {" "}
          <button type="button" className="text-button" onClick={retry}>Retry</button>
        </>
      )}
    </Alert>
  );
}

export interface PreparedCall {
  to: string;
  value: string;
  data: string;
}

interface OwnerUserOperation {
  sender: Address;
  nonce: Hex;
  factory?: Address;
  factoryData?: Hex;
  callData: Hex;
  callGasLimit: Hex;
  verificationGasLimit: Hex;
  preVerificationGas: Hex;
  maxFeePerGas: Hex;
  maxPriorityFeePerGas: Hex;
  signature: Hex;
}

interface OwnerUserOperationPreparation {
  walletId: string;
  ownerAddress: Address;
  chainId: number;
  entryPoint: Address;
  transactionId: string | null;
  deployment: string;
  userOperation: OwnerUserOperation;
}

interface OwnerUserOperationReceipt {
  status?: string;
  receipt?: string;
  transactionHash?: string;
  confirmations?: string;
  finalized?: boolean;
}

function operationHash(operation: OwnerUserOperation, entryPoint: Address, chainId: number): Hex {
  return getUserOperationHash({
    userOperation: {
      ...operation,
      nonce: BigInt(operation.nonce),
      callGasLimit: BigInt(operation.callGasLimit),
      verificationGasLimit: BigInt(operation.verificationGasLimit),
      preVerificationGas: BigInt(operation.preVerificationGas),
      maxFeePerGas: BigInt(operation.maxFeePerGas),
      maxPriorityFeePerGas: BigInt(operation.maxPriorityFeePerGas),
    },
    entryPointAddress: entryPoint,
    entryPointVersion: "0.7",
    chainId,
  });
}

function paddedGas(value: Hex): Hex {
  const gas = BigInt(value);
  return `0x${((gas * 120n) / 100n + 1_000n).toString(16)}`;
}

async function assertConnectedOwner(
  provider: EIP1193Provider,
  ownerAddress: Address,
  chainId: number,
  requestAccess: boolean,
): Promise<void> {
  const [accountsResult, chainResult] = await Promise.all([
    provider.request({ method: requestAccess ? "eth_requestAccounts" : "eth_accounts" }),
    provider.request({ method: "eth_chainId" }),
  ]);
  if (typeof chainResult !== "string" || !/^0x[0-9a-f]+$/i.test(chainResult) || Number(BigInt(chainResult)) !== chainId) {
    throw new Error(`Switch the connected wallet to chain ${chainId} before signing.`);
  }
  if (!Array.isArray(accountsResult) || !accountsResult.some((account) =>
    typeof account === "string" && /^0x[0-9a-fA-F]{40}$/.test(account) && getAddress(account) === getAddress(ownerAddress),
  )) {
    throw new Error("Connect the owner account for this Aegis wallet before signing.");
  }
}

async function signOwnerUserOperation(
  provider: EIP1193Provider,
  ownerAddress: Address,
  entryPoint: Address,
  chainId: number,
  operation: OwnerUserOperation,
): Promise<Hex> {
  await assertConnectedOwner(provider, ownerAddress, chainId, true);
  const hash = operationHash(operation, entryPoint, chainId);
  const signature: unknown = await provider.request({ method: "eth_sign", params: [ownerAddress, hash] });
  if (typeof signature !== "string" || !/^0x[0-9a-fA-F]{130}$/.test(signature)) {
    throw new Error("The wallet did not return a 65-byte raw UserOperation signature. No operation was submitted.");
  }
  return signature as Hex;
}

export function OwnerUserOperationDialog({
  open,
  onClose,
  walletId,
  ownerAddress,
  call,
  transactionId,
  contextNote,
  onSubmitted,
  summary,
  title = "Sign and submit owner operation",
}: {
  open: boolean;
  onClose: () => void;
  walletId: string;
  ownerAddress: string;
  call: PreparedCall | null;
  transactionId?: string;
  contextNote?: string;
  onSubmitted?: () => void;
  /** What the call does, in plain terms. Shown above the raw call. */
  summary?: ReactNode;
  title?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [userOpHash, setUserOpHash] = useState("");
  const [receipt, setReceipt] = useState<OwnerUserOperationReceipt | null>(null);

  useEffect(() => {
    if (open) {
      setBusy(false);
      setError("");
      setUserOpHash("");
      setReceipt(null);
    }
  }, [open, walletId, call?.data]);

  async function syncReceipt(hash: string): Promise<OwnerUserOperationReceipt> {
    const result = await apiRequest<OwnerUserOperationReceipt>(`/userops/${encodeURIComponent(hash)}/sync`, {
      method: "POST",
      body: "{}",
    });
    setReceipt(result);
    return result;
  }

  async function signAndSubmit() {
    setError("");
    setBusy(true);
    try {
      if (!call) throw new Error("No prepared owner call is available.");
      if (!/^0x[0-9a-fA-F]{40}$/.test(ownerAddress)) throw new Error("The wallet owner address is invalid.");
      const provider = window.ethereum;
      if (!provider) throw new Error("No browser wallet was detected. Connect the owner wallet to continue.");
      const prepared = await apiRequest<OwnerUserOperationPreparation>(`/wallets/${encodeURIComponent(walletId)}/userops/prepare`, {
        method: "POST",
        body: JSON.stringify({ call, ...(transactionId ? { transactionId } : {}) }),
      });
      let operation = prepared.userOperation;
      let signed = false;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        operation = {
          ...operation,
          signature: await signOwnerUserOperation(
            provider, prepared.ownerAddress, prepared.entryPoint, prepared.chainId, operation,
          ),
        };
        const estimate = await apiRequest<{ gas: Pick<OwnerUserOperation, "callGasLimit" | "verificationGasLimit" | "preVerificationGas"> }>(
          "/gateway/userop/estimate",
          {
            method: "POST",
            body: JSON.stringify({
              walletId,
              chainId: prepared.chainId,
              entryPoint: prepared.entryPoint,
              userOperation: operation,
            }),
          },
        );
        const nextGas = {
          callGasLimit: paddedGas(estimate.gas.callGasLimit),
          verificationGasLimit: paddedGas(estimate.gas.verificationGasLimit),
          preVerificationGas: paddedGas(estimate.gas.preVerificationGas),
        };
        if (nextGas.callGasLimit === operation.callGasLimit &&
            nextGas.verificationGasLimit === operation.verificationGasLimit &&
            nextGas.preVerificationGas === operation.preVerificationGas) {
          signed = true;
          break;
        }
        operation = { ...operation, ...nextGas, signature: "0x" };
      }
      if (!signed) throw new Error("The bundler gas estimate did not stabilize. Nothing was relayed; try again.");

      await assertConnectedOwner(provider, prepared.ownerAddress, prepared.chainId, false)
        .catch(() => { throw new Error("The wallet account or network changed before relay. Nothing was submitted."); });
      const submitted = await apiRequest<{ userOpHash: string; status: string }>("/gateway/userop", {
        method: "POST",
        body: JSON.stringify({
          walletId,
          chainId: prepared.chainId,
          entryPoint: prepared.entryPoint,
          ...(prepared.transactionId ? { transactionId: prepared.transactionId } : {}),
          userOperation: operation,
        }),
      });
      setUserOpHash(submitted.userOpHash);
      onSubmitted?.();

      for (let attempt = 0; attempt < 5; attempt += 1) {
        try {
          const current = await syncReceipt(submitted.userOpHash);
          if (current.status === "confirmed" || current.status === "failed") break;
        } catch {
          // Receipt sync can be temporarily unavailable; keep the submitted hash visible for manual retry.
          break;
        }
        if (attempt < 4) await new Promise((resolve) => window.setTimeout(resolve, 3_000));
      }
    } catch (requestError) {
      setError(errorMessage(requestError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={busy ? () => undefined : onClose} title={title}>
      <div className="dialog-stack">
        {call && (
          <>
            {summary}
            {contextNote && <p>{contextNote}</p>}
            <Alert kind="info">Your browser wallet signs the raw ERC-4337 UserOperation hash, which it cannot decode for you. Check the call here first. The owner private key never leaves your wallet.</Alert>
            <dl className="kv-ledger kv-single">
              <div><dt>Wallet</dt><dd><code className="break-all">{walletId}</code></dd></div>
              <div><dt>Owner</dt><dd><code className="break-all">{ownerAddress}</code></dd></div>
              <div><dt>Call target</dt><dd><code className="break-all">{call.to}</code></dd></div>
              <div><dt>Value (wei)</dt><dd className="num">{call.value}</dd></div>
              <div><dt>Call data</dt><dd><code className="break-all calldata">{call.data}</code></dd></div>
            </dl>
          </>
        )}
        {error && <Alert>{error}</Alert>}
        {userOpHash && (
          <>
            <Alert kind={receipt?.status === "confirmed" ? "success" : receipt?.status === "failed" ? "error" : "info"}>
              {receipt?.status === "confirmed" ? "UserOperation confirmed after the API verified the chain receipt." :
                receipt?.status === "failed" ? "The API verified a failed chain receipt." :
                  `UserOperation ${receipt?.status ?? "submitted"}; confirmation is not yet verified.`}
            </Alert>
            <dl className="kv-ledger">
              <div><dt>UserOperation hash</dt><dd><code className="break-all">{userOpHash}</code></dd></div>
              {receipt?.transactionHash && <div><dt>Transaction</dt><dd><code className="break-all">{receipt.transactionHash}</code></dd></div>}
              {receipt?.confirmations && <div><dt>Confirmations</dt><dd className="num">{receipt.confirmations}</dd></div>}
            </dl>
            <button className="button button-secondary" type="button" disabled={busy} onClick={() => void syncReceipt(userOpHash).catch((syncError: unknown) => setError(errorMessage(syncError)))}>
              Check receipt again
            </button>
          </>
        )}
        {!userOpHash && (
          <button className="button button-primary" type="button" disabled={busy || !call} onClick={() => void signAndSubmit()}>
            {busy ? "Signing, estimating, and relaying…" : "Sign and submit"}
          </button>
        )}
      </div>
    </Modal>
  );
}

export function OwnerSignDialog({
  open,
  onClose,
  call,
  contextNote,
  title = "Owner signature required",
}: {
  open: boolean;
  onClose: () => void;
  call: PreparedCall | null;
  contextNote?: string;
  title?: string;
}) {
  return (
    <Modal open={open} onClose={onClose} title={title}>
      {call && (
        <div className="sign-call">
          <Alert kind="info">Owner must sign this in their wallet — AEGIS does not sign for you.</Alert>
          {contextNote && <p className="muted">{contextNote}</p>}
          <dl className="kv-ledger">
            <div><dt>Send to</dt><dd><code className="break-all">{call.to}</code> <CopyButton value={call.to} /></dd></div>
            <div><dt>Value (wei)</dt><dd className="num">{call.value}</dd></div>
            <div>
              <dt>Calldata</dt>
              <dd><code className="break-all calldata">{call.data}</code></dd>
            </div>
          </dl>
          <div className="modal-actions-inline">
            <CopyButton value={call.data} label="Copy calldata" />
            <CopyButton value={JSON.stringify(call)} label="Copy call JSON" />
          </div>
          <p className="muted small">Status stays pending until the signed transaction is confirmed and receipt sync reports it. Nothing is submitted by this dashboard.</p>
        </div>
      )}
    </Modal>
  );
}

export function useSessionGuard(onExpired: (message: string) => void) {
  const { navigate } = useRouter();
  return (error: unknown): boolean => {
    if (error instanceof ApiError && error.status === 401) {
      onExpired("Your session expired. Sign in again to continue.");
      navigate("/login", { replace: true });
      return true;
    }
    return false;
  };
}

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement>;

export function RefLink({ to, children }: { to: string; children: ReactNode }) {
  return <Link to={to} className="button button-primary">{children}</Link>;
}

export async function logout(): Promise<void> {
  await apiRequest<{ ok: boolean }>("/auth/logout", { method: "POST", body: "{}" });
}
