// Tunnel walkthrough for the labels-and-marks fix (branch note-selection-261230).
// Opens the public preview URL, opens Berceuse, clicks the Am(add9) note,
// changes A2 -> B2 and CONFIRMS, then screenshots the ABC line proving the
// labels and !mp! survived. The change lives only in this throwaway
// browser's localStorage; nothing on the server or in the repo is touched.
// Usage: node walk-berceuse-confirm.mjs <tunnelUrl> <outDir>
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const base = process.argv[2];
const out = process.argv[3] || "/tmp/berceuse-confirm/shots";
if (!base) { console.error("usage: node walk-berceuse-confirm.mjs <tunnelUrl> [outDir]"); process.exit(2); }
mkdirSync(out, { recursive: true });

const log = (...a) => console.log("[walk-confirm]", ...a);
const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok, extra });
  log(`${ok ? "PASS" : "FAIL"} — ${name}${extra ? " — " + extra : ""}`);
};

async function noteTargets(page) {
  await page.getByTestId("live-notation").scrollIntoViewIfNeeded().catch(() => {});
  await page.waitForTimeout(300);
  return await page.evaluate(() => {
    const els = [...document.querySelectorAll("svg [class]")].filter((e) =>
      /\babcjs-n\d+\b/.test(e.getAttribute("class") || ""),
    );
    return els
      .map((el) => {
        const ink = el.querySelector("path, ellipse") || el;
        const r = ink.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, cls: el.getAttribute("class") };
      })
      .filter((t) => t.x > 0 && t.y > 0);
  });
}

async function clickAnnotated(page, needle, extra = null) {
  const box = page.getByTestId("note-edit-box");
  const count = await page.evaluate(
    () =>
      [...document.querySelectorAll("svg [class]")].filter((e) =>
        /\babcjs-n\d+\b/.test(e.getAttribute("class") || ""),
      ).length,
  );
  for (let i = 0; i < count; i++) {
    await page.evaluate((idx) => {
      const els = [...document.querySelectorAll("svg [class]")].filter((e) =>
        /\babcjs-n\d+\b/.test(e.getAttribute("class") || ""),
      );
      if (els[idx]) els[idx].scrollIntoView({ block: "nearest" });
    }, i);
    await page.waitForTimeout(200);
    const targets = await noteTargets(page);
    const t = targets[i];
    if (!t) continue;
    await page.mouse.click(t.x, t.y);
    await page.waitForTimeout(350);
    if (await box.isVisible().catch(() => false)) {
      const text = (await box.textContent().catch(() => "")) || "";
      if (text.includes(needle) && /Note\s+[A-G]/.test(text) && (!extra || extra.test(text))) return text;
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
  }
  return "";
}

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});

const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => log("PAGEERROR:", String(e).slice(0, 200)));
await page.goto(base, { waitUntil: "networkidle", timeout: 60000 });
await page.waitForTimeout(1500);
const dashText = (await page.locator("body").innerText().catch(() => "")) || "";
check("tunnel serves the dashboard with Berceuse", dashText.includes("Berceuse pour Jericho"));
await page.getByText("Berceuse pour Jericho", { exact: false }).first().click();
await page.waitForSelector("svg", { timeout: 30000 });
await page.waitForTimeout(1500);

const box = page.getByTestId("note-edit-box");
const amText = await clickAnnotated(page, "Am(add9)");
check("tunnel: Am(add9) note opens the edit box", amText.length > 0, amText.slice(0, 160));
const amError = await page.getByText("Not a valid ABC note").isVisible().catch(() => false);
check("tunnel: box opens with NO error", !amError);
const inputVal = await box.locator("input").inputValue();
check("tunnel: input holds the bare note token", inputVal === "A2", inputVal);
await page.screenshot({ path: `${out}/01-tunnel-am-add9-selected.png` });

await box.locator("input").fill("B2");
await page.waitForTimeout(700);
const previewShown = await page.getByText("Previewing in the score above").isVisible().catch(() => false);
check("tunnel: change previews", previewShown);
await page.screenshot({ path: `${out}/02-tunnel-am-add9-preview.png` });

await box.getByRole("button", { name: "Confirm" }).click();
await page.waitForTimeout(1200);
check("tunnel: Confirm closes the edit box", !(await box.isVisible().catch(() => false)));
const abc = await page.locator("textarea").inputValue();
const amLine = abc.split("\n").find((l) => l.includes("!mp!")) || "";
check("tunnel: labels + !mp! survive Confirm", amLine.includes('"Am(add9)"') && amLine.includes("!mp!B2"), amLine.slice(0, 130));
await page.screenshot({ path: `${out}/03-tunnel-am-add9-applied.png` });
log("applied line:", amLine.slice(0, 130));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
