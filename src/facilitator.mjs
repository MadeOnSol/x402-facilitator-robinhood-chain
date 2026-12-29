/**
 * x402 "exact" scheme for USDG on Robinhood Chain (EIP-3009).
 *
 * USDG moves from payer to payTo through the signed transferWithAuthorization.
 * The relayer broadcasts it and pays gas; it never holds the payment.
 */
import {
  createPublicClient, createWalletClient, http, verifyTypedData, parseSignature,
  getAddress, isAddress,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  robinhoodChain, RPC_URL, PUBLISH_RPC_URL, X402_NETWORK, USDG_ADDRESS, USDG_ABI, USDG_DOMAIN,
  TRANSFER_WITH_AUTHORIZATION_TYPES, PAY_TO, CONFIRMATIONS, CLOCK_SKEW_S, MIN_AMOUNT, relayerKey,
} from "./config.mjs";

export const publicClient = createPublicClient({ chain: robinhoodChain, transport: http(RPC_URL) });

let wallet = null;
function walletClient() {
  if (!wallet) {
    const account = privateKeyToAccount(relayerKey());
    wallet = { account, client: createWalletClient({ account, chain: robinhoodChain, transport: http(PUBLISH_RPC_URL) }) };
  }
  return wallet;
}
export function relayerAddress() { return walletClient().account.address; }

/** Answer for GET /supported (x402 v2). */
export function supported() {
  return {
    kinds: [{ x402Version: 2, scheme: "exact", network: X402_NETWORK }],
    extensions: [],
    signers: { "eip155:*": [relayerAddress()] },
  };
}

// One settlement at a time: a relayer account can only have one nonce in flight.
let settleChain = Promise.resolve();
function withSettleLock(fn) {
  const run = settleChain.then(fn, fn);
  settleChain = run.then(() => {}, () => {});
  return run;
}

const norm = (a) => (typeof a === "string" ? a.toLowerCase() : a);
const bad = (invalidReason) => ({ isValid: false, invalidReason });
const reason = (e) => e.shortMessage || e.message;

/** Read the authorization and signature from an x402 payment payload, or null if it is unusable. */
export function extractAuthorization(paymentPayload) {
  const p = paymentPayload?.payload ?? paymentPayload;
  const auth = p?.authorization ?? p;
  const signature = p?.signature ?? paymentPayload?.signature;
  if (!auth || !signature) return null;
  const { from, to, value, validAfter, validBefore, nonce } = auth;
  if ([from, to, value, validAfter, validBefore, nonce].some((x) => x === undefined || x === null)) return null;
  return { from, to, value: String(value), validAfter: String(validAfter), validBefore: String(validBefore), nonce, signature };
}

/** The token refuses signatures with a high s (malleable), so refuse them here too. */
const MAX_S = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0n;
function validSignatureShape(signature) {
  return /^0x[0-9a-fA-F]{130}$/.test(signature) && BigInt(`0x${signature.slice(66, 130)}`) <= MAX_S;
}

/** Checks that need no chain access. `now` is in unix seconds. Returns null if everything is right. */
export function staticChecks(auth, req, now, payTo = PAY_TO) {
  if (!auth) return "unparseable payment payload";
  if (norm(req.network) !== X402_NETWORK) return `wrong network (want ${X402_NETWORK})`;
  if (norm(req.asset) !== USDG_ADDRESS) return "wrong asset (want USDG)";
  if (!isAddress(auth.from, { strict: false }) || !isAddress(auth.to, { strict: false })) return "malformed from/to address";
  if (!payTo.length) return "facilitator misconfigured: PAY_TO unset";
  if (!payTo.includes(norm(auth.to))) return "authorization.to is not an allowed payTo";
  if (norm(auth.to) !== norm(req.payTo)) return "authorization.to does not match paymentRequirements.payTo";
  let value, required, validAfter, validBefore;
  try {
    value = BigInt(auth.value); required = BigInt(req.amount);
    validAfter = BigInt(auth.validAfter); validBefore = BigInt(auth.validBefore);
  } catch { return "non-integer value, amount or validity"; }
  if (value <= 0n || value !== required) return `amount mismatch (auth ${value} vs required ${required})`;
  if (value < MIN_AMOUNT) return `amount below the minimum of ${MIN_AMOUNT}`;
  // The token wants validAfter < now < validBefore. Keep a margin so it cannot expire while settling.
  if (BigInt(now) <= validAfter) return "authorization not yet valid (validAfter)";
  if (BigInt(now + CLOCK_SKEW_S) >= validBefore) return "authorization expired (validBefore)";
  if (!validSignatureShape(auth.signature)) return "malformed signature";
  return null;
}

/** Run the transfer without sending it: the token contract decides whether it is valid. */
function simulateTransfer(auth, account) {
  const { r, s, v, yParity } = parseSignature(auth.signature);
  return publicClient.simulateContract({
    account, address: USDG_ADDRESS, abi: USDG_ABI, functionName: "transferWithAuthorization",
    args: [getAddress(auth.from), getAddress(auth.to), BigInt(auth.value),
      BigInt(auth.validAfter), BigInt(auth.validBefore), auth.nonce, Number(v ?? 27 + yParity), r, s],
  });
}

export async function verify(body, { now = Math.floor(Date.now() / 1000) } = {}) {
  const auth = extractAuthorization(body?.paymentPayload);
  const r = body?.paymentRequirements ?? {};
  const req = { network: r.network, asset: r.asset, payTo: r.payTo, amount: r.amount ?? r.maxAmountRequired };

  const staticError = staticChecks(auth, req, now);
  if (staticError) return bad(staticError);

  try {
    const valid = await verifyTypedData({
      address: getAddress(auth.from),
      domain: USDG_DOMAIN,
      types: TRANSFER_WITH_AUTHORIZATION_TYPES,
      primaryType: "TransferWithAuthorization",
      message: {
        from: getAddress(auth.from), to: getAddress(auth.to), value: BigInt(auth.value),
        validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore), nonce: auth.nonce,
      },
      signature: auth.signature,
    });
    if (!valid) return bad("invalid EIP-712 signature");
  } catch (e) {
    return bad(`signature verify error: ${reason(e)}`);
  }

  // The nonce must be unused (this also refuses a replay) and the payer must hold enough USDG.
  try {
    const from = getAddress(auth.from);
    const [used, balance] = await Promise.all([
      publicClient.readContract({ address: USDG_ADDRESS, abi: USDG_ABI, functionName: "authorizationState", args: [from, auth.nonce] }),
      publicClient.readContract({ address: USDG_ADDRESS, abi: USDG_ABI, functionName: "balanceOf", args: [from] }),
    ]);
    if (used) return bad("authorization nonce already used");
    if (balance < BigInt(auth.value)) return bad("insufficient USDG balance");
    await simulateTransfer(auth, walletClient().account);
  } catch (e) {
    return bad(`on-chain check failed: ${reason(e)}`);
  }
  return { isValid: true, payer: getAddress(auth.from) };
}

export async function settle(body) {
  const failed = (errorReason, transaction = "") => ({ success: false, errorReason, transaction, network: X402_NETWORK });
  // Check again: the nonce or balance may have changed since /verify.
  const checked = await verify(body);
  if (!checked.isValid) return failed(checked.invalidReason);

  return withSettleLock(async () => {
    // Once broadcast, the hash is always returned: the payment may still land after an error.
    let hash = "";
    try {
      const auth = extractAuthorization(body.paymentPayload);
      const { account, client } = walletClient();
      // Simulate first, so a certain revert costs no gas.
      const { request } = await simulateTransfer(auth, account);
      const nonce = await publicClient.getTransactionCount({ address: account.address, blockTag: "pending" });
      hash = await client.writeContract({ ...request, nonce });
      const receipt = await publicClient.waitForTransactionReceipt({ hash, confirmations: CONFIRMATIONS });
      if (receipt.status !== "success") return failed("transfer reverted on-chain", hash);
      return { success: true, transaction: hash, network: X402_NETWORK, payer: checked.payer };
    } catch (e) {
      return failed(hash ? `broadcast but not confirmed: ${reason(e)}` : `settle failed: ${reason(e)}`, hash);
    }
  });
}
