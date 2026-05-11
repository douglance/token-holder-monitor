import app, { scoreHolderConcentration } from "./index.js";

const response = await app.request("/health");
if (!response.ok) {
  throw new Error(`health failed: ${response.status}`);
}

const manifest = await app.request("/.well-known/agent.json");
if (!manifest.ok) {
  throw new Error(`manifest failed: ${manifest.status}`);
}

const body = await manifest.json() as any;
if (!JSON.stringify(body).includes("monitor-token")) {
  throw new Error("manifest missing monitor-token entrypoint");
}

const highRisk = scoreHolderConcentration(
  [
    { address: "0x1", balance: 700n },
    { address: "0x2", balance: 100n },
    { address: "0x3", balance: 80n },
    { address: "0x4", balance: 50n },
    { address: "0x5", balance: 40n },
    { address: "0x6", balance: 30n },
  ],
  [
    {
      from: "0x1",
      to: "0x2",
      value: 100n,
      blockNumber: 1n,
      transactionHash: "0xabc",
    },
  ],
);

if (highRisk.risk_score < 50 || highRisk.risk_level !== "high") {
  throw new Error(`expected high concentration risk, got ${JSON.stringify(highRisk)}`);
}

const lowRisk = scoreHolderConcentration([
  { address: "0x1", balance: 100n },
  { address: "0x2", balance: 100n },
  { address: "0x3", balance: 100n },
  { address: "0x4", balance: 100n },
  { address: "0x5", balance: 100n },
]);

if (lowRisk.risk_level !== "low" || lowRisk.concentration.top_1_percent !== 20) {
  throw new Error(`expected low concentration risk, got ${JSON.stringify(lowRisk)}`);
}

console.log("smoke ok: health + manifest + holder concentration scoring coverage");
