/** HTTP server: GET /supported, GET /health, POST /verify, POST /settle. */
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { formatEther } from "viem";
import { PORT, BIND_HOST, PAY_TO, API_KEY, X402_NETWORK } from "./config.mjs";
import { verify, settle, supported, relayerAddress, publicClient } from "./facilitator.mjs";

const MAX_BODY = 64 * 1024;

const digest = (s) => createHash("sha256").update(s).digest();
const authorized = (req) => !API_KEY || timingSafeEqual(digest(req.headers.authorization ?? ""), digest(`Bearer ${API_KEY}`));

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error("body too large");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

async function health() {
  try {
    const balance = await publicClient.getBalance({ address: relayerAddress() });
    return { ok: balance > 0n, network: X402_NETWORK, relayer: relayerAddress(), relayerBalanceEth: formatEther(balance) };
  } catch {
    return { ok: false, network: X402_NETWORK, relayer: relayerAddress(), error: "rpc unreachable" };
  }
}

export const server = createServer(async (req, res) => {
  const send = (status, body) => { res.writeHead(status, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  try {
    const route = `${req.method} ${new URL(req.url, "http://localhost").pathname}`;
    if (route === "GET /supported") return send(200, supported());
    if (route === "GET /health") return send(200, await health());
    if (route !== "POST /verify" && route !== "POST /settle") return send(404, { error: "not found" });
    if (!authorized(req)) return send(401, { error: "unauthorized" });
    // Also keeps web pages from posting to a server on localhost.
    if (!/^application\/json\b/i.test(req.headers["content-type"] ?? "")) return send(415, { error: "use Content-Type: application/json" });
    let body;
    try { body = await readJson(req); } catch (e) { return send(400, { error: `invalid request body: ${e.message}` }); }
    // Accepts { x402Version, paymentPayload, paymentRequirements }.
    return send(200, route === "POST /verify" ? await verify(body) : await settle(body));
  } catch (e) {
    console.error(e);
    return send(500, { error: "internal error" });
  }
});

if (!PAY_TO.length) throw new Error("Set PAY_TO to the wallet that receives payments");
if (!API_KEY && !["127.0.0.1", "::1", "localhost"].includes(BIND_HOST)) throw new Error("Set API_KEY to listen on anything other than loopback");
relayerAddress(); // stop at startup when the key is missing or wrong

server.listen(PORT, BIND_HOST, () => {
  console.log(`x402 facilitator for ${X402_NETWORK} on ${BIND_HOST}:${server.address().port}, relayer ${relayerAddress()}`);
});
