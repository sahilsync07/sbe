const express = require("express");
const axios = require("axios");
const { XMLParser } = require("fast-xml-parser");
const cors = require("cors");
const fs = require("fs/promises");
const path = require("path");
const { exec } = require("child_process");
const { getParagonEekenAutoImage } = require("./paragonEekenAutoLink");

const app = express();
const port = 3000;

app.use(
  cors({
    origin: ["http://localhost:5173", "https://sahilsync07.github.io"],
  })
);
app.use(express.json());

const tallyUrl = "http://localhost:9000/";
const stockDataPath = path.resolve(
  __dirname,
  "../../frontend/public/assets/stock-data.json"
);
const ledgerDataPath = path.resolve(
  __dirname,
  "../../frontend/public/assets/ledger-data.json"
);
const hubStockDataPath = path.resolve(
  __dirname,
  "../../sbe-hub/public/assets/stock-data.json"
);
const hubLedgerDataPath = path.resolve(
  __dirname,
  "../../sbe-hub/public/assets/ledger-data.json"
);
const notificationsPath = path.resolve(
  __dirname,
  "../../frontend/public/assets/notifications.json"
);
const hubNotificationsPath = path.resolve(
  __dirname,
  "../../sbe-hub/public/assets/notifications.json"
);
const tallyTimeout = 120000; // 2 minutes timeout for Tally queries
const repoRoot = path.resolve(__dirname, "../../");

// ============================================================
//  GIT AUTO-COMMIT & PUSH
// ============================================================

const gitEnv = {
  ...process.env,
  GIT_EDITOR: 'true',           // Prevent editor from opening
  GIT_TERMINAL_PROMPT: '0',     // Disable all interactive prompts
  GIT_MERGE_AUTOEDIT: 'no',     // Prevent merge edit prompts
};
const execOpts = { cwd: repoRoot, timeout: 60000, env: gitEnv };

const runGit = (cmd) => new Promise((resolve) => {
  exec(cmd, execOpts, (error, stdout, stderr) => {
    resolve({ error, stdout: stdout || '', stderr: stderr || '' });
  });
});

/**
 * Runs git add, commit, and push in the repo root directory.
 * This is fire-and-forget — errors are logged but never block the API response.
 * @param {string} commitMessage - The commit message to use
 * @returns {Promise<{success: boolean, message: string}>}
 */
async function gitCommitAndPush(commitMessage) {
  const run = runGit;
  console.log(`🚀 Git: Running in ${repoRoot}`);

  // Step 1: Stage all changes
  await run('git add -A');

  // Step 2: Commit (may fail with "nothing to commit" — that's OK)
  const commitResult = await run(`git commit -m "${commitMessage}"`);
  if (commitResult.error) {
    if (commitResult.stdout.includes('nothing to commit') || commitResult.stderr.includes('nothing to commit')) {
      console.log('✅ Git: Nothing to commit (data unchanged)');
      return { success: true, message: 'Nothing to commit' };
    }
    console.error('❌ Git commit failed:', commitResult.stderr);
    return { success: false, message: commitResult.stderr };
  }

  // Step 3: Pull --rebase to sync with remote before pushing
  // This avoids merge commits and conflict markers in data files
  const pullResult = await run('git pull --rebase origin main');
  if (pullResult.error) {
    // Rebase conflict — abort and force push our version
    // Our data is always the freshest (just fetched from Tally + preserved images),
    // so it's safe to overwrite the remote's data files.
    console.warn('⚠️ Git: Rebase conflict detected, aborting rebase...');
    console.warn('   stderr:', pullResult.stderr);
    await run('git rebase --abort');

    // Try a regular pull with auto-resolve (accept ours for data files)
    const mergeResult = await run('git pull -X ours origin main');
    if (mergeResult.error) {
      console.error('❌ Git: Pull with auto-resolve also failed:', mergeResult.stderr);
      return { success: false, message: 'Pull conflict could not be auto-resolved: ' + mergeResult.stderr };
    }
    console.log('✅ Git: Resolved conflicts by keeping our version');
  }

  // Step 4: Verify no conflict markers leaked into stock-data.json
  try {
    const stockContent = await fs.readFile(stockDataPath, 'utf-8');
    if (stockContent.includes('<<<<<<<') || stockContent.includes('>>>>>>>')) {
      console.error('❌ Git: Conflict markers detected in stock-data.json after merge! Cleaning...');
      // The file is corrupted — our pre-merge version is the correct one.
      // Re-read from the last committed version before the merge
      await run('git checkout HEAD -- frontend/public/assets/stock-data.json frontend/public/assets/ledger-data.json');
      await run('git add -A && git commit -m "fix: remove merge conflict markers from data files"');
      console.log('✅ Git: Cleaned conflict markers from data files');
    }
  } catch (checkErr) {
    console.warn('⚠️ Git: Could not verify stock-data.json for conflict markers:', checkErr.message);
  }

  // Step 5: Push
  const pushResult = await run('git push origin main');
  if (pushResult.error) {
    console.error('❌ Git push failed:', pushResult.stderr);
    return { success: false, message: 'Push failed: ' + pushResult.stderr };
  }

  console.log('✅ Git: Committed and pushed successfully');
  return { success: true, message: 'Committed and pushed' };
}


/**
 * Formats the current date/time into a readable commit timestamp.
 * Example: "08-Apr-2026 08:35 AM"
 */
function getCommitTimestamp() {
  const now = new Date();
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const dd = String(now.getDate()).padStart(2, '0');
  const mmm = months[now.getMonth()];
  const yyyy = now.getFullYear();
  let hh = now.getHours();
  const ampm = hh >= 12 ? 'PM' : 'AM';
  hh = hh % 12 || 12;
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${dd}-${mmm}-${yyyy} ${String(hh).padStart(2, '0')}:${mm} ${ampm}`;
}

const tallyRequestXML = `<?xml version="1.0"?>
<ENVELOPE>
  <HEADER>
    <TALLYREQUEST>Export Data</TALLYREQUEST>
  </HEADER>
  <BODY>
    <EXPORTDATA>
      <REQUESTDESC>
        <REPORTNAME>Stock Summary</REPORTNAME>
        <STATICVARIABLES>
          <EXPLODEFLAG>Yes</EXPLODEFLAG>
          <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
          <SVZEROQTY>Yes</SVZEROQTY>
        </STATICVARIABLES>
      </REQUESTDESC>
    </EXPORTDATA>
  </BODY>
</ENVELOPE>`;

// Fetch all ledgers with their parent group and balances
const ledgerListXML = `<?xml version="1.0"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>AllLedgers</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="AllLedgers">
            <TYPE>Ledger</TYPE>
            <NATIVEMETHOD>Name</NATIVEMETHOD>
            <NATIVEMETHOD>Parent</NATIVEMETHOD>
            <NATIVEMETHOD>OpeningBalance</NATIVEMETHOD>
            <NATIVEMETHOD>ClosingBalance</NATIVEMETHOD>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

// Server-side aggregation: GROUP BY (LedgerName, VoucherType, Date, VoucherNo) SUM(Amount)
// Uses Tally's Aggr Compute to aggregate INSIDE Tally — returns ~7MB vs 92MB raw
const voucherSummaryXML = `<?xml version="1.0"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>LedgerSummary</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>
        <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
        <SVFROMDATE>20250401</SVFROMDATE>
        <SVTODATE>20260331</SVTODATE>
      </STATICVARIABLES>
      <TDL>
        <TDLMESSAGE>
          <COLLECTION NAME="AllVch" ISINITIALIZE="Yes">
            <TYPE>Voucher</TYPE>
            <FETCH>VoucherTypeName, Date, VoucherNumber</FETCH>
          </COLLECTION>
          <COLLECTION NAME="LedgerSummary">
            <SOURCECOLLECTION>AllVch</SOURCECOLLECTION>
            <WALK>Ledger Entries</WALK>
            <BY>LdgName : $LedgerName</BY>
            <BY>VchType : $..VoucherTypeName</BY>
            <BY>VchDate : $..Date</BY>
            <BY>VchNo : $..VoucherNumber</BY>
            <AGGRCOMPUTE>TotalAmt : Sum : $Amount</AGGRCOMPUTE>
          </COLLECTION>
        </TDLMESSAGE>
      </TDL>
    </DESC>
  </BODY>
</ENVELOPE>`;

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
});

async function fetchTallyData() {
  try {
    console.log("Fetching data from Tally:", tallyUrl);
    const response = await axios.post(tallyUrl, tallyRequestXML, {
      headers: { "Content-Type": "text/xml" },
      timeout: tallyTimeout,
    });
    console.log(
      "Tally response status:",
      response.status,
      "Data length:",
      response.data.length
    );
    if (!response.data.trim()) {
      throw new Error("Empty Tally response");
    }

    const parsedData = parser.parse(response.data);
    const envelope = parsedData.ENVELOPE;
    if (!envelope || !envelope.DSPACCNAME || !envelope.DSPSTKINFO) {
      throw new Error("Invalid or empty Tally response");
    }

    const dspAccNames = Array.isArray(envelope.DSPACCNAME)
      ? envelope.DSPACCNAME
      : [envelope.DSPACCNAME].filter(Boolean);
    const dspStkInfos = Array.isArray(envelope.DSPSTKINFO)
      ? envelope.DSPSTKINFO
      : [envelope.DSPSTKINFO].filter(Boolean);

    if (dspAccNames.length !== dspStkInfos.length) {
      throw new Error("Mismatched DSPACCNAME and DSPSTKINFO counts");
    }

    require("dotenv").config({ path: path.resolve(__dirname, "../../frontend/.env") });

    // Load Company Config
    const configFileName = process.env.VITE_CONFIG_FILE || 'sbe.json';
    const configPath = path.resolve(__dirname, `../../frontend/public/config/${configFileName}`);
    let companyConfig = {};
    try {
      const configFileContent = await fs.readFile(configPath, 'utf-8');
      companyConfig = JSON.parse(configFileContent);
      console.log(`Loaded company config: ${configFileName}`);
    } catch (err) {
      console.error(`Failed to load config file: ${configPath}`, err.message);
      // Fallback or critical error? Critical as we need groups.
      throw new Error(`Critical: Cannot load config file ${configFileName}`);
    }

    const stockGroups = {};
    let currentGroup = "Stock";

    // Use groups from config (case-insensitive comparison)
    const groupNames = companyConfig.tallyGroups || [];

    dspAccNames.forEach((acc, index) => {
      const name = acc.DSPDISPNAME || `Unknown ${index}`;
      const stkCl = dspStkInfos[index]?.DSPSTKCL || {};
      const quantity = stkCl.DSPCLQTY || "";
      const rate = parseFloat(stkCl.DSPCLRATE || "0");
      const amount = parseFloat(stkCl.DSPCLAMTA || "0");

      // Check if the name matches any known group name from config (case-insensitive)
      // NOTE: Do NOT use `!quantity.trim()` here — Tally returns zero-stock products
      // with empty quantity strings, which would misclassify them as groups.
      const isGroup =
        groupNames.some((group) => name.toLowerCase() === group.toLowerCase());

      if (isGroup) {
        currentGroup = name;
        if (!stockGroups[currentGroup]) {
          stockGroups[currentGroup] = { products: [], totalAmount: 0 };
        }
        stockGroups[currentGroup].totalAmount += amount;
      } else {
        const qtyValue = parseFloat(quantity.replace(/[^0-9.-]/g, "") || "0");
        if (!stockGroups[currentGroup]) {
          stockGroups[currentGroup] = { products: [], totalAmount: 0 };
        }
        stockGroups[currentGroup].products.push({
          productName: name,
          quantity: qtyValue,
          // rate and amount removed for privacy
          imageUrl: null,
        });
        stockGroups[currentGroup].totalAmount += amount;
      }
    });

    const stockData = Object.entries(stockGroups).map(([groupName, value]) => ({
      groupName,
      products: value.products,
      // totalAmount removed for privacy
    }));

    if (!stockData.length) {
      throw new Error("No valid stock data processed from Tally");
    }

    return stockData;
  } catch (error) {
    // Enhanced error messages for better debugging
    if (error.code === 'ECONNREFUSED') {
      const errorMsg = `❌ Cannot connect to Tally at ${tallyUrl}\n` +
        `   → Is Tally running?\n` +
        `   → Is Tally's web server enabled? (Gateway > F3 > Company Features > Enable Tally as web server)\n` +
        `   → Check if port 9000 is correct`;
      console.error(errorMsg);
      throw new Error("Tally connection refused. Ensure Tally is running with web server enabled on port 9000.");
    } else if (error.code === 'ETIMEDOUT' || error.code === 'ECONNABORTED') {
      console.error(`❌ Tally connection timeout after ${tallyTimeout}ms`);
      throw new Error("Tally connection timeout. Tally may be unresponsive.");
    } else if (error.code === 'ENOTFOUND') {
      console.error("❌ Tally host not found");
      throw new Error("Tally host not found. Check tallyUrl configuration.");
    } else {
      console.error("Error fetching Tally data:", error.message);
      throw error;
    }
  }
}

// ============================================================
//  LEDGER DATA FUNCTIONS
// ============================================================

async function fetchLedgerData() {
  try {
    console.log("📒 Fetching ledger data from Tally...");

    // ---- Step 1: Fetch all ledgers with parent group ----
    console.log("  → Step 1: Fetching ledger list...");
    const ledgerResponse = await axios.post(tallyUrl, ledgerListXML, {
      headers: { "Content-Type": "text/xml" },
      timeout: tallyTimeout,
    });

    if (!ledgerResponse.data || !ledgerResponse.data.toString().trim()) {
      throw new Error("Empty ledger list response from Tally");
    }

    const ledgerParsed = parser.parse(ledgerResponse.data);
    // Tally returns structure: ENVELOPE > BODY > DATA > COLLECTION > LEDGER
    const ledgerCollection =
      ledgerParsed?.ENVELOPE?.BODY?.DATA?.COLLECTION?.LEDGER ||
      ledgerParsed?.ENVELOPE?.COLLECTION?.LEDGER ||
      ledgerParsed?.ENVELOPE?.LEDGER;

    if (!ledgerCollection) {
      console.error("Ledger parsed keys:", JSON.stringify(Object.keys(ledgerParsed?.ENVELOPE || {})));
      throw new Error("No ledger data found in Tally response");
    }

    const ledgers = Array.isArray(ledgerCollection)
      ? ledgerCollection
      : [ledgerCollection];

    console.log(`  ✅ Found ${ledgers.length} ledgers`);

    // Build group → ledgers map
    const groupMap = {};
    ledgers.forEach((ledger) => {
      // Tally puts name in @_NAME attribute
      const name = ledger["@_NAME"] || ledger.NAME || "Unknown";
      const parent = typeof ledger.PARENT === "object" ? (ledger.PARENT["#text"] || "Ungrouped") : (ledger.PARENT || "Ungrouped");
      const openingBalRaw = typeof ledger.OPENINGBALANCE === "object" ? (ledger.OPENINGBALANCE["#text"] || "0") : (ledger.OPENINGBALANCE || "0");
      const closingBalRaw = typeof ledger.CLOSINGBALANCE === "object" ? (ledger.CLOSINGBALANCE["#text"] || "0") : (ledger.CLOSINGBALANCE || "0");
      const openingBal = parseFloat(openingBalRaw);
      const closingBal = parseFloat(closingBalRaw);

      if (!groupMap[parent]) {
        groupMap[parent] = [];
      }
      groupMap[parent].push({
        ledgerName: name,
        openingBalance: openingBal,
        closingBalance: closingBal,
        entries: [],
      });
    });

    // ---- Step 2: Fetch aggregated voucher summaries (server-side via Aggr Compute) ----
    try {
      console.log("  → Step 2: Fetching voucher summaries (server-side aggregation)...");
      const voucherResponse = await axios.post(tallyUrl, voucherSummaryXML, {
        headers: { "Content-Type": "text/xml" },
        timeout: 180000, // 3 minutes timeout for large ledger summaries
      });

      if (voucherResponse.data && voucherResponse.data.toString().trim()) {
        const voucherParsed = parser.parse(voucherResponse.data);

        // Tally returns aggregated data as OBJECT entries inside BODY > DATA > COLLECTION
        const summaryCollection =
          voucherParsed?.ENVELOPE?.BODY?.DATA?.COLLECTION?.OBJECT ||
          voucherParsed?.ENVELOPE?.COLLECTION?.OBJECT ||
          voucherParsed?.ENVELOPE?.BODY?.DATA?.COLLECTION?.LEDGERSUMMARY ||
          voucherParsed?.ENVELOPE?.COLLECTION?.LEDGERSUMMARY;

        if (summaryCollection) {
          const entries = Array.isArray(summaryCollection)
            ? summaryCollection
            : [summaryCollection];

          console.log(`  ✅ Found ${entries.length} aggregated voucher entries`);

          // Helper: extract text value from Tally field (handles TYPE attribute objects)
          const getVal = (obj) => {
            if (obj === null || obj === undefined) return "";
            if (typeof obj === "object") return obj["#text"] || "";
            return obj.toString();
          };

          // Build map: ledgerName → [{ date, voucherNo, type, amount, drCr }]
          const ledgerEntriesMap = {};

          entries.forEach((entry) => {
            const ledgerName = getVal(entry.LDGNAME) || "Unknown";
            const voucherType = getVal(entry.VCHTYPE) || "Other";
            const voucherDate = getVal(entry.VCHDATE) || "";
            const voucherNo = getVal(entry.VCHNO) || "";
            const totalAmt = parseFloat(getVal(entry.TOTALAMT) || "0");

            // Tally convention: negative = Dr, positive = Cr
            const drCr = totalAmt < 0 ? "Dr" : "Cr";
            const amount = Math.round(Math.abs(totalAmt) * 100) / 100;

            if (!ledgerEntriesMap[ledgerName]) {
              ledgerEntriesMap[ledgerName] = [];
            }

            ledgerEntriesMap[ledgerName].push({
              date: voucherDate,
              voucherNo,
              type: voucherType,
              amount,
              drCr,
            });
          });

          // Merge entries into the groupMap
          Object.values(groupMap).forEach((ledgerList) => {
            ledgerList.forEach((ledger) => {
              if (ledgerEntriesMap[ledger.ledgerName]) {
                ledger.entries = ledgerEntriesMap[ledger.ledgerName];
              }
            });
          });

          console.log(`  ✅ Merged voucher data for ${Object.keys(ledgerEntriesMap).length} ledgers`);
        } else {
          console.warn("  ⚠️ No aggregated voucher data in response");
        }
      }
    } catch (voucherErr) {
      console.warn(`  ⚠️ Voucher summary fetch failed (${voucherErr.code || voucherErr.message}), continuing without entries`);
    }

    // ---- Build final structure ----
    const ledgerData = Object.entries(groupMap).map(([groupName, ledgerList]) => ({
      groupName,
      ledgers: ledgerList,
    }));

    // Sort groups alphabetically
    ledgerData.sort((a, b) => a.groupName.localeCompare(b.groupName));

    console.log(`📒 Ledger data processed: ${ledgerData.length} groups`);
    return ledgerData;
  } catch (error) {
    if (error.code === "ECONNREFUSED") {
      console.error(`❌ Cannot connect to Tally at ${tallyUrl} for ledger data`);
      throw new Error("Tally connection refused. Ensure Tally is running with web server enabled on port 9000.");
    } else if (error.code === "ETIMEDOUT" || error.code === "ECONNABORTED") {
      console.error(`❌ Tally connection timeout for ledger data`);
      throw new Error("Tally connection timeout. Tally may be unresponsive.");
    } else {
      console.error("Error fetching ledger data:", error.message);
      throw error;
    }
  }
}

async function syncLedgerToFile() {
  console.log("📒 Syncing ledger data to file...");

  // Preserve existing custom tags (partyType, creditStatus, settlementStatus, settlementNote, settledAmount)
  const partyMeta = {};
  try {
    const existingFile = await fs.readFile(ledgerDataPath, "utf-8");
    if (existingFile.trim()) {
      const existingJson = JSON.parse(existingFile);
      existingJson.forEach((group) => {
        (group.ledgers || []).forEach((ledger) => {
          const key = (ledger.ledgerName || "").trim().toLowerCase();
          if (
            ledger.partyType ||
            ledger.creditStatus ||
            ledger.settlementStatus ||
            ledger.settlementNote ||
            ledger.settledAmount
          ) {
            partyMeta[key] = {
              partyType: ledger.partyType || "retailer",
              creditStatus: ledger.creditStatus || "normal",
              settlementStatus: ledger.settlementStatus || "normal",
              settlementNote: ledger.settlementNote || "",
              settledAmount: ledger.settledAmount || 0,
            };
          }
        });
      });
      console.log(`Preserved ${Object.keys(partyMeta).length} custom party tags`);
    }
  } catch (metaErr) {
    console.warn("Could not read existing ledger metadata:", metaErr.message);
  }

  let ledgerData;
  try {
    ledgerData = await fetchLedgerData();
  } catch (err) {
    console.error("⚠️ Ledger fetch failed:", err.message);
    // Try to use existing data
    try {
      const existing = await fs.readFile(ledgerDataPath, "utf-8");
      if (existing.trim() && existing.trim() !== "[]") {
        console.log("📋 Using existing ledger data as fallback");
        return { success: false, fallback: true, error: err.message };
      }
    } catch (_) { /* no existing file */ }
    return { success: false, fallback: false, error: err.message };
  }

  // Re-attach preserved custom tags to fresh ledgers
  ledgerData.forEach((group) => {
    (group.ledgers || []).forEach((ledger) => {
      const key = (ledger.ledgerName || "").trim().toLowerCase();
      const saved = partyMeta[key];
      if (saved) {
        ledger.partyType = saved.partyType;
        ledger.creditStatus = saved.creditStatus;
        ledger.settlementStatus = saved.settlementStatus;
        ledger.settlementNote = saved.settlementNote;
        ledger.settledAmount = saved.settledAmount;
      }
    });
  });

  // Add metadata
  const lastSyncTime = new Date().toISOString();
  ledgerData.unshift({
    groupName: "_META_DATA_",
    lastSync: lastSyncTime,
    ledgers: [],
  });

  try {
    const jsonStr = JSON.stringify(ledgerData, null, 2);
    await fs.writeFile(ledgerDataPath, jsonStr);
    try {
      await fs.writeFile(hubLedgerDataPath, jsonStr);
    } catch (e) {}
    console.log("✅ Updated ledger-data.json at:", ledgerDataPath);
    return { success: true, groups: ledgerData.length - 1, lastSync: lastSyncTime };
  } catch (err) {
    console.error("Error writing ledger-data.json:", err.message);
    throw new Error(`Cannot write to ledger-data.json: ${err.message}`);
  }
}

app.get("/api/stock", async (req, res) => {
  try {
    const stockData = await fetchTallyData();
    res.json(stockData);
  } catch (error) {
    console.error("Error in /api/stock:", error.message);
    res
      .status(500)
      .json({ error: `Failed to fetch stock data: ${error.message}` });
  }
});

// --- Ledger endpoints ---

app.get("/api/ledger", async (req, res) => {
  try {
    const ledgerData = await fetchLedgerData();
    res.json(ledgerData);
  } catch (error) {
    console.error("Error in /api/ledger:", error.message);
    res.status(500).json({ error: `Failed to fetch ledger data: ${error.message}` });
  }
});

app.post("/api/updateLedgerData", async (req, res) => {
  try {
    const result = await syncLedgerToFile();
    if (result.success) {
      res.json({
        message: "Ledger data updated successfully from Tally",
        groups: result.groups,
        lastSync: result.lastSync,
      });
    } else if (result.fallback) {
      res.json({
        message: "Tally unavailable - using existing ledger data",
        tallyError: result.error,
      });
    } else {
      res.status(503).json({
        error: "Tally unavailable and no existing ledger data found",
        message: result.error,
      });
    }
  } catch (error) {
    console.error("Error in /api/updateLedgerData:", error.message);
    res.status(500).json({ error: `Failed to update ledger data: ${error.message}` });
  }
});

// Batch update party metadata (partyType, creditStatus, settlementStatus, settlementNote, settledAmount)
app.post("/api/ledger/updateBatchMeta", async (req, res) => {
  try {
    const { updates, commitMessage } = req.body;
    if (!updates || typeof updates !== "object") {
      return res.status(400).json({ error: "Missing updates object" });
    }

    const fileContent = await fs.readFile(ledgerDataPath, "utf-8");
    const ledgerData = JSON.parse(fileContent);

    let changedCount = 0;
    const updateKeys = Object.keys(updates).reduce((acc, k) => {
      acc[k.trim().toLowerCase()] = updates[k];
      return acc;
    }, {});

    ledgerData.forEach((group) => {
      (group.ledgers || []).forEach((ledger) => {
        const key = (ledger.ledgerName || "").trim().toLowerCase();
        if (updateKeys[key]) {
          const u = updateKeys[key];
          if (u.partyType !== undefined) ledger.partyType = u.partyType;
          if (u.creditStatus !== undefined) ledger.creditStatus = u.creditStatus;
          if (u.settlementStatus !== undefined) ledger.settlementStatus = u.settlementStatus;
          if (u.settlementNote !== undefined) ledger.settlementNote = u.settlementNote;
          if (u.settledAmount !== undefined) ledger.settledAmount = u.settledAmount;
          changedCount++;
        }
      });
    });

    const jsonStr = JSON.stringify(ledgerData, null, 2);
    await fs.writeFile(ledgerDataPath, jsonStr);
    try {
      await fs.writeFile(hubLedgerDataPath, jsonStr);
    } catch (_) {}

    const msg = commitMessage || `Update tags for ${changedCount} parties`;
    gitCommitAndPush(msg).catch((e) => {
      console.warn("Git push failed for ledger batch update:", e.message);
    });

    res.json({ success: true, count: changedCount, message: `Updated tags for ${changedCount} parties` });
  } catch (err) {
    console.error("Error updating batch ledger meta:", err);
    res.status(500).json({ error: err.message });
  }
});

app.post("/api/updateStockData", async (req, res) => {
  try {
    console.log("Starting updateStockData, stockDataPath:", stockDataPath);

    // ---- 0. Pull latest remote changes (preserves photos uploaded from phone) ----
    try {
      console.log("📥 Pulling latest remote changes before Tally sync...");
      const pullRes = await runGit('git pull --rebase origin main');
      if (pullRes.error) {
        console.warn("⚠️ Git pull before Tally sync had warning, attempting auto-resolve:", pullRes.stderr);
        await runGit('git rebase --abort').catch(() => {});
        await runGit('git pull -X ours origin main').catch(() => {});
      } else {
        console.log("✅ Successfully pulled latest remote changes before Tally sync");
      }
    } catch (pullErr) {
      console.warn("⚠️ Could not pull remote before sync (offline/network):", pullErr.message);
    }

    // ---- 1. Verify file access ------------------------------------------------
    try {
      await fs.access(stockDataPath, fs.constants.R_OK | fs.constants.W_OK);
      console.log("stock-data.json is readable and writable");
    } catch (err) {
      console.error("File access error:", err.message, err.code);
      throw new Error(`Cannot access stock-data.json: ${err.message}`);
    }

    // ---- 2. Load existing JSON ------------------------------------------------
    let existingData = [];
    try {
      const fileContent = await fs.readFile(stockDataPath, "utf-8");
      if (fileContent.trim()) {
        existingData = JSON.parse(fileContent);
        console.log("Existing stock-data.json loaded, groups:", existingData.length);
      }
    } catch (err) {
      console.error("Error reading stock-data.json:", err.message, err.stack);
      existingData = [];
    }

    // ---- 3. Preserve images, timestamps, history & all products with images ----------
    const productMeta = {};               // productName → { imageUrl, imageUploadedAt, firstSeenAt, oldQty, productHistory }
    const imageProducts = {};             // groupName → { productName → product }

    existingData.forEach((group) => {
      if (!group.products) return;

      group.products.forEach((product) => {
        // Save metadata for ALL known products to track "first seen", purchase history and timestamps
        productMeta[product.productName] = {
          imageUrl: product.imageUrl || null,
          secondaryImageUrl: product.secondaryImageUrl || null,
          imageUploadedAt: product.imageUploadedAt || null,
          firstSeenAt: product.firstSeenAt || null,
          lastPurchasedAt: product.lastPurchasedAt || null,
          oldQty: product.quantity ?? 0,
          productHistory: product.productHistory || [],
          inSampleRoom: product.inSampleRoom || false
        };

        // Save ALL products with images (not just zero-qty ones)
        // so we can re-inject them if Tally stops returning them
        if (product.imageUrl) {
          const { rate, amount, ...cleanProduct } = product; // Remove sensitive data
          (imageProducts[group.groupName] ??= {})[product.productName] = cleanProduct;
        }
      });
    });
    console.log("Preserved existing product metadata:", Object.keys(productMeta).length);
    console.log("Preserved products with images:", Object.values(imageProducts).reduce((sum, g) => sum + Object.keys(g).length, 0));

    // ---- 4. Fetch fresh data from Tally --------------------------------------
    const skipPush = req.query.skipPush === "1" || req.body?.skipPush === true;
    const syncedBy = String(req.body?.syncedBy || "").replace(/["\r\n]/g, "").trim();

    let stockData;
    try {
      stockData = await fetchTallyData();
      console.log("✅ Successfully fetched fresh data from Tally");
    } catch (tallyError) {
      console.error("⚠️  Tally fetch failed:", tallyError.message);

      if (skipPush) {
        return res.status(503).json({
          error: "Tally unavailable",
          message: tallyError.message,
          suggestion: "Ensure Tally is open with web server enabled on port 9000"
        });
      }

      console.log("📋 Using existing stock data as fallback");

      // Return existing data without modification if Tally is unavailable
      if (existingData.length === 0) {
        return res.status(503).json({
          error: "Tally unavailable and no existing data found",
          message: tallyError.message,
          suggestion: "Ensure Tally is running with web server enabled on port 9000"
        });
      }

      return res.json({
        message: "Tally unavailable - using existing data",
        tallyError: tallyError.message,
        dataAge: existingData.find(g => g.groupName === "_META_DATA_")?.lastSync || "unknown",
        data: existingData
      });
    }

    // ---- 5. Re-attach images, timestamps, history & re-inject zero-stock items --------
    // ---- 6. De-duplicate by productName ------------------------------------
    const syncTimestamp = new Date().toISOString();
    let historyEntriesAdded = 0;
    let autoLinkedCount = 0;

    stockData.forEach((group) => {
      // attach saved info to live products + compute history deltas
      group.products.forEach((p) => {
        const saved = productMeta[p.productName];
        if (saved) {
          p.imageUrl = saved.imageUrl;
          p.secondaryImageUrl = saved.secondaryImageUrl;
          p.imageUploadedAt = saved.imageUploadedAt;
          p.firstSeenAt = saved.firstSeenAt; // Preserve original seen time
          p.lastPurchasedAt = saved.lastPurchasedAt || null;
          p.inSampleRoom = saved.inSampleRoom; // Preserve sample room flag

          // If previously had no firstSeenAt but now received stock, mark firstSeenAt
          if (!p.firstSeenAt && Number(p.quantity) > 0) {
            p.firstSeenAt = syncTimestamp;
          }

          // --- Product History Tracking ---
          const history = [...saved.productHistory];
          const delta = p.quantity - saved.oldQty;
          if (delta > 0) {
            history.push({ date: syncTimestamp, type: "purchased", qty: delta, newTotal: p.quantity });
            p.lastPurchasedAt = syncTimestamp; // Track new purchase timestamp
            historyEntriesAdded++;
          } else if (delta < 0) {
            history.push({ date: syncTimestamp, type: "sold", qty: Math.abs(delta), newTotal: p.quantity });
            historyEntriesAdded++;
          }
          p.productHistory = history;
        } else {
          // New product from Tally!
          p.imageUrl = null;
          p.secondaryImageUrl = null;
          // Only assign arrival / purchase timestamps if product has positive stock
          if (Number(p.quantity) > 0) {
            p.firstSeenAt = syncTimestamp;
            p.lastPurchasedAt = syncTimestamp;
            p.productHistory = [{ date: syncTimestamp, type: "initial", qty: p.quantity }];
            // Auto-attach verified photo ONLY for brand-new future stock entries (never older SKUs)
            const autoUrl = getParagonEekenAutoImage(p.productName, group.groupName);
            if (autoUrl) {
              p.imageUrl = autoUrl;
              p.secondaryImageUrl = autoUrl;
              p.imageUploadedAt = syncTimestamp;
              p.imageAutoLinked = true;
              autoLinkedCount++;
            }
          } else {
            p.firstSeenAt = null;
            p.lastPurchasedAt = null;
            p.productHistory = [];
          }
          historyEntriesAdded++;
        }
      });

      // Re-inject products that had images but are missing from fresh Tally data
      const freshNames = new Set(group.products.map(p => p.productName));
      if (imageProducts[group.groupName]) {
        Object.values(imageProducts[group.groupName]).forEach(oldProduct => {
          if (!freshNames.has(oldProduct.productName)) {
            // Product disappeared from Tally — re-inject with qty 0 and track history
            const saved = productMeta[oldProduct.productName];
            const history = saved ? [...saved.productHistory] : (oldProduct.productHistory ? [...oldProduct.productHistory] : []);
            if (saved && saved.oldQty > 0) {
              history.push({ date: syncTimestamp, type: "sold", qty: saved.oldQty, newTotal: 0 });
              historyEntriesAdded++;
            }
            group.products.push({
              ...oldProduct,
              quantity: 0,
              productHistory: history
            });
          }
        });
      }

      const seen = new Set();
      group.products = group.products.filter((p) => {
        if (seen.has(p.productName)) return false;
        seen.add(p.productName);
        return true;
      });
    });
    console.log(`📊 Product history: ${historyEntriesAdded} changes tracked this sync`);
    if (autoLinkedCount > 0) {
      console.log(`🔗 Auto-linked photos for ${autoLinkedCount} new Paragon/Eeken/Flatlite article(s)`);
    }

    // ---- 7. Inject Last Sync Metadata ---------------------------------------
    // Add metadata at the start of the array or as a special entry
    const lastSyncTime = syncTimestamp;
    stockData.unshift({
      groupName: "_META_DATA_",
      lastSync: lastSyncTime,
      products: [],
    });

    // ---- 8. Write updated files ------------------------------------------------
    try {
      const jsonStr = JSON.stringify(stockData, null, 2);
      await fs.writeFile(stockDataPath, jsonStr);
      try {
        await fs.writeFile(hubStockDataPath, jsonStr);
      } catch (e) {}
      console.log("Updated stock-data.json at:", stockDataPath);
    } catch (err) {
      console.error("Error writing stock-data.json:", err.message, err.stack);
      throw new Error(`Cannot write to stock-data.json: ${err.message}`);
    }

    // ---- 9. Also sync ledger data (brief pause so Tally HTTP server resets cleanly) ----
    await new Promise((r) => setTimeout(r, 800));
    let ledgerResult = { success: false, error: "Not attempted" };
    try {
      ledgerResult = await syncLedgerToFile();
      console.log("📒 Ledger sync result:", ledgerResult.success ? "✅ Success" : "⚠️ " + ledgerResult.error);
    } catch (ledgerErr) {
      console.error("⚠️ Ledger sync error (non-fatal):", ledgerErr.message);
      ledgerResult = { success: false, error: ledgerErr.message };
    }

    // ---- 10. Git commit & push (unless CLI defers push for name prompt) -------
    const timestamp = getCommitTimestamp();
    const commitMsg = syncedBy
      ? `Stock Data Update ${timestamp} - synced by ${syncedBy}`
      : `Stock Data Update ${timestamp}`;

    if (!skipPush) {
      // Don't await — let git run in the background so the response is instant
      gitCommitAndPush(commitMsg).then((gitResult) => {
        if (!gitResult.success) {
          console.warn(`⚠️ Git push failed (non-fatal): ${gitResult.message}`);
        }
      });
    }

    res.json({
      message: "Stock data updated successfully from Tally",
      data: stockData,
      ledgerSync: ledgerResult,
    });
  } catch (error) {
    console.error("Error in updateStockData:", error.message, error.stack);
    res
      .status(500)
      .json({ error: `Failed to update stock data: ${error.message}` });
  }
});

// ... (all other routes unchanged)

app.post("/api/updateImage", async (req, res) => {
  try {
    const { productName, imageUrl } = req.body;
    if (!productName || !imageUrl) {
      throw new Error("Missing productName or imageUrl");
    }

    try {
      await fs.access(stockDataPath, fs.constants.R_OK | fs.constants.W_OK);
    } catch (err) {
      throw new Error(`Cannot access stock-data.json: ${err.message}`);
    }

    let stockData = [];
    try {
      const fileContent = await fs.readFile(stockDataPath, "utf-8");
      if (fileContent.trim()) {
        stockData = JSON.parse(fileContent);
      }
    } catch (err) {
      throw new Error(`Error reading stock-data.json: ${err.message}`);
    }

    let updated = false;
    stockData.forEach((group) => {
      if (group.totalAmount !== undefined) delete group.totalAmount; // Ensure group total is removed
      if (!group.products || !Array.isArray(group.products)) return;
      const targetNorm = (productName || '').trim().toLowerCase();
      group.products.forEach((product) => {
        if (product.rate !== undefined) delete product.rate; // Ensure rate is removed
        if (product.amount !== undefined) delete product.amount; // Ensure amount is removed

        const prodNorm = (product.productName || '').trim().toLowerCase();
        if (product.productName === productName || (prodNorm && prodNorm === targetNorm)) {
          product.imageUrl = imageUrl;
          if (imageUrl) {
            product.secondaryImageUrl = imageUrl;
          }
          product.imageUploadedAt = new Date().toISOString();
          updated = true;
        }
      });
    });

    if (!updated) {
      console.warn(`[API] Product "${productName}" not found in stock-data.json disk file (will sync via GitHub)`);
      return res.json({ success: false, notFound: true, message: `Product "${productName}" not found in local disk catalog` });
    }

    try {
      const jsonStr = JSON.stringify(stockData, null, 2);
      await fs.writeFile(stockDataPath, jsonStr);
      try {
        await fs.writeFile(hubStockDataPath, jsonStr);
      } catch (e) {}
      console.log(`Updated imageUrl for ${productName} in stock-data.json`);
    } catch (err) {
      throw new Error(`Cannot write to stock-data.json: ${err.message}`);
    }

    // Git commit & push (fire-and-forget in background)
    gitCommitAndPush(`Update image for ${productName}`).catch((e) => {
      console.warn("Git push failed for updateImage (non-fatal):", e.message);
    });

    res.json({ message: `Image URL updated for ${productName}` });
  } catch (error) {
    console.error("Error in updateImage:", error.message, error.stack);
    res.status(500).json({ error: `Failed to update image: ${error.message}` });
  }
});

app.post("/api/removeImage", async (req, res) => {
  try {
    const { productName } = req.body;
    if (!productName) {
      throw new Error("Missing productName");
    }

    try {
      await fs.access(stockDataPath, fs.constants.R_OK | fs.constants.W_OK);
    } catch (err) {
      throw new Error(`Cannot access stock-data.json: ${err.message}`);
    }

    let stockData = [];
    try {
      const fileContent = await fs.readFile(stockDataPath, "utf-8");
      if (fileContent.trim()) {
        stockData = JSON.parse(fileContent);
      }
    } catch (err) {
      throw new Error(`Error reading stock-data.json: ${err.message}`);
    }

    let updated = false;
    let productFound = false;
    stockData.forEach((group) => {
      if (group.totalAmount !== undefined) delete group.totalAmount; // Ensure group total is removed
      if (!group.products || !Array.isArray(group.products)) return;
      const targetNorm = (productName || '').trim().toLowerCase();
      group.products.forEach((product) => {
        if (product.rate !== undefined) delete product.rate; // Ensure rate is removed
        if (product.amount !== undefined) delete product.amount; // Ensure amount is removed

        const prodNorm = (product.productName || '').trim().toLowerCase();
        if (product.productName === productName || (prodNorm && prodNorm === targetNorm)) {
          productFound = true;
          if (product.imageUrl || product.secondaryImageUrl) {
            product.imageUrl = null;
            product.secondaryImageUrl = null;
            delete product.imageUploadedAt;
            updated = true;
          }
        }
      });
    });

    if (updated) {
      try {
        const jsonStr = JSON.stringify(stockData, null, 2);
        await fs.writeFile(stockDataPath, jsonStr);
        try {
          await fs.writeFile(hubStockDataPath, jsonStr);
        } catch (e) {}
        console.log(`Removed image for ${productName} in stock-data.json`);
      } catch (err) {
        throw new Error(`Cannot write to stock-data.json: ${err.message}`);
      }

      // Git commit & push (fire-and-forget in background)
      gitCommitAndPush(`Remove image for ${productName}`).catch((e) => {
        console.warn("Git push failed for removeImage (non-fatal):", e.message);
      });
    } else {
      console.log(`[API] Product "${productName}" ${productFound ? 'already had no image' : 'not found in disk catalog'}`);
    }

    res.json({ 
      success: true, 
      message: updated ? `Image removed for ${productName}` : `Photo already removed for ${productName}`,
      updated,
      productFound
    });
  } catch (error) {
    console.error("Error in removeImage:", error.message, error.stack);
    res.status(500).json({ error: `Failed to remove image: ${error.message}` });
  }
});

// ===== SAMPLE ROOM FLAG =====
app.post("/api/updateSampleRoom", async (req, res) => {
  try {
    const { updates, commitMessage } = req.body; // { "productName": true/false, ... }
    if (!updates || typeof updates !== "object") {
      return res.status(400).json({ error: "Missing updates object" });
    }

    const raw = await fs.readFile(stockDataPath, "utf-8");
    const stockData = JSON.parse(raw);

    let changed = 0;
    stockData.forEach((group) => {
      if (!group.products) return;
      group.products.forEach((product) => {
        if (product.productName in updates) {
          product.inSampleRoom = !!updates[product.productName];
          changed++;
        }
      });
    });

    const jsonStr = JSON.stringify(stockData, null, 2);
    await fs.writeFile(stockDataPath, jsonStr);
    try {
      await fs.writeFile(hubStockDataPath, jsonStr);
    } catch (_) {}

    const msg = commitMessage || `Update Sample Room status for ${changed} items`;
    gitCommitAndPush(msg).catch((e) => {
      console.warn("Git push failed for updateSampleRoom (non-fatal):", e.message);
    });

    res.json({ message: `Updated ${changed} products in Sample Room`, changed });
  } catch (error) {
    console.error("Error in updateSampleRoom:", error.message);
    res.status(500).json({ error: `Failed to update: ${error.message}` });
  }
});

// ===== BROADCAST NOTIFICATIONS =====
app.post("/api/updateNotifications", async (req, res) => {
  try {
    const { notifications, commitMessage } = req.body;
    if (!Array.isArray(notifications)) {
      return res.status(400).json({ error: "notifications must be an array" });
    }
    const jsonStr = JSON.stringify(notifications, null, 2);
    await fs.writeFile(notificationsPath, jsonStr);
    try {
      await fs.writeFile(hubNotificationsPath, jsonStr);
    } catch (_) {}

    const msg = commitMessage || `Update broadcast notifications (${notifications.length})`;
    gitCommitAndPush(msg).catch((e) => {
      console.warn("Git push failed for notifications (non-fatal):", e.message);
    });

    res.json({ success: true, count: notifications.length });
  } catch (error) {
    console.error("Error in updateNotifications:", error.message);
    res.status(500).json({ error: error.message });
  }
});

app.post("/api/pushSync", async (req, res) => {
  try {
    const syncedBy = String(req.body?.syncedBy || "").replace(/["\r\n]/g, "").trim();
    const timestamp = getCommitTimestamp();
    const commitMsg = syncedBy
      ? `Stock Data Update ${timestamp} - synced by ${syncedBy}`
      : `Stock Data Update ${timestamp}`;
    const gitResult = await gitCommitAndPush(commitMsg);
    if (!gitResult.success) {
      return res.status(500).json({ success: false, error: gitResult.message, commitMsg });
    }
    res.json({ success: true, commitMsg, message: gitResult.message });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

app.get("/api/health", (req, res) => {
  res.json({ ok: true });
});

app.get("/api/tally-health", async (req, res) => {
  try {
    // Lightweight ping (just checks if Tally port 9000 XML server is listening without heavy export)
    const pingXML = `<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>List of Companies</ID></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY></ENVELOPE>`;
    const response = await axios.post(tallyUrl, pingXML, {
      timeout: 5000,
      headers: { "Content-Type": "text/xml" },
    });
    console.log("Tally health check success:", response.status);
    res.json({
      status: "success",
      data: "Tally is reachable",
      code: response.status,
    });
  } catch (error) {
    console.error("Tally health check failed:", error.message);
    res.status(500).json({ error: `Tally unreachable: ${error.message}` });
  }
});

app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});
