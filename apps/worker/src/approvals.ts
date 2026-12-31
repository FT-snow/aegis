import { AegisAccountAbi } from "@aegis/kit";
import { encodeFunctionData, getAddress, type Address, type Hex } from "viem";

export type ApprovalAction = "approve" | "deny" | "whitelist";

const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000" as Address;

/** Build the exact owner-signed self-call; the UserOperation wraps this in execute(). */
export function buildOwnerApprovalCall(input: {
  accountAddress: string;
  action: ApprovalAction;
  requestId: bigint;
  recipient?: string;
}): { to: Address; value: "0"; data: Hex } {
  if (input.requestId <= 0n) throw new RangeError("Approval request ID must be positive");

  let data: Hex;
  if (input.action === "approve") {
    data = encodeFunctionData({ abi: AegisAccountAbi, functionName: "approve", args: [input.requestId] });
  } else if (input.action === "deny") {
    data = encodeFunctionData({ abi: AegisAccountAbi, functionName: "deny", args: [input.requestId] });
  } else {
    data = encodeFunctionData({
      abi: AegisAccountAbi,
      functionName: "approveAndAllow",
      args: [input.requestId, input.recipient ? getAddress(input.recipient) : ZERO_ADDRESS],
    });
  }

  return { to: getAddress(input.accountAddress), value: "0", data };
}
