/**
 * Read-only check against Robinhood Chain, no funds needed. Signs an authorization with a new
 * empty wallet; "insufficient USDG balance" proves the signature and the chain reads work.
 */
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

process.env.PAY_TO = "0x1111111111111111111111111111111111111111";
const { USDG_DOMAIN, TRANSFER_WITH_AUTHORIZATION_TYPES, USDG_ADDRESS, X402_NETWORK } = await import("../src/config.mjs");
const { verify } = await import("../src/facilitator.mjs");

const account = privateKeyToAccount(generatePrivateKey());
const to = process.env.PAY_TO;
const nonce = `0x${Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("hex")}`;
const validBefore = Math.floor(Date.now() / 1000) + 3600;
const signature = await account.signTypedData({
  domain: USDG_DOMAIN, types: TRANSFER_WITH_AUTHORIZATION_TYPES, primaryType: "TransferWithAuthorization",
  message: { from: account.address, to, value: 20000n, validAfter: 0n, validBefore: BigInt(validBefore), nonce },
});
const result = await verify({
  paymentPayload: { payload: { signature, authorization: { from: account.address, to, value: "20000", validAfter: "0", validBefore: String(validBefore), nonce } } },
  paymentRequirements: { network: X402_NETWORK, asset: USDG_ADDRESS, payTo: to, amount: "20000" },
});
const ok = result.invalidReason === "insufficient USDG balance";
console.log(ok ? "PASS" : "FAIL", result);
process.exitCode = ok ? 0 : 1;
