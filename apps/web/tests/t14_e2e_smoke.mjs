import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = path.resolve(__dirname, "..");
const DEMO_ORG_ID = "10000000-0000-4000-8000-000000000001";
const PORT = 3199;
const BASE_URL = `http://127.0.0.1:${PORT}`;

function collectFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...collectFiles(full, exts));
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const resp = await fetch(url);
      if (resp.status < 500) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Next.js server did not become ready at ${url} within ${timeoutMs}ms`);
}

test("T14 static accessibility, mobile responsiveness & security boundary checks", () => {
  const srcFiles = collectFiles(path.join(WEB_ROOT, "src"), [".ts", ".tsx"]);
  assert.ok(srcFiles.length >= 20);

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, "utf8");
    assert.ok(!content.toLowerCase().includes("wasteopt"), `Forbidden WasteOpt reference in ${file}`);
    assert.ok(
      !content.includes("SUPABASE_SERVICE_ROLE_KEY"),
      `Service role key must never be referenced in web app source (${file})`
    );
  }

  const shellContent = fs.readFileSync(path.join(WEB_ROOT, "src", "components", "AppShell.tsx"), "utf8");
  assert.match(shellContent, /Skip to main content/);
  assert.match(shellContent, /aria-label="Primary"/);
  assert.match(shellContent, /focus-visible:ring-2/);
  assert.match(shellContent, /SYNTHETIC DEMO DATA/);

  // Verify responsive table overflow wrappers on table-rendering screens
  for (const screen of ["overview", "inventory", "events", "reports", "settings"]) {
    const pageContent = fs.readFileSync(
      path.join(WEB_ROOT, "src", "app", "orgs", "[orgId]", screen, "page.tsx"),
      "utf8"
    );
    assert.match(pageContent, /overflow-x-auto/, `Missing mobile overflow-x-auto in ${screen}/page.tsx`);
    assert.match(pageContent, /scope="col"/, `Missing accessible <th scope="col"> in ${screen}/page.tsx`);
  }
});

test("T14 live Next.js SSR, SYNTHETIC DEMO banner, accessibility landmarks & 401 auth guard", async () => {
  const nextBin = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");
  const server = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", String(PORT)], {
    cwd: WEB_ROOT,
    stdio: "ignore",
    env: { ...process.env, NODE_ENV: "production" },
  });

  try {
    await waitForServer(`${BASE_URL}/`);

    // 1. Landing page renders sign-in/invite/org controls with labels
    const homeResp = await fetch(`${BASE_URL}/`);
    assert.equal(homeResp.status, 200);
    const homeHtml = await homeResp.text();
    assert.match(homeHtml, /PantryOpt/);
    assert.match(homeHtml, /Accept Organization Invitation/);
    assert.match(homeHtml, /View Synthetic Demo/);

    // 2. Synthetic demo overview renders explicit SYNTHETIC DEMO DATA banner + landmarks + workflow + triage
    const demoResp = await fetch(`${BASE_URL}/orgs/${DEMO_ORG_ID}/overview?demo=1`);
    assert.equal(demoResp.status, 200);
    const demoHtml = await demoResp.text();
    assert.match(demoHtml, /SYNTHETIC DEMO DATA/);
    assert.match(demoHtml, /Skip to main content/);
    assert.match(demoHtml, /id="main-content"/);
    assert.match(demoHtml, /aria-label="Primary"/);
    assert.match(demoHtml, /Distribution Workflow/);
    assert.match(demoHtml, /Needs Attention/);

    // 3. All workspace routes return 200 (and inventory?demo=1 & events?demo=1 render Quick Receive + Pick List)
    const invDemoResp = await fetch(`${BASE_URL}/orgs/${DEMO_ORG_ID}/inventory?demo=1`);
    assert.equal(invDemoResp.status, 200);
    const invDemoHtml = await invDemoResp.text();
    assert.match(invDemoHtml, /SYNTHETIC DEMO DATA/);
    assert.match(invDemoHtml, /Upload CSV/);
    assert.match(invDemoHtml, /Quick Receive/);

    const evtDemoResp = await fetch(`${BASE_URL}/orgs/${DEMO_ORG_ID}/events?demo=1`);
    assert.equal(evtDemoResp.status, 200);
    const evtDemoHtml = await evtDemoResp.text();
    assert.match(evtDemoHtml, /SYNTHETIC DEMO DATA/);
    assert.match(evtDemoHtml, /Volunteer Pick List/);

    for (const route of ["inventory", "events", "reports", "settings"]) {
      const resp = await fetch(`${BASE_URL}/orgs/${DEMO_ORG_ID}/${route}`);
      assert.equal(resp.status, 200, `Expected 200 for ${route}`);
    }

    // 4. Unauthenticated BFF routes fail closed with 401 + structured error contract
    for (const apiPath of [
      "/api/v1/orgs",
      `/api/v1/orgs/${DEMO_ORG_ID}/lots`,
      `/api/v1/orgs/${DEMO_ORG_ID}/audit`,
      `/api/v1/orgs/${DEMO_ORG_ID}/exports/inventory`,
    ]) {
      const apiResp = await fetch(`${BASE_URL}${apiPath}`);
      assert.equal(apiResp.status, 401, `Expected 401 for unauthenticated ${apiPath}`);
      const body = await apiResp.json();
      assert.equal(body.code, "UNAUTHORIZED");
      assert.ok(typeof body.requestId === "string" && body.requestId.length > 0);
    }
  } finally {
    server.kill("SIGTERM");
  }
});
