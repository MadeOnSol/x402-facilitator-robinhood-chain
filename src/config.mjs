/** Configuration and public chain constants. Every secret comes from the environment or a file. */
import { readFileSync } from "node:fs";
import { defineChain, isAddress } from "viem";

export const CHAIN_ID = 4663;
/** x402 network identifier (CAIP-2). */
export const X402_NETWORK = `eip155:${CHAIN_ID}`;

const PUBLIC_RPC = "https://rpc.mainnet.chain.robinhood.com";
/** RPC used for reads: balance, nonce, simulation and receipts. */
export const RPC_URL = process.env.RPC_URL || PUBLIC_RPC;
/** RPC used to broadcast. Set it separately when RPC_URL is a read-only node. */
export const PUBLISH_RPC_URL = process.env.PUBLISH_RPC_URL || PUBLIC_RPC;

export const robinhoodChain = defineChain({
  id: CHAIN_ID,
  name: "Robinhood Chain",
  nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
  rpcUrls: { default: { http: [RPC_URL] } },
});

/** USDG (Global Dollar), 6 decimals, supports EIP-3009. */
export const USDG_ADDRESS = "0x5fc5360d0400a0fd4f2af552add042d716f1d168";
export const USDG_DOMAIN = {
  name: "Global Dollar",
  version: "1",
  chainId: CHAIN_ID,
  verifyingContract: USDG_ADDRESS,
};

/** EIP-3009 typed data: this is what the payer signs. */
export const TRANSFER_WITH_AUTHORIZATION_TYPES = {
  TransferWithAuthorization: [
    { name: "from", type: "address" },
    { name: "to", type: "address" },
    { name: "value", type: "uint256" },
    { name: "validAfter", type: "uint256" },
    { name: "validBefore", type: "uint256" },
    { name: "nonce", type: "bytes32" },
  ],
};

export const USDG_ABI = [
  {
    type: "function", name: "transferWithAuthorization", stateMutability: "nonpayable",
    inputs: [
      { name: "from", type: "address" }, { name: "to", type: "address" }, { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" }, { name: "validBefore", type: "uint256" }, { name: "nonce", type: "bytes32" },
      { name: "v", type: "uint8" }, { name: "r", type: "bytes32" }, { name: "s", type: "bytes32" },
    ],
    outputs: [],
  },
  { type: "function", name: "authorizationState", stateMutability: "view",
    inputs: [{ name: "authorizer", type: "address" }, { name: "nonce", type: "bytes32" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "balanceOf", stateMutability: "view",
    inputs: [{ name: "account", type: "address" }], outputs: [{ type: "uint256" }] },
];

export const PORT = Number(process.env.PORT ?? 3009);
export const BIND_HOST = process.env.BIND_HOST || "127.0.0.1";
export const CONFIRMATIONS = Number(process.env.CONFIRMATIONS || 1);
export const CLOCK_SKEW_S = Number(process.env.CLOCK_SKEW_S || 5);

/** Smallest payment in USDG base units. Keep it above your gas cost, or small payments drain the relayer. */
export const MIN_AMOUNT = BigInt(process.env.MIN_AMOUNT || 20_000);
/** Bearer token for /verify and /settle. Required when the server is not on loopback. */
export const API_KEY = process.env.API_KEY || "";

/** Wallets this facilitator settles to. Anything else is refused, so nobody can spend your gas. */
export const PAY_TO = (process.env.PAY_TO || "").split(",").map((a) => a.trim().toLowerCase()).filter(Boolean);
for (const a of PAY_TO) if (!isAddress(a)) throw new Error("PAY_TO contains an invalid address");

/** Key of the relayer: a wallet that only holds ETH for gas. */
export function relayerKey() {
  if (process.env.RELAYER_KEY) return process.env.RELAYER_KEY.trim();
  if (process.env.RELAYER_KEY_FILE) return readFileSync(process.env.RELAYER_KEY_FILE, "utf8").trim();
  throw new Error("Set RELAYER_KEY_FILE or RELAYER_KEY");
}
