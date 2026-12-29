import axios from "axios";
import readline from "readline";
import { spawn } from "child_process";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BASE_URL = "http://localhost:3000";

const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((resolve) => rl.question(q, resolve));

async function isBackendUp() {
  try {
    await axios.get(`${BASE_URL}/api/tally-health`, { timeout: 1500 });
    return true;
  } catch (err) {
    // 500 means backend IS up (Tally just isn't reachable)
    return Boolean(err.response);
  }
}

async function ensureBackend() {
  if (await isBackendUp()) return null;

  console.log("⏳ Starting local sync engine...");
  const child = spawn(process.execPath, [path.join(__dirname, "src", "server.js")], {
    cwd: __dirname,
    stdio: ["ignore", "ignore", "pipe"],
  });

  child.stderr.on("data", (d) => {
    const msg = d.toString().trim();
    if (msg) console.error("[backend]", msg);
  });

  for (let i = 0; i < 30; i++) {
    if (await isBackendUp()) return child;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error("Local backend failed to start on port 3000.");
}

async function waitForTally() {
  while (true) {
    try {
      await axios.get(`${BASE_URL}/api/tally-health`, { timeout: 4000 });
      console.log("✅ Tally is open and connected!");
      return;
    } catch {
      console.log("");
      console.log("⚠️  Tally is NOT open (port 9000 unreachable).");
      console.log("👉 Please open Tally with the company loaded, then press ENTER to retry...");
      await ask("");
    }
  }
}

async function main() {
  let backendProc = null;
  try {
    backendProc = await ensureBackend();
    await waitForTally();

    console.log("");
    console.log("🔄 Syncing Stock & Ledger data from Tally (preserving all photos & histories)...");
    const res = await axios.post(`${BASE_URL}/api/updateStockData?skipPush=1`, { skipPush: true }, { timeout: 120000 });
    const data = res.data?.data || [];
    const groups = data.filter((g) => g.groupName && g.groupName !== "_META_DATA_");
    const totalProducts = groups.reduce((s, g) => s + (g.products?.length || 0), 0);
    const ledgerOk = res.data?.ledgerSync?.success;

    console.log(`✅ Tally sync complete! ${groups.length} groups / ${totalProducts} products | Ledger: ${ledgerOk ? "OK" : "Warning"}`);
    console.log("");

    let name = "";
    while (!name) {
      name = (await ask("👤 Enter your name before pushing (no login needed): ")).trim();
      if (!name) console.log("   Please enter a name.");
    }

    console.log("");
    console.log(`🚀 Pushing to GitHub ("synced by ${name}")...`);
    const pushRes = await axios.post(`${BASE_URL}/api/pushSync`, { syncedBy: name }, { timeout: 120000 });

    if (pushRes.data?.success) {
      console.log(`✅ Done! Commit: "${pushRes.data.commitMsg}" (${pushRes.data.message})`);
    } else {
      console.error("❌ Push failed:", pushRes.data?.error || "Unknown error");
      process.exitCode = 1;
    }
  } catch (err) {
    console.error("❌ Sync failed:", err.response?.data?.error || err.message);
    process.exitCode = 1;
  } finally {
    rl.close();
    if (backendProc) backendProc.kill();
  }
}

main();
