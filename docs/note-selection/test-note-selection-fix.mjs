// Browser test for the labels-and-marks fix (branch note-selection-261230).
// Serves the built app via `vite preview` (started separately on :4173).
// Usage: node test-note-selection-fix.mjs <baseUrl> <outDir>
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const base = process.argv[2] || "http://127.0.0.1:4173/";
const out = process.argv[3] || "/tmp/nstest-fix/shots";
mkdirSync(out, { recursive: true });

const log = (...a) => console.log("[test-fix]", ...a);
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

// Click note groups in order until the edit box shows `needle` in its
// "Kept with this note" line AND the note itself is pitched (a rest can
// carry the same labels, e.g. the Intro rest carries "Am(add9)").
// `extra` is an optional extra regex the box text must match (e.g. voice).
// Returns the box text, or "".
async function clickAnnotated(page, needle, extra = null) {
  const box = page.getByTestId("note-edit-box");
  const count = await page.evaluate(
    () =>
      [...document.querySelectorAll("svg [class]")].filter((e) =>
        /\babcjs-n\d+\b/.test(e.getAttribute("class") || ""),
      ).length,
  );
  log(`  ${count} note targets, looking for "${needle}"`);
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
      // Pitched note only: the "Note ..." line starts with a letter A-G.
      if (text.includes(needle) && /Note\s+[A-G]/.test(text) && (!extra || extra.test(text))) return text;
      await page.keyboard.press("Escape");
      await page.waitForTimeout(300);
    }
  }
  return "";
}

async function openBerceuse(page) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.waitForTimeout(800);
  await page.getByText("Berceuse pour Jericho", { exact: false }).first().click();
  await page.waitForSelector("svg", { timeout: 20000 });
  await page.waitForTimeout(1500);
}

const ALT = { A: "B", B: "C", C: "D", D: "E", E: "F", F: "G", G: "A" };
// Change the first pitch letter anywhere (a chord starts with "[").
const changeLetter = (s) => s.replace(/[A-Ga-g]/, (m) => ALT[m.toUpperCase()] || "E");

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});

// ---------------- desktop 1440x900, Berceuse ----------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log("PAGEERROR:", String(e).slice(0, 200)));
  await openBerceuse(page);

  // Layout: the notation must fit its box, not be cut off at the right edge.
  const overflow = await page.evaluate(() => {
    const d = document.querySelector('[data-testid="live-notation"]');
    return { sw: d.scrollWidth, cw: d.clientWidth };
  });
  check("notation fits its box (no right cut-off)", overflow.sw <= overflow.cw + 1, `scrollWidth=${overflow.sw} clientWidth=${overflow.cw}`);

  const box = page.getByTestId("note-edit-box");

  // --- the Am(add9) note, measure 3, voice 1 ---
  const amText = await clickAnnotated(page, "Am(add9)");
  check("Am(add9) note click opens the edit box", amText.length > 0, amText.slice(0, 160));
  const amError = await page.getByText("Not a valid ABC note").isVisible().catch(() => false);
  check("Am(add9) box opens with NO error", !amError);
  const confirmBtn = box.getByRole("button", { name: "Confirm" });
  // Confirm stays grey while nothing changed (a no-op confirm would just
  // close the box); it must turn green the moment the note changes.
  check("Am(add9) Confirm grey while unchanged (nothing to apply)", !(await confirmBtn.isEnabled().catch(() => true)));
  const inputVal = await box.locator("input").inputValue();
  check("input holds the bare note token only", /^[A-Ga-gz^_=]/.test(inputVal) && !inputVal.includes('"') && !inputVal.includes("!"), inputVal);
  await page.screenshot({ path: `${out}/01-am-add9-selected.png` });

  const changed = changeLetter(inputVal);
  await box.locator("input").fill(changed);
  await page.waitForTimeout(700);
  check("Am(add9) Confirm green once the note changes", await confirmBtn.isEnabled().catch(() => false));
  const previewShown = await page.getByText("Previewing in the score above").isVisible().catch(() => false);
  check("Am(add9) change live-previews", previewShown);
  await page.screenshot({ path: `${out}/02-am-add9-preview.png` });

  await confirmBtn.click();
  await page.waitForTimeout(1200);
  check("Am(add9) Confirm closes the edit box", !(await box.isVisible().catch(() => false)));
  const abc = await page.locator("textarea").inputValue();
  // The changed line is the one carrying !mp! (the first "Am(add9)" line is
  // the Intro rest, which was not touched).
  const amLine = abc.split("\n").find((l) => l.includes("!mp!")) || "";
  check("labels survive Confirm (Am(add9) still in the ABC)", amLine.includes('"Am(add9)"'), amLine.slice(0, 120));
  check("dynamics survive Confirm (!mp! still there)", amLine.includes("!mp!"), amLine.slice(0, 120));
  check("note itself changed in that line", amLine.includes(`!mp!${changed}`), amLine.slice(0, 120));
  await page.screenshot({ path: `${out}/03-am-add9-applied.png` });

  // --- the low A with !pp!, Piano main gauche, voice 4 ---
  const ppText = await clickAnnotated(page, "loudness pp", /voice 4/);
  check("!pp! note click opens the edit box", ppText.length > 0, ppText.slice(0, 160));
  const ppError = await page.getByText("Not a valid ABC note").isVisible().catch(() => false);
  check("!pp! box opens with NO error", !ppError);
  const ppInput = await box.locator("input").inputValue();
  const ppChanged = changeLetter(ppInput);
  const ppBefore = await page.locator("textarea").inputValue();
  const ppCountBefore = (ppBefore.match(/!pp!/g) || []).length;
  await box.locator("input").fill(ppChanged);
  await page.waitForTimeout(700);
  await box.getByRole("button", { name: "Confirm" }).click();
  await page.waitForTimeout(1200);
  const abc2 = await page.locator("textarea").inputValue();
  const ppCountAfter = (abc2.match(/!pp!/g) || []).length;
  check("!pp! survives Confirm (same count as before)", ppCountAfter === ppCountBefore && ppCountAfter > 0, `before=${ppCountBefore} after=${ppCountAfter}`);
  check("low note itself changed", abc2.includes(`!pp!${ppChanged}`), `!pp!${ppChanged}`);
  await page.screenshot({ path: `${out}/04-pp-applied.png` });

  // --- invalid input is still rejected, score unchanged ---
  const abcBefore = await page.locator("textarea").inputValue();
  await clickAnnotated(page, "Am(add9)");
  await box.locator("input").fill("QQQ");
  await page.waitForTimeout(500);
  const errShown = await page.getByText("Not a valid ABC note").isVisible().catch(() => false);
  const previewGone = !(await page.getByText("Previewing in the score above").isVisible().catch(() => false));
  const confirmDisabled = !(await box.getByRole("button", { name: "Confirm" }).isEnabled().catch(() => true));
  check("invalid input rejected, no preview, Confirm disabled", errShown && previewGone && confirmDisabled);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  const abcAfter = await page.locator("textarea").inputValue();
  check("rejected input leaves the ABC unchanged", abcAfter === abcBefore);
  await ctx.close();
}

// ---------------- iPhone-size 390x844, Berceuse ----------------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log("iphone PAGEERROR:", String(e).slice(0, 200)));
  await openBerceuse(page);
  const box = page.getByTestId("note-edit-box");
  const amText = await clickAnnotated(page, "Am(add9)");
  check("iphone: Am(add9) note opens the edit box", amText.length > 0, amText.slice(0, 160));
  const amError = await page.getByText("Not a valid ABC note").isVisible().catch(() => false);
  check("iphone: box opens with NO error", !amError);
  const inputVal = await box.locator("input").inputValue();
  await box.locator("input").fill(changeLetter(inputVal));
  await page.waitForTimeout(700);
  const previewShown = await page.getByText("Previewing in the score above").isVisible().catch(() => false);
  check("iphone: change previews", previewShown);
  await page.screenshot({ path: `${out}/05-iphone-am-add9-preview.png` });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
