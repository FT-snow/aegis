import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createClient } from "@libsql/client";
import { app } from "../src/index.js";
import { hashAgentCredential, hashOpaqueToken, registerTestDatabase } from "../src/auth.js";
import type { Env } from "../src/env.js";

const userId = "00000000-0000-4000-8000-000000000001";
const walletId = "00000000-0000-4000-8000-000000000002";
const agentId = "00000000-0000-4000-8000-000000000003";
const sessionToken = "owner-session-token-0123456789abcdef0123456789abcdef";
const csrfToken = "owner-csrf-token-0123456789abcdef0123456789abcdef";
const agentToken = "agent-credential-0123456789abcdef0123456789abcdef";
const pepper = "test-agent-token-pepper-that-is-at-least-32-bytes-long";

async function makeHarness() {
  const directory = await mkdtemp(join(tmpdir(), "aegis-tasks-test-"));
  const databaseUrl = `file:${join(directory, "test.db")}`;
  const seedDb = createClient({ url: databaseUrl });
  const initialSchema = await readFile(new URL("../migrations/0001_initial.sql", import.meta.url), "utf8");
  const taskSchema = await readFile(new URL("../migrations/0002_tasks.sql", import.meta.url), "utf8");
  await seedDb.executeMultiple(initialSchema);
  await seedDb.executeMultiple(taskSchema);
  const now = Math.floor(Date.now() / 1_000);
  await seedDb.execute({
    sql: "INSERT INTO users (id, email, password_hash, salt, created_at) VALUES (?, ?, 'test', 'test', ?)",
    args: [userId, "owner@example.test", now],
  });
  await seedDb.execute({
    sql: `INSERT INTO sessions (id, user_id, token_hash, csrf_hash, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [crypto.randomUUID(), userId, await hashOpaqueToken(sessionToken), await hashOpaqueToken(csrfToken), now, now + 3_600],
  });
  await seedDb.execute({
    sql: `INSERT INTO wallets (id, user_id, chain_id, address, owner_address, env, created_at)
          VALUES (?, ?, 84532, ?, ?, 'testnet', ?)`,
    args: [walletId, userId, "0x0000000000000000000000000000000000000011", "0x0000000000000000000000000000000000000022", now],
  });
  await seedDb.execute({
    sql: `INSERT INTO agents
          (id, wallet_id, name, session_key_address, profile, status, token_hash, created_at)
          VALUES (?, ?, 'Task test agent', ?, 'scripted-safe', 'active', ?, ?)`,
    args: [agentId, walletId, "0x0000000000000000000000000000000000000033", await hashAgentCredential({ AGENT_TOKEN_PEPPER: pepper }, agentToken), now],
  });
  await seedDb.close();
  const unregisterDatabase = registerTestDatabase(databaseUrl, () => createClient({ url: databaseUrl }) as never);

  const env = {
    APP_ENV: "local",
    LAB_ENABLED: "false",
    ALLOWED_CHAIN_IDS: "84532",
    TURSO_DATABASE_URL: databaseUrl,
    TURSO_AUTH_TOKEN: "local-test-token",
    AGENT_TOKEN_PEPPER: pepper,
    PASSPORT_LEDGER: {} as DurableObjectNamespace,
    SIM_RUNS: {} as DurableObjectNamespace,
    RATE_LIMITER: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: async () => Response.json({ allowed: true }) }),
    } as unknown as DurableObjectNamespace,
    WALLET_ROOMS: {} as DurableObjectNamespace,
  } as Env;
  const ownerHeaders = {
    Cookie: `__Host-aegis_session=${sessionToken}; aegis_csrf=${csrfToken}`,
    "X-CSRF-Token": csrfToken,
    "Content-Type": "application/json",
  };
  const agentHeaders = { Authorization: `Bearer ${agentToken}`, "Content-Type": "application/json" };
  return {
    env,
    ownerHeaders,
    agentHeaders,
    close: async () => {
      unregisterDatabase();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

function taskBody(overrides: Record<string, unknown> = {}) {
  return {
    title: "Check the report",
    goal: "Read the requested report and summarize it without exceeding the task budget.",
    maxBudget: "3000000",
    allowedTools: ["get_balance", "get_policy", "pay"],
    approvalRequired: true,
    ...overrides,
  };
}

test("owner and agent task routes persist task state and append events", async (t) => {
  const harness = await makeHarness();
  t.after(harness.close);

  const create = await app.request(`/api/agents/${agentId}/tasks`, {
    method: "POST",
    headers: harness.ownerHeaders,
    body: JSON.stringify(taskBody()),
  }, harness.env);
  assert.equal(create.status, 201);
  const created = await create.json() as { task: { id: string; status: string; budget_spent: string; allowed_tools: string[] } };
  assert.equal(created.task.status, "queued");
  assert.equal(created.task.budget_spent, "0");
  assert.deepEqual(created.task.allowed_tools, ["get_balance", "get_policy", "pay"]);

  const list = await app.request(`/api/agents/${agentId}/tasks`, { headers: harness.ownerHeaders }, harness.env);
  assert.equal(list.status, 200);
  assert.equal((await list.json() as { tasks: Array<{ id: string }> }).tasks[0]?.id, created.task.id);

  const claim = await app.request("/api/agent/tasks/claim", {
    method: "POST",
    headers: harness.agentHeaders,
    body: "{}",
  }, harness.env);
  assert.equal(claim.status, 200);
  assert.equal((await claim.json() as { task: { id: string; status: string } }).task.status, "running");

  const report = await app.request(`/api/agent/tasks/${created.task.id}/events`, {
    method: "POST",
    headers: harness.agentHeaders,
    body: JSON.stringify({ eventType: "tool_started", toolName: "get_policy", message: "Reading the task policy." }),
  }, harness.env);
  assert.equal(report.status, 200);
  assert.match((await report.json() as { report: string }).report, /agent-reported/);

  const complete = await app.request(`/api/agent/tasks/${created.task.id}/events`, {
    method: "POST",
    headers: harness.agentHeaders,
    body: JSON.stringify({ eventType: "completed", message: "The requested summary is ready.", result: "Summary attached." }),
  }, harness.env);
  assert.equal(complete.status, 200);
  assert.equal((await complete.json() as { status: string }).status, "completed");

  const events = await app.request(`/api/tasks/${created.task.id}/events`, { headers: harness.ownerHeaders }, harness.env);
  assert.equal(events.status, 200);
  const eventRows = (await events.json() as { events: Array<{ event_type: string }> }).events;
  assert.deepEqual(eventRows.map((event) => event.event_type), ["task_queued", "agent_claimed", "tool_started", "agent_reported_completion"]);

  const terminalClaim = await app.request("/api/agent/tasks/claim", {
    method: "POST",
    headers: harness.agentHeaders,
    body: "{}",
  }, harness.env);
  assert.deepEqual(await terminalClaim.json(), { task: null });
});

test("owner cancellation is immediate for queued tasks and cooperative after claim", async (t) => {
  const harness = await makeHarness();
  t.after(harness.close);

  const createQueued = await app.request(`/api/agents/${agentId}/tasks`, {
    method: "POST", headers: harness.ownerHeaders, body: JSON.stringify(taskBody()),
  }, harness.env);
  const queued = await createQueued.json() as { task: { id: string } };
  const cancelQueued = await app.request(`/api/tasks/${queued.task.id}/cancel`, {
    method: "POST", headers: harness.ownerHeaders, body: "{}",
  }, harness.env);
  assert.equal(cancelQueued.status, 200);
  assert.deepEqual(await cancelQueued.json(), {
    taskId: queued.task.id, status: "cancelled", cancellationRequested: true, immediate: true,
  });

  const createRunning = await app.request(`/api/agents/${agentId}/tasks`, {
    method: "POST", headers: harness.ownerHeaders, body: JSON.stringify(taskBody()),
  }, harness.env);
  const running = await createRunning.json() as { task: { id: string } };
  await app.request("/api/agent/tasks/claim", {
    method: "POST", headers: harness.agentHeaders, body: "{}",
  }, harness.env);
  const cancelRunning = await app.request(`/api/tasks/${running.task.id}/cancel`, {
    method: "POST", headers: harness.ownerHeaders, body: "{}",
  }, harness.env);
  assert.equal(cancelRunning.status, 200);
  assert.deepEqual(await cancelRunning.json(), {
    taskId: running.task.id, status: "running", cancellationRequested: true, immediate: false,
  });

  const cancelledReport = await app.request(`/api/agent/tasks/${running.task.id}/events`, {
    method: "POST", headers: harness.agentHeaders,
    body: JSON.stringify({ eventType: "cancelled", message: "Stopped after the owner cancellation request." }),
  }, harness.env);
  assert.equal(cancelledReport.status, 200);
  assert.equal((await cancelledReport.json() as { status: string }).status, "cancelled");
});

test("task routes reject invalid budgets, disallowed tools, and unauthenticated access", async (t) => {
  const harness = await makeHarness();
  t.after(harness.close);

  const invalid = await app.request(`/api/agents/${agentId}/tasks`, {
    method: "POST", headers: harness.ownerHeaders,
    body: JSON.stringify(taskBody({ maxBudget: "0", allowedTools: ["shell"] })),
  }, harness.env);
  assert.equal(invalid.status, 400);

  const unauthorized = await app.request(`/api/agents/${agentId}/tasks`, {}, harness.env);
  assert.equal(unauthorized.status, 401);
  assert.equal((await unauthorized.json() as { error: string }).error, "AUTH_REQUIRED");
});
