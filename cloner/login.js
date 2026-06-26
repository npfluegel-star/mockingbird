#!/usr/bin/env node
// Login pre-step: perform a login flow ONCE and save the authenticated Playwright
// storage state (cookies + localStorage). explore.js / capture.js then consume it via
// --auth to operate INSIDE an auth-gated app.
//
//   node login.js --url https://www.saucedemo.com --user standard_user --pass secret_sauce \
//     --user-sel '#user-name' --pass-sel '#password' --submit-sel '#login-button' \
//     --success-url /inventory.html --out session.json
//
// The output session file holds live credentials — keep it OUT of git (it is gitignored).
// Selectors auto-detect when omitted; pass them explicitly for reliability.

import { chromium } from "playwright";
import fs from "node:fs/promises";
import path from "node:path";

function parseArgs(argv) {
  const a = {
    url: null,
    out: "session.json",
    user: null,
    pass: null,
    userSel: null,
    passSel: null,
    submitSel: null,
    successUrl: null,
    successSel: null,
    headed: false,
    shot: null,
  };
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if (k === "--url") a.url = argv[++i];
    else if (k === "--out") a.out = argv[++i];
    else if (k === "--user") a.user = argv[++i];
    else if (k === "--pass") a.pass = argv[++i];
    else if (k === "--user-sel") a.userSel = argv[++i];
    else if (k === "--pass-sel") a.passSel = argv[++i];
    else if (k === "--submit-sel") a.submitSel = argv[++i];
    else if (k === "--success-url") a.successUrl = argv[++i];
    else if (k === "--success-sel") a.successSel = argv[++i];
    else if (k === "--headed") a.headed = true;
    else if (k === "--shot") a.shot = argv[++i];
  }
  return a;
}

// Auto-detect the username / submit controls when not given (password is always type=password).
const USER_CANDIDATES = [
  "input[type=email]",
  "input[name*=user i]",
  "input[name*=email i]",
  "input[id*=user i]",
  "input[id*=email i]",
  "input[type=text]",
];
const SUBMIT_CANDIDATES = ["button[type=submit]", "input[type=submit]", "form button", "button"];

async function firstPresent(page, selectors) {
  for (const s of selectors) {
    if (await page.$(s)) return s;
  }
  return null;
}

async function main() {
  const args = parseArgs(process.argv);
  if (!args.url || !args.user || !args.pass) {
    console.error("usage: login.js --url <loginUrl> --user <u> --pass <p> [--user-sel ..] [--pass-sel ..] [--submit-sel ..] [--success-url ..|--success-sel ..] --out <file>");
    process.exit(1);
  }

  const browser = await chromium.launch({ headless: !args.headed });
  const context = await browser.newContext({ viewport: { width: 1100, height: 900 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  try {
    await page.goto(args.url, { waitUntil: "networkidle" });

    const userSel = args.userSel || (await firstPresent(page, USER_CANDIDATES));
    const passSel = args.passSel || (await firstPresent(page, ["input[type=password]"]));
    const submitSel = args.submitSel || (await firstPresent(page, SUBMIT_CANDIDATES));
    if (!userSel || !passSel || !submitSel) {
      throw new Error(`could not locate login fields (user=${userSel} pass=${passSel} submit=${submitSel}); pass --user-sel/--pass-sel/--submit-sel`);
    }
    console.log(`  fields: user=${userSel}  pass=${passSel}  submit=${submitSel}`);

    await page.fill(userSel, args.user);
    await page.fill(passSel, args.pass);
    const beforeUrl = page.url();
    await page.click(submitSel);

    // wait for the success signal
    if (args.successUrl) {
      await page.waitForURL((u) => u.toString().includes(args.successUrl), { timeout: 15000 });
    } else if (args.successSel) {
      await page.waitForSelector(args.successSel, { timeout: 15000 });
    } else {
      // default: the login form should go away / the URL should change
      await page.waitForFunction(() => !document.querySelector("input[type=password]"), { timeout: 15000 }).catch(() => {});
      await page.waitForLoadState("networkidle").catch(() => {});
    }

    // verify we actually got past the wall
    const stillHasPassword = await page.$("input[type=password]");
    if (stillHasPassword && page.url() === beforeUrl) {
      const err = await page
        .$eval("[data-test=error], .error, [role=alert]", (el) => el.textContent.trim())
        .catch(() => "");
      throw new Error(`login appears to have failed (still on the login page)${err ? `: ${err}` : ""}`);
    }

    await fs.mkdir(path.dirname(path.resolve(args.out)), { recursive: true }).catch(() => {});
    await context.storageState({ path: args.out });
    if (args.shot) await page.screenshot({ path: args.shot, fullPage: true });

    console.log(`\n✅ logged in. landing: ${page.url()}`);
    console.log(`   session saved → ${args.out}  (DO NOT commit — contains live credentials)`);
    console.log(`   next: explore.js / capture.js --auth ${args.out} --seed <landing path>`);
  } finally {
    await context.close();
    await browser.close();
  }
}

main().catch((e) => {
  console.error("login failed:", e.message);
  process.exit(1);
});
