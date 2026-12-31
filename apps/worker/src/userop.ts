import { getAddress, parseEventLogs, recoverAddress, type Address, type Hex, type Log } from "viem";
import { getUserOperationHash, type UserOperation } from "viem/account-abstraction";

export const EntryPointUserOperationEventAbi = [
  {
    type: "event",
    name: "UserOperationEvent",
    inputs: [
      { indexed: true, name: "userOpHash", type: "bytes32" },
      { indexed: true, name: "sender", type: "address" },
      { indexed: true, name: "paymaster", type: "address" },
      { indexed: false, name: "nonce", type: "uint256" },
      { indexed: false, name: "success", type: "bool" },
      { indexed: false, name: "actualGasCost", type: "uint256" },
      { indexed: false, name: "actualGasUsed", type: "uint256" },
    ],
  },
] as const;

export function userOperationHash(input: {
  chainId: number;
  entryPoint: Address;
  userOperation: UserOperation<"0.7">;
}): Hex {
  return getUserOperationHash({
    chainId: input.chainId,
    entryPointAddress: input.entryPoint,
    entryPointVersion: "0.7",
    userOperation: input.userOperation,
  });
}

export async function verifyOwnerUserOperation(input: {
  ownerAddress: string;
  chainId: number;
  entryPoint: Address;
  userOperation: UserOperation<"0.7">;
}): Promise<boolean> {
  if (!/^0x[0-9a-fA-F]{130}$/.test(input.userOperation.signature)) return false;
  try {
    const signer = await recoverAddress({
      hash: userOperationHash(input),
      signature: input.userOperation.signature,
    });
    return getAddress(signer) === getAddress(input.ownerAddress);
  } catch {
    return false;
  }
}

export function matchesUserOperationHash(actual: unknown, expected: Hex): actual is string {
  return typeof actual === "string" && /^0x[0-9a-fA-F]{64}$/.test(actual) &&
    actual.toLowerCase() === expected.toLowerCase();
}

export function findUserOperationReceiptEvent(input: {
  logs: readonly Log[];
  entryPoint: Address;
  userOpHash: Hex;
  sender: Address;
}): { success: boolean; actualGasCost: bigint; actualGasUsed: bigint } | null {
  const events = parseEventLogs({
    abi: EntryPointUserOperationEventAbi,
    logs: input.logs as never[],
    eventName: "UserOperationEvent",
    strict: false,
  }) as unknown as Array<{
    address: string;
    args: {
      userOpHash: string;
      sender: string;
      success: boolean;
      actualGasCost: bigint;
      actualGasUsed: bigint;
    };
  }>;
  const matching = events.filter((event) =>
    event.address.toLowerCase() === input.entryPoint.toLowerCase() &&
    event.args.userOpHash.toLowerCase() === input.userOpHash.toLowerCase(),
  );
  if (matching.length !== 1) return null;
  const event = matching[0]!;
  if (getAddress(event.args.sender) !== getAddress(input.sender)) return null;
  return {
    success: event.args.success,
    actualGasCost: event.args.actualGasCost,
    actualGasUsed: event.args.actualGasUsed,
  };
}

export type VerifiedBundlerUserOperationReceipt =
  | {
      valid: true;
      transactionHash: Hex;
      success: boolean;
      actualGasCost: bigint;
      actualGasUsed: bigint;
    }
  | {
      valid: false;
      error:
        | "BUNDLER_RECEIPT_INVALID"
        | "BUNDLER_RECEIPT_HASH_MISMATCH"
        | "BUNDLER_RECEIPT_SENDER_MISMATCH"
        | "BUNDLER_RECEIPT_TRANSACTION_MISMATCH"
        | "USEROP_RECEIPT_EVENT_MISMATCH";
    };

/** Cross-check the bundler's claim against the independent chain receipt and EntryPoint event. */
export function verifyBundlerUserOperationReceipt(input: {
  bundlerReceipt: unknown;
  chainReceipt: {
    transactionHash: Hex;
    blockNumber: bigint;
    status: "success" | "reverted";
    logs: readonly Log[];
  };
  entryPoint: Address;
  userOpHash: Hex;
  sender: Address;
}): VerifiedBundlerUserOperationReceipt {
  if (!input.bundlerReceipt || typeof input.bundlerReceipt !== "object") {
    return { valid: false, error: "BUNDLER_RECEIPT_INVALID" };
  }
  const receipt = input.bundlerReceipt as {
    userOpHash?: unknown;
    sender?: unknown;
    success?: unknown;
    receipt?: { transactionHash?: unknown; blockNumber?: unknown };
  };
  const transactionHash = receipt.receipt?.transactionHash;
  const blockNumber = receipt.receipt?.blockNumber;
  if (
    typeof transactionHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(transactionHash) ||
    typeof blockNumber !== "string" || !/^0x(?:0|[1-9a-fA-F][0-9a-fA-F]*)$/.test(blockNumber) ||
    typeof receipt.success !== "boolean"
  ) {
    return { valid: false, error: "BUNDLER_RECEIPT_INVALID" };
  }
  if (!matchesUserOperationHash(receipt.userOpHash, input.userOpHash)) {
    return { valid: false, error: "BUNDLER_RECEIPT_HASH_MISMATCH" };
  }
  if (typeof receipt.sender !== "string") {
    return { valid: false, error: "BUNDLER_RECEIPT_SENDER_MISMATCH" };
  }
  try {
    if (getAddress(receipt.sender) !== getAddress(input.sender)) {
      return { valid: false, error: "BUNDLER_RECEIPT_SENDER_MISMATCH" };
    }
  } catch {
    return { valid: false, error: "BUNDLER_RECEIPT_SENDER_MISMATCH" };
  }
  if (
    transactionHash.toLowerCase() !== input.chainReceipt.transactionHash.toLowerCase() ||
    BigInt(blockNumber) !== input.chainReceipt.blockNumber ||
    input.chainReceipt.status !== "success"
  ) {
    return { valid: false, error: "BUNDLER_RECEIPT_TRANSACTION_MISMATCH" };
  }

  const event = findUserOperationReceiptEvent({
    logs: input.chainReceipt.logs,
    entryPoint: input.entryPoint,
    userOpHash: input.userOpHash,
    sender: input.sender,
  });
  if (!event || event.success !== receipt.success) {
    return { valid: false, error: "USEROP_RECEIPT_EVENT_MISMATCH" };
  }
  return {
    valid: true,
    transactionHash: transactionHash.toLowerCase() as Hex,
    success: event.success,
    actualGasCost: event.actualGasCost,
    actualGasUsed: event.actualGasUsed,
  };
}
