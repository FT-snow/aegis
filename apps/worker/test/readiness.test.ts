import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createClient } from "@libsql/client";
import { entryPoint07Address } from "@aegis/kit";
import { app } from "../src/index.js";
import { hashOpaqueToken, registerTestDatabase } from "../src/auth.js";
import type { Env } from "../src/env.js";

const userId = "00000000-0000-4000-8000-000000000001";
const walletId = "00000000-0000-4000-8000-000000000002";
const sessionToken = "readiness-session-token-0123456789abcdef0123456789";
const csrfToken = "readiness-csrf-token-0123456789abcdef0123456789abcdef";

async function makeHarness() {
  const directory = await mkdtemp(join(tmpdir(), "aegis-readiness-test-"));
  const databaseUrl = `file:${join(directory, "test.db")}`;
  const seedDb = createClient({ url: databaseUrl });
  await seedDb.executeMultiple(`
    CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL, password_hash TEXT NOT NULL, salt TEXT NOT NULL, created_at INTEGER NOT NULL);
    CREATE TABLE sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, token_hash TEXT NOT NULL, csrf_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, revoked_at INTEGER);
  `);
  const now = Math.floor(Date.now() / 1_000);
  await seedDb.execute({
    sql: "INSERT INTO users (id, email, password_hash, salt, created_at) VALUES (?, ?, 'test', 'test', ?)",
    args: [userId, "readiness@example.test", now],
  });
  await seedDb.execute({
    sql: `INSERT INTO sessions (id, user_id, token_hash, csrf_hash, created_at, expires_at)
          VALUES (?, ?, ?, ?, ?, ?)`,
    args: [crypto.randomUUID(), userId, await hashOpaqueToken(sessionToken), await hashOpaqueToken(csrfToken), now, now + 3_600],
  });
  await seedDb.close();
  const unregisterDatabase = registerTestDatabase(databaseUrl, () => createClient({ url: databaseUrl }) as never);
  const env = {
    APP_ENV: "local",
    ALLOWED_CHAIN_IDS: "84532",
    TURSO_DATABASE_URL: databaseUrl,
    TURSO_AUTH_TOKEN: "local-test-token",
    PASSPORT_LEDGER: {} as DurableObjectNamespace,
    SIM_RUNS: {} as DurableObjectNamespace,
    RATE_LIMITER: {
      idFromName: (name: string) => name,
      get: () => ({ fetch: async () => Response.json({ allowed: true }) }),
    } as unknown as DurableObjectNamespace,
    WALLET_ROOMS: {} as DurableObjectNamespace,
  } as Env;
  const headers = {
    Cookie: `__Host-aegis_session=${sessionToken}; aegis_csrf=${csrfToken}`,
    "X-CSRF-Token": csrfToken,
    "Content-Type": "application/json",
  };
  return {
    env,
    headers,
    close: async () => {
      unregisterDatabase();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

const emptySignedOperation = {
  sender: "0x0000000000000000000000000000000000000011",
  nonce: "0x0",
  callData: "0x",
  callGasLimit: "0x1",
  verificationGasLimit: "0x1",
  preVerificationGas: "0x1",
  maxFeePerGas: "0x2",
  maxPriorityFeePerGas: "0x1",
  signature: "0x",
};

test("owner chain routes fail with a specific missing RPC or bundler configuration error", async (t) => {
  const harness = await makeHarness();
  t.after(harness.close);

  const routes = [
    {
      path: "/api/gateway/userop",
      method: "POST",
      body: {
        walletId,
        chainId: 84532,
        entryPoint: entryPoint07Address,
        userOperation: emptySignedOperation,
      },
    },
    {
      path: "/api/gateway/userop/estimate",
      method: "POST",
      body: {
        walletId,
        chainId: 84532,
        entryPoint: entryPoint07Address,
        userOperation: emptySignedOperation,
      },
    },
    {
      path: `/api/wallets/${walletId}/userops/prepare`,
      method: "POST",
      body: { call: { to: "0x0000000000000000000000000000000000000022", value: "0", data: "0x" } },
    },
    {
      path: `/api/userops/0x${"1".repeat(64)}/sync`,
      method: "POST",
      body: undefined,
    },
  ] as const;

  for (const route of routes) {
    for (const missing of ["rpc", "bundler"] as const) {
      const requestEnv = {
        ...harness.env,
        ...(missing === "bundler" ? { RPC_URL: "https://rpc.invalid" } : {}),
      };
      const response = await app.request(route.path, {
        method: route.method,
        headers: harness.headers,
        ...(route.body ? { body: JSON.stringify(route.body) } : {}),
      }, requestEnv);
      assert.equal(response.status, 503, `${route.path} should fail closed when ${missing} config is absent`);
      assert.deepEqual(await response.json(), {
        error: missing === "rpc" ? "RPC_NOT_CONFIGURED" : "BUNDLER_NOT_CONFIGURED",
      });
    }
  }
});
