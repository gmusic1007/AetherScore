// Tunnel walkthrough: pp -> ff on Berceuse through the public preview link.
// Usage: node walk-berceuse-dynamics.mjs <tunnelUrl> <outDir>
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const base = process.argv[2];
const out = process.argv[3] || "/tmp/nstest-dyn/shots";
mkdirSync(out, { recursive: true });
const log = (...a) => console.log("[walk-dyn]", ...a);
const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok, extra });
  log(`${ok ? "PASS" : "FAIL"} — ${name}${extra ? " — " + extra : ""}`);
};

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
page.on("pageerror", (e) => log("PAGEERROR:", String(e).slice(0, 200)));
await page.goto(base, { waitUntil: "networkidle", timeout: 60000 });
await page.waitForTimeout(1000);
await page.getByText("Berceuse pour Jericho", { exact: false }).first().click();
await page.waitForSelector("svg", { timeout: 30000 });
await page.waitForTimeout(1500);
const box = page.getByTestId("note-edit-box");

// Click note targets in order until the pp note in voice 4 opens.
let found = "";
const count = await page.evaluate(
  () =>
    [...document.querySelectorAll("svg [class]")].filter((e) =>
      /\babcjs-n\d+\b/.test(e.getAttribute("class") || ""),
    ).length,
);
for (let i = 0; i < count && !found; i++) {
  await page.evaluate((idx) => {
    const els = [...document.querySelectorAll("svg [class]")].filter((e) =>
      /\babcjs-n\d+\b/.test(e.getAttribute("class") || ""),
    );
    if (els[idx]) els[idx].scrollIntoView({ block: "center" });
  }, i);
  await page.waitForTimeout(200);
  const t = await page.evaluate((idx) => {
    const els = [...document.querySelectorAll("svg [class]")].filter((e) =>
      /\babcjs-n\d+\b/.test(e.getAttribute("class") || ""),
    );
    const el = els[idx];
    if (!el) return null;
    const ink = el.querySelector("path, ellipse") || el;
    const r = ink.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, i);
  if (!t) continue;
  await page.mouse.click(t.x, t.y);
  await page.waitForTimeout(350);
  if (await box.isVisible().catch(() => false)) {
    const text = (await box.textContent().catch(() => "")) || "";
    if (text.includes("loudness pp") && /voice 4/.test(text)) found = text;
    else {
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
  }
}
check("tunnel: pp note opens the edit box", found.length > 0, found.slice(0, 120));
const select = box.getByTestId("dynamic-select");
check("tunnel: Loudness list shows pp", (await select.inputValue().catch(() => "")) === "pp");
await select.selectOption("ff");
await page.waitForTimeout(700);
const confirm = box.getByRole("button", { name: "Confirm" });
check("tunnel: ff enables Confirm", await confirm.isEnabled().catch(() => false));
check(
  "tunnel: ff previews",
  await page.getByText("Previewing in the score above").isVisible().catch(() => false),
);
await page.screenshot({ path: `${out}/05-tunnel-dyn-ff.png` });
await confirm.click();
await page.waitForTimeout(1200);
const abc = await page.locator("textarea").inputValue();
check("tunnel: ABC reads !ff!A,,2 after Confirm", abc.includes("!ff!A,,2"));
check("tunnel: pp count is 9", (abc.match(/!pp!/g) || []).length === 9);
await page.screenshot({ path: `${out}/06-tunnel-dyn-applied.png` });
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
