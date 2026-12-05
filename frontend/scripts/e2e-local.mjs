import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import puppeteer from "puppeteer-core";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const distIndex = path.join(frontendDir, "dist", "index.html");
const CHROME_PATH = process.env.CHROME_PATH || "/usr/bin/google-chrome";
const HARDHAT_RPC = { host: "127.0.0.1", port: 8545 };

function httpPostJson({ host, port }, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      {
        host,
        port,
        path: "/",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(data),
        },
        timeout: 4000,
      },
      (res) => {
        let chunks = "";
        res.setEncoding("utf8");
        res.on("data", (c) => (chunks += c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(chunks));
          } catch (err) {
            reject(err);
          }
        });
      },
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error("RPC request timed out")));
    req.write(data);
    req.end();
  });
}

function httpGetOk(host, port) {
  return new Promise((resolve) => {
    const req = http.get({ host, port, path: "/", timeout: 2000 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 400);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => {
      req.destroy();
      resolve(false);
    });
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() => resolve(addr.port));
    });
    srv.on("error", reject);
  });
}

async function waitForServer(host, port, timeoutMs = 20_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await httpGetOk(host, port)) return;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Server at http://${host}:${port} did not start within ${timeoutMs}ms`);
}

async function checkHardhatNode() {
  const res = await httpPostJson(HARDHAT_RPC, {
    jsonrpc: "2.0",
    method: "eth_chainId",
    params: [],
    id: 1,
  });
  if (res?.result !== "0x7a69") {
    throw new Error(`Expected chainId 0x7a69 on 127.0.0.1:8545, got ${JSON.stringify(res)}`);
  }
}

async function waitForHandValues(page) {
  await page.waitForFunction(
    () => {
      for (let i = 0; i < 5; i++) {
        const el = document.querySelector(`[data-testid="my-tile-${i}-value"]`);
        if (!el) return false;
        const n = Number(el.textContent?.trim());
        if (!Number.isInteger(n) || n < 1 || n > 16) return false;
      }
      return true;
    },
    { timeout: 25_000 },
  );
  return page.evaluate(() =>
    Array.from({ length: 5 }, (_, i) =>
      Number(document.querySelector(`[data-testid="my-tile-${i}-value"]`).textContent.trim()),
    ),
  );
}

async function commitSlot(page, slot) {
  const tileSelector = `button[data-testid="my-tile-${slot}"]`;
  await page.waitForSelector(tileSelector, { timeout: 25_000 });
  await page.click(tileSelector);

  const commitSelector = `[data-testid="commit-tile-btn"]:not([disabled])`;
  await page.waitForSelector(commitSelector, { timeout: 10_000 });
  await page.click(commitSelector);

  // Wait until tx finishes (busy banner clears and tile becomes locked/used).
  await page.waitForFunction(
    (s) => {
      const busy = document.querySelector('[data-testid="table-busy"]');
      const tileBtn = document.querySelector(`button[data-testid="my-tile-${s}"]`);
      return !busy && !tileBtn;
    },
    { timeout: 30_000 },
    slot,
  );
}

async function waitForRoundOutcome(page, roundNumber) {
  await page.waitForFunction(
    (r) => {
      const el = document.querySelector(`[data-testid="round-step-${r}"] .round-outcome`);
      if (!el) return false;
      const text = el.textContent?.trim() || "";
      return text === "You" || text === "Opponent" || text === "Tie";
    },
    { timeout: 30_000 },
    roundNumber,
  );
}

async function main() {
  console.log("[e2e] Checking local Hardhat FHEVM node on 127.0.0.1:8545...");
  await checkHardhatNode();

  const port = await getFreePort();
  const usePreview = fs.existsSync(distIndex);
  const viteBin = path.join(frontendDir, "node_modules", ".bin", "vite");
  const args = usePreview
    ? ["preview", "--host", "127.0.0.1", "--port", String(port), "--strictPort"]
    : ["--host", "127.0.0.1", "--port", String(port), "--strictPort"];

  console.log(`[e2e] Starting vite ${usePreview ? "preview" : "dev"} on port ${port}...`);
  const server = spawn(viteBin, args, {
    cwd: frontendDir,
    stdio: ["ignore", "pipe", "pipe"],
  });

  let serverLogs = "";
  server.stdout.on("data", (d) => (serverLogs += d.toString()));
  server.stderr.on("data", (d) => (serverLogs += d.toString()));

  let browser;
  const errors = [];
  let hostPage;
  let guestPage;
  try {
    await waitForServer("127.0.0.1", port);
    const baseUrl = `http://127.0.0.1:${port}/?net=local`;

    browser = await puppeteer.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: [
        "--no-sandbox",
        "--disable-setuid-sandbox",
        "--disable-dev-shm-usage",
        "--no-proxy-server",
      ],
    });

    const hostCtx = await browser.createBrowserContext();
    const guestCtx = await browser.createBrowserContext();
    hostPage = await hostCtx.newPage();
    guestPage = await guestCtx.newPage();

    await hostPage.setViewport({ width: 1280, height: 900 });
    await guestPage.setViewport({ width: 390, height: 844 });

    for (const [label, p] of [
      ["host", hostPage],
      ["guest", guestPage],
    ]) {
      p.on("pageerror", (err) => errors.push(`[${label} pageerror] ${err.message}`));
      p.on("console", (msg) => {
        if (msg.type() === "error") {
          errors.push(`[${label} console.error] ${msg.text()}`);
        }
      });
    }

    // 1. Host creates open table with Dev Account #1
    await hostPage.goto(baseUrl, { waitUntil: "networkidle0" });
    await hostPage.waitForSelector('[data-testid="dev-account-select"]');
    await hostPage.select('[data-testid="dev-account-select"]', "1");
    await hostPage.waitForSelector('[data-testid="create-open-btn"]:not([disabled])');
    await hostPage.click('[data-testid="create-open-btn"]');

    await hostPage.waitForFunction(() => /^#\/game\/\d+$/.test(window.location.hash), {
      timeout: 20_000,
    });
    const gameId = await hostPage.evaluate(() => window.location.hash.replace("#/game/", ""));
    console.log(`[e2e] Host created Table #${gameId}`);

    // 2. Guest joins from lobby with Dev Account #2
    await guestPage.goto(baseUrl, { waitUntil: "networkidle0" });
    await guestPage.waitForSelector('[data-testid="dev-account-select"]');
    await guestPage.select('[data-testid="dev-account-select"]', "2");
    const joinBtn = `[data-testid="join-game-${gameId}"]`;
    await guestPage.waitForSelector(joinBtn, { timeout: 20_000 });
    await guestPage.click(joinBtn);

    await guestPage.waitForFunction(
      (id) => window.location.hash === `#/game/${id}`,
      { timeout: 20_000 },
      gameId,
    );

    // Wait for both pages to see Active status
    for (const p of [hostPage, guestPage]) {
      await p.waitForFunction(
        () => document.querySelector('[data-testid="table-status"]')?.textContent?.trim() === "Active",
        { timeout: 20_000 },
      );
    }
    console.log(`[e2e] Guest joined Table #${gameId} — status Active`);

    // 3. Both players unseal their encrypted hands
    await hostPage.waitForSelector('[data-testid="unseal-hand-btn"]');
    await hostPage.click('[data-testid="unseal-hand-btn"]');
    const hostHand = await waitForHandValues(hostPage);
    console.log(`[e2e] Host unsealed hand: [${hostHand.join(", ")}]`);

    await guestPage.waitForSelector('[data-testid="unseal-hand-btn"]');
    await guestPage.click('[data-testid="unseal-hand-btn"]');
    const guestHand = await waitForHandValues(guestPage);
    console.log(`[e2e] Guest unsealed hand: [${guestHand.join(", ")}]`);

    // 4. Play all 5 rounds alternating first mover
    const hostSlots = [0, 1, 2, 3, 4];
    const guestSlots = [4, 3, 2, 1, 0];
    let expectedHostScore = 0;
    let expectedGuestScore = 0;

    for (let r = 0; r < 5; r++) {
      const hSlot = hostSlots[r];
      const gSlot = guestSlots[r];
      if (r % 2 === 0) {
        await commitSlot(hostPage, hSlot);
        await commitSlot(guestPage, gSlot);
      } else {
        await commitSlot(guestPage, gSlot);
        await commitSlot(hostPage, hSlot);
      }

      const hVal = hostHand[hSlot];
      const gVal = guestHand[gSlot];
      if (hVal > gVal) expectedHostScore += r + 1;
      else if (gVal > hVal) expectedGuestScore += r + 1;

      await Promise.all([
        waitForRoundOutcome(hostPage, r + 1),
        waitForRoundOutcome(guestPage, r + 1),
      ]);
      console.log(
        `[e2e] Round ${r + 1} resolved: Host(${hVal}) vs Guest(${gVal}) -> score ${expectedHostScore}-${expectedGuestScore}`,
      );
    }

    // 5. Reveal & settle onchain
    await hostPage.waitForSelector('[data-testid="reveal-settle-btn"]:not([disabled])', {
      timeout: 25_000,
    });
    console.log("[e2e] All 5 rounds complete — clicking Reveal & settle...");
    await hostPage.click('[data-testid="reveal-settle-btn"]');

    // 6. Assert Finished banner + verified panel + matching clear scores on both clients
    for (const [label, p] of [
      ["host", hostPage],
      ["guest", guestPage],
    ]) {
      await p.waitForSelector('[data-testid="finished-banner"]', { timeout: 30_000 });
      await p.waitForSelector('[data-testid="verified-panel"]', { timeout: 15_000 });
      const banner = await p.$eval('[data-testid="finished-banner"]', (el) =>
        el.textContent?.trim(),
      );
      console.log(`[e2e] ${label} finished banner: ${banner}`);
    }

    const hostDisplayedMyScore = await hostPage.$eval(
      '[data-testid="my-score"] .score-val',
      (el) => Number(el.textContent?.trim()),
    );
    const hostDisplayedOppScore = await hostPage.$eval(
      '[data-testid="opponent-score"] .score-val',
      (el) => Number(el.textContent?.trim()),
    );
    if (
      hostDisplayedMyScore !== expectedHostScore ||
      hostDisplayedOppScore !== expectedGuestScore
    ) {
      throw new Error(
        `Score mismatch! Expected ${expectedHostScore}-${expectedGuestScore}, got ${hostDisplayedMyScore}-${hostDisplayedOppScore}`,
      );
    }

    // Check 390px mobile layout has no horizontal overflow
    const guestOverflow = await guestPage.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    if (guestOverflow > 2) {
      throw new Error(`Mobile 390px layout overflowed horizontally by ${guestOverflow}px`);
    }

    if (errors.length > 0) {
      throw new Error(`Browser errors detected:\n${errors.join("\n")}`);
    }

    console.log(
      `[e2e] PASS — Table #${gameId} played & settled (${expectedHostScore}-${expectedGuestScore}), zero console/page errors, 390px layout clean.`,
    );
  } catch (err) {
    console.error("[e2e] FAIL:", err);
    if (errors.length > 0) {
      console.error("[e2e] Captured browser errors:\n" + errors.join("\n"));
    }
    for (const [label, p] of [
      ["host", hostPage],
      ["guest", guestPage],
    ]) {
      if (!p) continue;
      try {
        const uiErr = await p.evaluate(
          () => document.querySelector('[data-testid="table-error"], [data-testid="lobby-error"]')?.textContent?.trim() || "",
        );
        if (uiErr) console.error(`[e2e] ${label} UI error banner: ${uiErr}`);
      } catch {
        // Ignore evaluation errors during teardown.
      }
    }
    if (serverLogs) {
      console.error("[e2e] Vite output:\n" + serverLogs);
    }
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.kill("SIGTERM");
  }
}

await main();
