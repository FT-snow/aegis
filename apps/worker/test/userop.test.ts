import assert from "node:assert/strict";
import test from "node:test";
import { privateKeyToAccount } from "viem/accounts";
import { decodeFunctionData, encodeAbiParameters, getAddress, keccak256, toBytes, type Address, type Hex, type Log } from "viem";
import { AegisAccountAbi, entryPoint07Address } from "@aegis/kit";
import { buildOwnerApprovalCall } from "../src/approvals.js";
import {
  matchesUserOperationHash,
  userOperationHash,
  verifyBundlerUserOperationReceipt,
  verifyOwnerUserOperation,
} from "../src/userop.js";
import type { UserOperation } from "viem/account-abstraction";

const owner = privateKeyToAccount(`0x${"0".repeat(63)}1`);
const other = privateKeyToAccount(`0x${"0".repeat(63)}2`);
const entryPoint = getAddress(entryPoint07Address);
const operationHashAddress = "0x0000000000000000000000000000000000000042" as Address;
const expectedHash = `0x${"ab".repeat(32)}` as Hex;
const transactionHash = `0x${"cd".repeat(32)}` as Hex;

function operation(signature: Hex = "0x"): UserOperation<"0.7"> {
  return {
    sender: owner.address,
    nonce: 7n,
    callData: "0x12345678",
    callGasLimit: 100_000n,
    verificationGasLimit: 150_000n,
    preVerificationGas: 30_000n,
    maxFeePerGas: 2_000_000_000n,
    maxPriorityFeePerGas: 1_000_000_000n,
    signature,
  };
}

async function signedOperation(): Promise<UserOperation<"0.7">> {
  const unsigned = operation();
  const hash = userOperationHash({ chainId: 84532, entryPoint, userOperation: unsigned });
  return { ...unsigned, signature: await owner.sign({ hash }) };
}

function userOperationEvent(input: {
  hash?: Hex;
  sender?: Address;
  success?: boolean;
  entryPoint?: Address;
} = {}): Log {
  const hash = input.hash ?? expectedHash;
  const sender = input.sender ?? operationHashAddress;
  const paymaster = "0x0000000000000000000000000000000000000000";
  const topicAddress = (address: string) => `0x${address.slice(2).toLowerCase().padStart(64, "0")}` as Hex;
  const topics = [
    keccak256(toBytes("UserOperationEvent(bytes32,address,address,uint256,bool,uint256,uint256)")),
    hash,
    topicAddress(sender),
    topicAddress(paymaster),
  ] as const;
  const data = encodeAbiParameters(
    [{ type: "uint256" }, { type: "bool" }, { type: "uint256" }, { type: "uint256" }],
    [7n, input.success ?? true, 123_456n, 78_901n],
  );
  return {
    topics,
    data,
    address: input.entryPoint ?? entryPoint,
    blockHash: `0x${"11".repeat(32)}`,
    blockNumber: 22n,
    logIndex: 0,
    transactionHash,
    transactionIndex: 0,
    removed: false,
  } as unknown as Log;
}

function bundlerReceipt(overrides: Record<string, unknown> = {}) {
  return {
    userOpHash: expectedHash,
    sender: operationHashAddress,
    success: true,
    receipt: { transactionHash, blockNumber: "0x16" },
    ...overrides,
  };
}

test("owner signature recovers only for the exact raw ERC-4337 hash", async () => {
  const signed = await signedOperation();
  assert.equal(await verifyOwnerUserOperation({
    ownerAddress: owner.address,
    chainId: 84532,
    entryPoint,
    userOperation: signed,
  }), true);
  assert.equal(await verifyOwnerUserOperation({
    ownerAddress: other.address,
    chainId: 84532,
    entryPoint,
    userOperation: signed,
  }), false);
  assert.equal(await verifyOwnerUserOperation({
    ownerAddress: owner.address,
    chainId: 84532,
    entryPoint,
    userOperation: { ...signed, maxFeePerGas: signed.maxFeePerGas + 1n },
  }), false);
  assert.equal(await verifyOwnerUserOperation({
    ownerAddress: owner.address,
    chainId: 31337,
    entryPoint,
    userOperation: signed,
  }), false);
  assert.equal(await verifyOwnerUserOperation({
    ownerAddress: owner.address,
    chainId: 84532,
    entryPoint: operationHashAddress,
    userOperation: signed,
  }), false);
  assert.equal(await verifyOwnerUserOperation({
    ownerAddress: owner.address,
    chainId: 84532,
    entryPoint,
    userOperation: { ...signed, signature: "0x" },
  }), false);
  assert.equal(await verifyOwnerUserOperation({
    ownerAddress: owner.address,
    chainId: 84532,
    entryPoint,
    userOperation: { ...signed, signature: `0x${"00".repeat(65)}` },
  }), false);
});

test("bundler operation hashes are exact 32-byte, case-insensitive matches", () => {
  assert.equal(matchesUserOperationHash(expectedHash.toUpperCase().replace("0X", "0x"), expectedHash), true);
  assert.equal(matchesUserOperationHash(`0x${"00".repeat(32)}`, expectedHash), false);
  assert.equal(matchesUserOperationHash("0x1234", expectedHash), false);
  assert.equal(matchesUserOperationHash(null, expectedHash), false);
});

test("bundler receipt must match the chain receipt and EntryPoint event", () => {
  const verified = verifyBundlerUserOperationReceipt({
    bundlerReceipt: bundlerReceipt(),
    chainReceipt: { transactionHash, blockNumber: 22n, status: "success", logs: [userOperationEvent()] },
    entryPoint,
    userOpHash: expectedHash,
    sender: operationHashAddress,
  });
  assert.deepEqual(verified, {
    valid: true,
    transactionHash,
    success: true,
    actualGasCost: 123_456n,
    actualGasUsed: 78_901n,
  });

  const wrongHash = verifyBundlerUserOperationReceipt({
    bundlerReceipt: bundlerReceipt({ userOpHash: `0x${"ef".repeat(32)}` }),
    chainReceipt: { transactionHash, blockNumber: 22n, status: "success", logs: [userOperationEvent()] },
    entryPoint,
    userOpHash: expectedHash,
    sender: operationHashAddress,
  });
  assert.deepEqual(wrongHash, { valid: false, error: "BUNDLER_RECEIPT_HASH_MISMATCH" });

  const wrongTransaction = verifyBundlerUserOperationReceipt({
    bundlerReceipt: bundlerReceipt({ receipt: { transactionHash: `0x${"ee".repeat(32)}`, blockNumber: "0x16" } }),
    chainReceipt: { transactionHash, blockNumber: 22n, status: "success", logs: [userOperationEvent()] },
    entryPoint,
    userOpHash: expectedHash,
    sender: operationHashAddress,
  });
  assert.deepEqual(wrongTransaction, { valid: false, error: "BUNDLER_RECEIPT_TRANSACTION_MISMATCH" });

  const mismatchedEvent = verifyBundlerUserOperationReceipt({
    bundlerReceipt: bundlerReceipt(),
    chainReceipt: { transactionHash, blockNumber: 22n, status: "success", logs: [] },
    entryPoint,
    userOpHash: expectedHash,
    sender: operationHashAddress,
  });
  assert.deepEqual(mismatchedEvent, { valid: false, error: "USEROP_RECEIPT_EVENT_MISMATCH" });

  const mismatchedSuccess = verifyBundlerUserOperationReceipt({
    bundlerReceipt: bundlerReceipt({ success: false }),
    chainReceipt: { transactionHash, blockNumber: 22n, status: "success", logs: [userOperationEvent()] },
    entryPoint,
    userOpHash: expectedHash,
    sender: operationHashAddress,
  });
  assert.deepEqual(mismatchedSuccess, { valid: false, error: "USEROP_RECEIPT_EVENT_MISMATCH" });
});

test("owner approval actions encode only the requested account method and arguments", () => {
  const accountAddress = "0x00000000000000000000000000000000000000a1";
  const recipient = "0x00000000000000000000000000000000000000b2";
  const approve = buildOwnerApprovalCall({ accountAddress, action: "approve", requestId: 42n });
  assert.equal(approve.to, getAddress(accountAddress));
  assert.equal(approve.value, "0");
  assert.deepEqual(decodeFunctionData({ abi: AegisAccountAbi, data: approve.data }), {
    functionName: "approve",
    args: [42n],
  });

  const deny = buildOwnerApprovalCall({ accountAddress, action: "deny", requestId: 42n });
  assert.deepEqual(decodeFunctionData({ abi: AegisAccountAbi, data: deny.data }), {
    functionName: "deny",
    args: [42n],
  });

  const allow = buildOwnerApprovalCall({ accountAddress, action: "whitelist", requestId: 42n, recipient });
  assert.equal(allow.to, getAddress(accountAddress));
  assert.equal(allow.value, "0");
  assert.deepEqual(decodeFunctionData({ abi: AegisAccountAbi, data: allow.data }), {
    functionName: "approveAndAllow",
    args: [42n, getAddress(recipient)],
  });

  const noRecipient = buildOwnerApprovalCall({ accountAddress, action: "whitelist", requestId: 42n });
  assert.deepEqual(decodeFunctionData({ abi: AegisAccountAbi, data: noRecipient.data }), {
    functionName: "approveAndAllow",
    args: [42n, "0x0000000000000000000000000000000000000000"],
  });
  assert.throws(() => buildOwnerApprovalCall({ accountAddress, action: "approve", requestId: 0n }), /positive/);
});
