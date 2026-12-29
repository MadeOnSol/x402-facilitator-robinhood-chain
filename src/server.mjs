/** HTTP server: GET /supported, GET /health, POST /verify, POST /settle. */
import { createServer } from "node:http";
import { formatEther } from "viem";
import { PORT, BIND_HOST, PAY_TO, X402_NETWORK } from "./config.mjs";
import { verify, settle, supported, relayerAddress, publicClient } from "./facilitator.mjs";

const MAX_BODY = 64 * 1024;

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
relayerAddress(); // stop at startup when the key is missing or wrong

server.listen(PORT, BIND_HOST, () => {
  console.log(`x402 facilitator for ${X402_NETWORK} on ${BIND_HOST}:${server.address().port}, relayer ${relayerAddress()}`);
});
