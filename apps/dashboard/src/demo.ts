import type { Agent, Approval, Wallet } from "./types";
import type { EventRow } from "./events";
import { issueHeldReceipt, moveReceiptInTime, type Receipt, type RiskRecord, type SampleReceipt } from "./passport";
import samples from "./samples.json";

export const DEMO_WALLET_ID = "demo-wallet-prakhar-01";
export const DEMO_BUDGET_AGENT_ID = "demo-agent-budget-keeper";
const LEGACY_FOOD_AGENT_ID = "demo-agent-food-runner";

const MODE_KEY = "aegis.local-demo.enabled";
const DATA_KEY = "aegis.local-demo.workspace.v2";
const OLD_DATA_KEY = "aegis.local-demo.workspace.v1";
const SAMPLE_RECEIPTS = samples.receipts as unknown as SampleReceipt[];
const SAMPLE_POLICY = SAMPLE_RECEIPTS[0].passport;
const DEMO_USER = { id: "demo-user-prakhar", email: "prakhar.demo@aegis.local" };
const DEMO_WALLET: Wallet = {
  id: DEMO_WALLET_ID,
  address: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
  owner_address: "0x1111111111111111111111111111111111111111",
  chain_id: 84532,
  env: "local simulation",
  deployment_status: "simulated",
  created_at: 1_795_000_000,
  balance: { token: "USDC", symbol: "USDC", decimals: 6, atomic: "184270000" },
};

interface DemoAgent extends Agent {
  wallet_id: string;
  priority?: string;
}

interface DemoTransaction {
  id: string;
  wallet_id: string;
  agent_id: string;
  recipient: string;
  amount: string;
  status: string;
  source: string;
  merchant?: string;
  created_at: number;
  tx_hash: null;
  userop_hash: null;
  task_id?: string;
  task_title?: string;
}

interface DemoEvent extends EventRow {
  wallet_id: string;
  agent_id: string;
  target: string;
  amount: string;
}

interface DemoTask {
  id: string;
  wallet_id: string;
  agent_id: string;
  title: string;
  goal: string;
  task_type?: string;
  status: string;
  max_budget: string;
  budget_spent: string;
  created_at: number;
  result_json: string;
  events: Array<Record<string, unknown>>;
  approval_request_id?: string;
  merchant?: string;
  payment_amount?: string;
}

interface DemoState {
  agents: DemoAgent[];
  approvals: Approval[];
  transactions: DemoTransaction[];
  events: DemoEvent[];
  tasks: DemoTask[];
  nextRequestId: number;
}

const unixNow = () => Math.floor(Date.now() / 1000);

function makeEvent(input: Pick<DemoEvent, "agent_id" | "kind" | "decision" | "reason" | "target" | "amount">): DemoEvent {
  return { id: `demo-event-${crypto.randomUUID()}`, ts: unixNow(), wallet_id: DEMO_WALLET_ID, ...input };
}

/** Mirrors the event row the gateway stores for a decision, plus the receipt body itself. */
function receiptEvent(receipt: Receipt, merchant: string, risk: RiskRecord | null): DemoEvent {
  return {
    id: `demo-event-${crypto.randomUUID()}`,
    ts: receipt.issuedAt,
    wallet_id: DEMO_WALLET_ID,
    agent_id: DEMO_BUDGET_AGENT_ID,
    kind: "gateway_intent",
    target: String(receipt.intent.target),
    amount: receipt.intent.amount,
    decision: receipt.evaluation.result,
    reason: receipt.intent.reason ?? null,
    trace_json: JSON.stringify({
      policyEvaluation: receipt.evaluation,
      risk,
      recipient: receipt.intent.recipient,
      effectiveLimits: { perTxLimit: receipt.policy.limits.perTx, dailyLimit: receipt.policy.limits.daily, frozen: false },
    }),
    passport_hash: receipt.passportHash,
    passport: receipt,
    merchant,
  };
}

function seedReceipts(now: number) {
  let head: string | null = null;
  return SAMPLE_RECEIPTS.map((sample) => {
    const moved = moveReceiptInTime(sample, now - samples.recordedAt, head);
    head = moved.passport.passportHash;
    return { ...moved, merchant: sample.merchant };
  });
}

function makeBudgetAgent(): DemoAgent {
  return {
    id: DEMO_BUDGET_AGENT_ID,
    wallet_id: DEMO_WALLET_ID,
    name: "Budget Keeper",
    session_key_address: "0x2222222222222222222222222222222222222222",
    wallet_address: DEMO_WALLET.address,
    chain_id: 84532,
    profile: "scripted-safe",
    status: "active",
    created_at: unixNow() - 86_400 * 4,
  };
}

function createInitialState(): DemoState {
  const now = unixNow();
  const budgetAgent = makeBudgetAgent();
  const [harbor, northstar, injection, held] = seedReceipts(now);
  const payment = (id: string, item: typeof held, status: string): DemoTransaction => ({
    id, wallet_id: DEMO_WALLET_ID, agent_id: budgetAgent.id, recipient: item.passport.intent.recipient, merchant: item.merchant,
    amount: item.passport.intent.amount, status, source: "agent-gateway", created_at: item.passport.issuedAt, tx_hash: null, userop_hash: null,
  });
  const approval: Approval = {
    id: "demo-approval-7001",
    request_id: "7001",
    agent_id: budgetAgent.id,
    target: String(held.passport.intent.target),
    amount: held.passport.intent.amount,
    reason: held.passport.intent.reason ?? "",
    status: "pending",
    created_at: held.passport.issuedAt,
    expires_at: now + 86_400,
    merchant: held.merchant,
    passport_hash: held.passport.passportHash,
  };
  return {
    agents: [budgetAgent],
    approvals: [approval],
    transactions: [
      payment("demo-tx-7001", held, "pending_approval"),
      payment("demo-tx-8101", northstar, "simulated"),
      payment("demo-tx-8102", harbor, "simulated"),
    ],
    events: [held, injection, northstar, harbor].map((item) => receiptEvent(item.passport, item.merchant, item.risk)),
    tasks: [{
      id: "demo-task-9001",
      wallet_id: DEMO_WALLET_ID,
      agent_id: budgetAgent.id,
      title: "Check weekly grocery availability",
      goal: "Compare approved grocery vendors and report price changes. Ask the owner before purchasing from a new vendor.",
      status: "completed",
      max_budget: "5000000",
      budget_spent: "0",
      created_at: now - 86_400,
      result_json: JSON.stringify({ summary: "Three demo vendors checked; no purchase made." }),
      events: [
        { id: "demo-task-event-1", sequence_number: 1, event_type: "task_started", status: "running", message: "Started local demo task.", tool_name: "browse", created_at: now - 86_400 },
        { id: "demo-task-event-2", sequence_number: 2, event_type: "task_completed", status: "completed", message: "Availability report saved. No funds moved.", created_at: now - 86_400 + 75 },
      ],
    }],
    nextRequestId: 7002,
  };
}

function readState(): DemoState {
  if (typeof window === "undefined") return createInitialState();
  try {
    const raw = window.localStorage.getItem(DATA_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DemoState>;
      const initial = createInitialState();
      return {
        ...initial,
        ...parsed,
        agents: (Array.isArray(parsed.agents) ? parsed.agents : initial.agents).filter((agent) => agent.id !== LEGACY_FOOD_AGENT_ID),
        approvals: (Array.isArray(parsed.approvals) ? parsed.approvals : initial.approvals).filter((approval) => approval.agent_id !== LEGACY_FOOD_AGENT_ID),
        transactions: (Array.isArray(parsed.transactions) ? parsed.transactions : initial.transactions).filter((transaction) => transaction.agent_id !== LEGACY_FOOD_AGENT_ID),
        events: (Array.isArray(parsed.events) ? parsed.events : initial.events).filter((event) => event.agent_id !== LEGACY_FOOD_AGENT_ID),
        tasks: (Array.isArray(parsed.tasks) ? parsed.tasks : initial.tasks).filter((task) => task.agent_id !== LEGACY_FOOD_AGENT_ID),
        nextRequestId: typeof parsed.nextRequestId === "number" ? parsed.nextRequestId : initial.nextRequestId,
      };
    }
  } catch {
    // Fall back to the in-memory starter data if browser storage is unavailable.
  }
  return createInitialState();
}

let memoryState: DemoState | null = null;
let memoryMode = false;

function getState(): DemoState {
  if (memoryState) return memoryState;
  memoryState = readState();
  return memoryState;
}

function saveState(state: DemoState): DemoState {
  memoryState = state;
  try {
    window.localStorage.setItem(DATA_KEY, JSON.stringify(state));
  } catch {
    // The current tab still supports the demo without persistent storage.
  }
  return state;
}

export function startDemoMode(): void {
  memoryMode = true;
  try {
    window.localStorage.setItem(MODE_KEY, "1");
    window.localStorage.removeItem(OLD_DATA_KEY);
    if (!window.localStorage.getItem(DATA_KEY)) saveState(createInitialState());
  } catch {
    memoryState = memoryState ?? createInitialState();
  }
}

export function stopDemoMode(): void {
  memoryMode = false;
  try {
    window.localStorage.removeItem(MODE_KEY);
    window.localStorage.removeItem(DATA_KEY);
  } catch {
    // The demo is still disabled for this tab.
  }
  memoryState = null;
}

export function isDemoMode(): boolean {
  if (typeof window === "undefined") return false;
  try { return window.localStorage.getItem(MODE_KEY) === "1" || memoryMode; } catch { return memoryMode; }
}

export function getDemoUser() {
  return DEMO_USER;
}

export function getDemoWallets(): Wallet[] {
  return [{ ...DEMO_WALLET }];
}

function agentPolicy(agent: DemoAgent) {
  return {
    version: SAMPLE_POLICY.policy.version,
    policyHash: SAMPLE_POLICY.policyHash,
    txHash: null,
    createdAt: agent.created_at,
    policy: SAMPLE_POLICY.policy,
  };
}

function parseBody(options: RequestInit): Record<string, unknown> {
  if (typeof options.body !== "string") return {};
  try {
    const body: unknown = JSON.parse(options.body);
    return body && typeof body === "object" ? body as Record<string, unknown> : {};
  } catch { return {}; }
}

/** A recorded run of the real simulator. The demo has no simulation service, so form inputs do not change it. */
function recordedRun(id: string) {
  return { id, ...samples.simulation, passports: [], recorded: true };
}

export function handleDemoRequest(path: string, options: RequestInit = {}): { handled: boolean; value?: unknown; status?: number } {
  const url = new URL(path, "http://aegis.demo");
  const pathname = url.pathname.replace(/\/$/, "") || "/";
  const method = (options.method ?? "GET").toUpperCase();
  const state = getState();
  const body = parseBody(options);

  if (method === "GET" && pathname === "/auth/me") return { handled: true, value: { user: DEMO_USER, expiresAt: null } };
  if (method === "POST" && pathname === "/auth/logout") return { handled: true, value: { ok: true } };
  if (method === "GET" && pathname === "/health") return { handled: true, value: { service: "aegis-demo", status: "ok", environment: "LOCAL SIMULATION", timestamp: new Date().toISOString(), chain: { configured: false, submission: "disabled in demo" }, services: { localDemo: true, baseSepoliaRpc: false, bundler: false } } };
  if (method === "GET" && pathname === "/wallets") return { handled: true, value: { wallets: getDemoWallets() } };
  if (method === "GET" && pathname === `/wallets/${DEMO_WALLET_ID}`) return { handled: true, value: { wallet: DEMO_WALLET, balance: DEMO_WALLET.balance, testnetOnly: true } };
  if (method === "GET" && pathname === "/agents") {
    const walletId = url.searchParams.get("walletId");
    return { handled: true, value: { agents: state.agents.filter((agent) => !walletId || agent.wallet_id === walletId) } };
  }
  if (method === "GET" && pathname === "/transactions") {
    const walletId = url.searchParams.get("walletId");
    return { handled: true, value: { transactions: state.transactions.filter((row) => !walletId || row.wallet_id === walletId) } };
  }
  if (method === "GET" && pathname === "/approvals") {
    const walletId = url.searchParams.get("walletId");
    return { handled: true, value: { approvals: walletId && walletId !== DEMO_WALLET_ID ? [] : state.approvals } };
  }
  const approvalAction = pathname.match(/^\/approvals\/([^/]+)\/(approve|deny|whitelist)$/);
  if (method === "POST" && approvalAction) {
    const [, requestId, action] = approvalAction;
    const approval = state.approvals.find((item) => String(item.request_id) === requestId || item.id === requestId);
    if (!approval) return { handled: true, value: { error: "APPROVAL_NOT_FOUND" }, status: 404 };
    const status = action === "deny" ? "denied" : "approved";
    const updated = { ...approval, status, decided_by: DEMO_USER.id, decided_at: unixNow(), decision_tx: null };
    const nextApprovals = state.approvals.map((item) => item.id === approval.id ? updated : item);
    const nextTransactions = state.transactions.map((item) => item.id === `demo-tx-${requestId}` ? { ...item, status: action === "deny" ? "denied_simulation" : "approved_simulation" } : item);
    const decisionMessage = action === "deny"
      ? "Owner denial recorded in this browser. The task will not continue and no transaction was sent."
      : "Owner approval recorded in this browser. The task was not executed and no transaction was sent.";
    const decisionEvent = makeEvent({ agent_id: approval.agent_id ?? DEMO_BUDGET_AGENT_ID, kind: action === "deny" ? "approval_denied" : "approval_approved", decision: action === "deny" ? "deny" : "allow", reason: decisionMessage, amount: approval.amount, target: approval.target });
    const linkedTask = approval.task_id ? state.tasks.find((task) => task.id === approval.task_id) : undefined;
    const nextTasks = linkedTask
      ? state.tasks.map((task) => task.id === linkedTask.id ? {
        ...task,
        status: action === "deny" ? "denied_simulation" : "approved_simulation",
        events: [...task.events, {
          id: `demo-task-event-${crypto.randomUUID()}`,
          sequence_number: task.events.length + 1,
          event_type: action === "deny" ? "approval_denied_simulation" : "approval_granted_simulation",
          status: action === "deny" ? "denied_simulation" : "approved_simulation",
          message: decisionMessage,
          tool_name: "request_approval",
          created_at: unixNow(),
        }],
      } : task)
      : state.tasks;
    saveState({ ...state, approvals: nextApprovals, transactions: nextTransactions, tasks: nextTasks, events: [decisionEvent, ...state.events] });
    return { handled: true, value: { approval: updated, simulated: true } };
  }
  if (method === "GET" && pathname === "/events") {
    return { handled: true, value: { events: state.events.filter((event) => !url.searchParams.get("walletId") || event.wallet_id === url.searchParams.get("walletId")) } };
  }
  const policyMatch = pathname === "/policy" ? url.searchParams.get("keyAddress") : null;
  if (method === "GET" && policyMatch) {
    const agent = state.agents.find((item) => (item.session_key_address ?? item.sessionKeyAddress) === policyMatch);
    return { handled: true, value: agent ? agentPolicy(agent) : { error: "POLICY_NOT_FOUND" }, status: agent ? 200 : 404 };
  }
  const agentTasks = pathname.match(/^\/agents\/([^/]+)\/tasks$/);
  if (agentTasks && method === "GET") return { handled: true, value: { tasks: state.tasks.filter((task) => task.agent_id === agentTasks[1]) } };
  if (agentTasks && method === "POST") {
    const agent = state.agents.find((item) => item.id === agentTasks[1]);
    if (!agent) return { handled: true, value: { error: "AGENT_NOT_FOUND" }, status: 404 };
    const now = unixNow();
    const taskId = `demo-task-${crypto.randomUUID()}`;
    const title = String(body.title ?? "Demo task");
    const taskType = typeof body.taskType === "string" ? body.taskType : "general";
    const maxBudget = String(body.maxBudget ?? "0");
    const isFoodTask = taskType === "food";
    const merchant = typeof body.merchant === "string" && body.merchant.trim() ? body.merchant.trim().slice(0, 80) : "Harvest Bowl";
    const paymentAmount = typeof body.paymentAmount === "string" ? body.paymentAmount : "";
    if (isFoodTask && (!/^\d+$/.test(paymentAmount) || BigInt(paymentAmount) <= 0n)) {
      return { handled: true, value: { error: "INVALID_DEMO_AMOUNT" }, status: 400 };
    }
    if (isFoodTask && BigInt(paymentAmount) > BigInt(maxBudget)) {
      return { handled: true, value: { error: "DEMO_PAYMENT_EXCEEDS_TASK_BUDGET" }, status: 422 };
    }
    const events: Array<Record<string, unknown>> = [{
      id: `demo-task-event-${crypto.randomUUID()}`,
      sequence_number: 1,
      event_type: isFoodTask ? "task_created" : "task_queued",
      status: isFoodTask ? "waiting_for_approval" : "queued",
      message: isFoodTask
        ? "Food task created in local sample mode. No agent service was called."
        : "Queued in local sample mode. No agent service was called.",
      created_at: now,
    }];
    const task: DemoTask = {
      id: taskId,
      wallet_id: DEMO_WALLET_ID,
      agent_id: agent.id,
      title,
      goal: String(body.goal ?? ""),
      task_type: taskType,
      status: isFoodTask ? "waiting_for_approval" : "queued",
      max_budget: maxBudget,
      budget_spent: "0",
      created_at: now,
      result_json: "{}",
      events,
    };
    if (isFoodTask) {
      const requestId = String(state.nextRequestId);
      const target = "0x7777777777777777777777777777777777777777";
      const reason = `${title} from ${merchant}.`;
      const receipts = state.events.flatMap((event) => event.passport ? [event.passport] : []);
      const head = receipts.reduce((latest, item) => item.sequence > latest.sequence ? item : latest, receipts[0]);
      const receipt = issueHeldReceipt(SAMPLE_RECEIPTS[SAMPLE_RECEIPTS.length - 1].passport, {
        sequence: head.sequence + 1,
        previousHash: head.passportHash,
        at: now,
        recipient: target,
        amount: paymentAmount,
        reason,
        intentId: `demo-intent-${requestId}`,
      });
      const approval: Approval = {
        id: `demo-approval-${requestId}`,
        request_id: requestId,
        agent_id: agent.id,
        target: String(receipt.intent.target),
        amount: paymentAmount,
        reason,
        status: "pending",
        created_at: now,
        expires_at: now + 86_400,
        task_id: taskId,
        merchant,
        passport_hash: receipt.passportHash,
      };
      const transaction: DemoTransaction = {
        id: `demo-tx-${requestId}`,
        wallet_id: DEMO_WALLET_ID,
        agent_id: agent.id,
        recipient: target,
        amount: paymentAmount,
        status: "pending_approval",
        source: "agent-gateway",
        merchant,
        task_id: taskId,
        task_title: title,
        created_at: now,
        tx_hash: null,
        userop_hash: null,
      };
      const paymentEvent = receiptEvent(receipt, merchant, null);
      task.approval_request_id = requestId;
      task.merchant = merchant;
      task.payment_amount = paymentAmount;
      task.events.push({
        id: `demo-task-event-${crypto.randomUUID()}`,
        sequence_number: 2,
        event_type: "waiting_for_approval",
        status: "waiting_for_approval",
        message: `Simulated request ${requestId} for ${merchant} is pending. No payment was sent.`,
        tool_name: "request_approval",
        created_at: now,
      });
      saveState({
        ...state,
        approvals: [approval, ...state.approvals],
        transactions: [transaction, ...state.transactions],
        events: [paymentEvent, ...state.events],
        tasks: [task, ...state.tasks],
        nextRequestId: state.nextRequestId + 1,
      });
      return { handled: true, value: { task, approval, demo: true } };
    }
    saveState({ ...state, tasks: [task, ...state.tasks] });
    return { handled: true, value: { task, demo: true } };
  }
  const taskEvents = pathname.match(/^\/tasks\/([^/]+)\/events$/);
  if (taskEvents && method === "GET") {
    const task = state.tasks.find((item) => item.id === taskEvents[1]);
    return { handled: true, value: { events: task?.events ?? [] } };
  }
  const taskCancel = pathname.match(/^\/tasks\/([^/]+)\/cancel$/);
  if (taskCancel && method === "POST") {
    const task = state.tasks.find((item) => item.id === taskCancel[1]);
    if (task) saveState({ ...state, tasks: state.tasks.map((item) => item.id === task.id ? { ...item, status: "cancelled" } : item) });
    return { handled: true, value: { ok: true, simulated: true } };
  }
  const agentDetail = pathname.match(/^\/agents\/([^/]+)$/);
  if (agentDetail && method === "GET") {
    const agent = state.agents.find((item) => item.id === agentDetail[1]);
    return agent ? { handled: true, value: { agent } } : { handled: true, value: { error: "AGENT_NOT_FOUND" }, status: 404 };
  }
  if (method === "POST" && pathname === "/sim/runs") return { handled: true, value: { id: "demo-recorded-run-42", simulationOnly: true } };
  const simRun = pathname.match(/^\/sim\/runs\/([^/]+)$/);
  if (method === "GET" && simRun) return { handled: true, value: recordedRun(simRun[1]) };

  return { handled: false };
}
