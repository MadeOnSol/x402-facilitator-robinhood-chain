import test, { after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

const PAY_TO = "0x1111111111111111111111111111111111111111";
const relayer = generatePrivateKey();
Object.assign(process.env, { PAY_TO, RELAYER_KEY: relayer, PORT: "0", API_KEY: "test-key", BIND_HOST: "127.0.0.1" });

const { staticChecks, extractAuthorization, verify } = await import("../src/facilitator.mjs");
const { USDG_ADDRESS, X402_NETWORK, USDG_DOMAIN, TRANSFER_WITH_AUTHORIZATION_TYPES } = await import("../src/config.mjs");
const { server } = await import("../src/server.mjs");
if (!server.listening) await once(server, "listening");
after(() => server.close());
const base = `http://127.0.0.1:${server.address().port}`;

const FROM = "0x2222222222222222222222222222222222222222";
const NONCE = `0x${"ab".repeat(32)}`;
const now = 1_800_000_000;
const auth = (o = {}) => ({ from: FROM, to: PAY_TO, value: "20000", validAfter: "0", validBefore: String(now + 3600), nonce: NONCE, signature: `0x${"1c".repeat(65)}`, ...o });
const req = (o = {}) => ({ network: X402_NETWORK, asset: USDG_ADDRESS, payTo: PAY_TO, amount: "20000", ...o });

test("accepts a well-formed authorization", () => assert.equal(staticChecks(auth(), req(), now), null));

const other = "0x3333333333333333333333333333333333333333";
for (const [name, a, r, expected] of [
  ["wrong network", {}, { network: "eip155:1" }, /wrong network/],
  ["wrong asset", {}, { asset: other }, /wrong asset/],
  ["a recipient that is not allowed", { to: other }, { payTo: other }, /not an allowed payTo/],
  ["a recipient that differs from the requirements", {}, { payTo: other }, /does not match/],
  ["a different amount", { value: "19999" }, {}, /amount mismatch/],
  ["a zero amount", { value: "0" }, { amount: "0" }, /amount mismatch/],
  ["an amount below the minimum", { value: "19999" }, { amount: "19999" }, /below the minimum/],
  ["an authorization that expires while settling", { validBefore: String(now + 3) }, {}, /expired/],
  ["a malleable signature", { signature: `0x${"1c".repeat(32)}${"ff".repeat(32)}1c` }, {}, /malformed signature/],
  ["a signature with the wrong length", { signature: `0x${"1c".repeat(64)}` }, {}, /malformed signature/],
  ["an expired authorization", { validBefore: String(now - 100) }, {}, /expired/],
  ["an authorization that is not valid yet", { validAfter: String(now + 100) }, {}, /not yet valid/],
  ["a validity that is not a number", { validBefore: "soon" }, {}, /non-integer/],
]) test(`refuses ${name}`, () => assert.match(staticChecks(auth(a), req(r), now), expected));

test("reads the x402 payload shape and refuses missing fields", () => {
  const { signature, ...authorization } = auth();
  assert.deepEqual(extractAuthorization({ payload: { authorization, signature } }), auth());
  assert.equal(extractAuthorization({ payload: { authorization: { from: FROM } } }), null);
});

test("refuses a signature by another wallet", async () => {
  const signer = privateKeyToAccount(generatePrivateKey());
  const signature = await signer.signTypedData({
    domain: USDG_DOMAIN, types: TRANSFER_WITH_AUTHORIZATION_TYPES, primaryType: "TransferWithAuthorization",
    message: { from: FROM, to: PAY_TO, value: 20000n, validAfter: 0n, validBefore: BigInt(now + 3600), nonce: NONCE },
  });
  const { signature: _, ...authorization } = auth();
  const result = await verify({ paymentPayload: { payload: { authorization, signature } }, paymentRequirements: req() }, { now });
  assert.deepEqual(result, { isValid: false, invalidReason: "invalid EIP-712 signature" });
});

test("GET /supported returns the x402 v2 answer", async () => {
  const res = await fetch(`${base}/supported`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), {
    kinds: [{ x402Version: 2, scheme: "exact", network: "eip155:4663" }],
    extensions: [],
    signers: { "eip155:*": [privateKeyToAccount(relayer).address] },
  });
});

test("the server refuses bad input", async () => {
  const headers = { "content-type": "application/json", authorization: "Bearer test-key" };
  const post = (path, body, h = headers) => fetch(base + path, { method: "POST", body, headers: h });
  assert.equal((await post("/settle", "{}", { ...headers, authorization: "Bearer wrong" })).status, 401);
  assert.equal((await post("/settle", "{}", { ...headers, "content-type": "text/plain" })).status, 415);
  assert.equal((await post("/verify", "{")).status, 400);
  assert.equal((await post("/nothing", "{}")).status, 404);
  assert.deepEqual(await (await post("/verify", "{}")).json(), { isValid: false, invalidReason: "unparseable payment payload" });
  assert.equal((await (await post("/settle", "{}")).json()).success, false);
});
