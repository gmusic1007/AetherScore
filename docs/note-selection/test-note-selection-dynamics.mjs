// Browser test for dynamics editing (branch note-selection-261230).
// Serves the built app via `vite preview` (started separately on :4173).
// Usage: node test-note-selection-dynamics.mjs <baseUrl> <outDir>
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const base = process.argv[2] || "http://127.0.0.1:4173/";
const out = process.argv[3] || "/tmp/nstest-dyn/shots";
mkdirSync(out, { recursive: true });

const log = (...a) => console.log("[test-dyn]", ...a);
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

// Click note groups in order until the edit box shows `needle` in its text
// AND the note itself is pitched. Returns the box text, or "".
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
    // Scroll first, then read the coordinates in a separate step: the old
    // two-step helper re-fetched a FILTERED target list (dropping elements
    // scrolled out of view), so its index drifted from the scrolled element
    // and the last notes of the piece were never clicked.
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
      if (text.includes(needle) && /Note\s+(\[|[A-G])/.test(text) && (!extra || extra.test(text))) return text;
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

const countOf = (abc, token) => (abc.match(new RegExp(token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "g")) || []).length;
const abcOf = (page) => page.locator("textarea").inputValue();
const boxOf = (page) => page.getByTestId("note-edit-box");
const dynSelectOf = (page) => boxOf(page).getByTestId("dynamic-select");
const confirmOf = (page) => boxOf(page).getByRole("button", { name: "Confirm" });
const previewVisible = async (page) =>
  page.getByText("Previewing in the score above").isVisible().catch(() => false);
const anyErrorVisible = async (page) =>
  (await page.getByText("Not a valid ABC note").isVisible().catch(() => false)) ||
  (await page.getByText(/reads as|is a loudness|is a mark|is not a loudness/).first().isVisible().catch(() => false));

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
  const box = boxOf(page);

  // --- the low A with pp, Piano main gauche, voice 4 ---
  const ppText = await clickAnnotated(page, "loudness pp", /voice 4/);
  check("pp note click opens the edit box", ppText.length > 0, ppText.slice(0, 160));
  check(
    "Loudness list shows pp for the note",
    (await dynSelectOf(page).inputValue().catch(() => "")) === "pp",
  );
  const ppErr = await anyErrorVisible(page);
  check("pp box opens with NO error", !ppErr);

  // --- dropdown pp -> ff ---
  await dynSelectOf(page).selectOption("ff");
  await page.waitForTimeout(700);
  check("dropdown ff: Confirm enabled", await confirmOf(page).isEnabled().catch(() => false));
  check("dropdown ff: live preview shown", await previewVisible(page));
  await page.screenshot({ path: `${out}/01-dyn-dropdown-ff.png` });
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  check("dropdown ff: Confirm closes the edit box", !(await box.isVisible().catch(() => false)));
  let abc = await abcOf(page);
  check("dropdown ff: ABC reads !ff!A,,2, note unchanged", abc.includes("!ff!A,,2"), abc.split("\n").find((l) => l.includes("A,,2"))?.slice(0, 100) || "");
  check("dropdown ff: pp count dropped by one", countOf(abc, "!pp!") === 9, `pp=${countOf(abc, "!pp!")}`);

  // --- back to pp via the dropdown ---
  const ffText = await clickAnnotated(page, "loudness ff", /voice 4/);
  check("ff note click opens the edit box", ffText.length > 0, ffText.slice(0, 120));
  check("Loudness list shows ff for the changed note", (await dynSelectOf(page).inputValue().catch(() => "")) === "ff");
  await dynSelectOf(page).selectOption("pp");
  await page.waitForTimeout(700);
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  abc = await abcOf(page);
  check("back to pp: ABC reads !pp!A,,2 again", abc.includes("!pp!A,,2"));
  check("back to pp: pp count back to 10", countOf(abc, "!pp!") === 10, `pp=${countOf(abc, "!pp!")}`);

  // --- typed "!ff!A,,2" changes only the dynamic ---
  await clickAnnotated(page, "loudness pp", /voice 4/);
  await box.locator("input").fill("!ff!A,,2");
  await page.waitForTimeout(700);
  check("typed !ff!A,,2: NO error", !(await anyErrorVisible(page)));
  check("typed !ff!A,,2: Confirm enabled", await confirmOf(page).isEnabled().catch(() => false));
  check("typed !ff!A,,2: preview shown", await previewVisible(page));
  check(
    "typed !ff!A,,2: Loudness list follows the typed dynamic",
    (await dynSelectOf(page).inputValue().catch(() => "")) === "ff",
  );
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  abc = await abcOf(page);
  check("typed !ff!A,,2: ABC reads !ff!A,,2", abc.includes("!ff!A,,2"));
  check("typed !ff!A,,2: pp count is 9", countOf(abc, "!pp!") === 9, `pp=${countOf(abc, "!pp!")}`);
  // back to pp
  await clickAnnotated(page, "loudness ff", /voice 4/);
  await dynSelectOf(page).selectOption("pp");
  await page.waitForTimeout(500);
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  abc = await abcOf(page);
  check("typed round-trip: back to pp", abc.includes("!pp!A,,2") && countOf(abc, "!pp!") === 10);

  // --- bare "ff" is rejected as a loudness name, score unchanged ---
  const beforeFf = await abcOf(page);
  await clickAnnotated(page, "loudness pp", /voice 4/);
  await box.locator("input").fill("ff");
  await page.waitForTimeout(500);
  const ffErr = await page.getByText(/reads as 2 F notes/).isVisible().catch(() => false);
  check("bare ff: loudness error shown", ffErr);
  check("bare ff: Confirm disabled", !(await confirmOf(page).isEnabled().catch(() => true)));
  check("bare ff: NO preview shown", !(await previewVisible(page)));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  check("bare ff: ABC unchanged", (await abcOf(page)) === beforeFf);

  // --- typed "!ff!" alone changes only the dynamic ---
  await clickAnnotated(page, "loudness pp", /voice 4/);
  await box.locator("input").fill("!ff!");
  await page.waitForTimeout(700);
  check("typed !ff! alone: NO error", !(await anyErrorVisible(page)));
  check("typed !ff! alone: Confirm enabled", await confirmOf(page).isEnabled().catch(() => false));
  check("typed !ff! alone: preview shown", await previewVisible(page));
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  abc = await abcOf(page);
  check("typed !ff! alone: ABC reads !ff!A,,2", abc.includes("!ff!A,,2"));
  // back to pp
  await clickAnnotated(page, "loudness ff", /voice 4/);
  await dynSelectOf(page).selectOption("pp");
  await page.waitForTimeout(500);
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  check("typed !ff! round-trip: back to pp", (await abcOf(page)).includes("!pp!A,,2"));

  // --- unknown "!zzz!" is rejected, score unchanged ---
  const beforeZzz = await abcOf(page);
  await clickAnnotated(page, "loudness pp", /voice 4/);
  await box.locator("input").fill("!zzz!");
  await page.waitForTimeout(500);
  const zzzErr = await page.getByText(/is not a loudness/).isVisible().catch(() => false);
  check("typed !zzz!: error shown", zzzErr);
  check("typed !zzz!: Confirm disabled", !(await confirmOf(page).isEnabled().catch(() => true)));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  check("typed !zzz!: ABC unchanged", (await abcOf(page)) === beforeZzz);

  // --- typing the current text exactly: no preview, Confirm disabled ---
  await clickAnnotated(page, "loudness pp", /voice 4/);
  await box.locator("input").fill("!pp!A,,2");
  await page.waitForTimeout(600);
  check("typed current text: NO preview shown", !(await previewVisible(page)));
  check("typed current text: Confirm disabled (nothing to apply)", !(await confirmOf(page).isEnabled().catch(() => true)));
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);

  // --- clicking the rendered "pp" marking itself selects its note ---
  const dynCount = await page.locator("svg .abcjs-dynamics").count();
  log(`  ${dynCount} dynamic markings rendered`);
  let dynClicked = "";
  if (dynCount > 0) {
    await page.locator("svg .abcjs-dynamics").first().scrollIntoViewIfNeeded().catch(() => {});
    await page.waitForTimeout(300);
    await page.locator("svg .abcjs-dynamics").first().click({ timeout: 5000 }).catch((e) => log("  dynamic click failed:", String(e).slice(0, 120)));
    await page.waitForTimeout(500);
    if (await box.isVisible().catch(() => false)) {
      dynClicked = (await box.textContent().catch(() => "")) || "";
    }
  }
  check("clicking a pp marking selects its note", dynClicked.length > 0 && /loudness (pppp|ppp|pp|p|mp|mf|f|ff|fff|ffff|sfz)/.test(dynClicked), dynClicked.slice(0, 160));
  await page.screenshot({ path: `${out}/02-dyn-marking-click.png` });
  await page.keyboard.press("Escape").catch(() => {});
  await page.waitForTimeout(400);

  // --- a kept mark can be removed with ×: the !fermata! notes ---
  const fermBefore = countOf(await abcOf(page), "!fermata!");
  check("fermata marks present to test removal", fermBefore === 4, `fermata=${fermBefore}`);
  const fermText = await clickAnnotated(page, "!fermata!");
  check("fermata note click opens the edit box", fermText.length > 0, fermText.slice(0, 160));
  if (fermText.length > 0) {
    const removeBtn = box.getByRole("button", { name: "Remove !fermata! from this note" });
    check("fermata chip with × is shown", await removeBtn.isVisible().catch(() => false));
    const noteBefore = await box.locator("input").inputValue();
    await removeBtn.click();
    await page.waitForTimeout(700);
    check("removing a mark: Confirm enabled", await confirmOf(page).isEnabled().catch(() => false));
    check("removing a mark: preview shown", await previewVisible(page));
    await confirmOf(page).click();
    await page.waitForTimeout(1200);
    abc = await abcOf(page);
    check("removing a mark: fermata count dropped by one", countOf(abc, "!fermata!") === fermBefore - 1, `fermata=${countOf(abc, "!fermata!")}`);
    check("removing a mark: the note itself is still there", abc.includes(noteBefore), noteBefore);
    await page.screenshot({ path: `${out}/03-fermata-removed.png` });
  }

  // --- Loudness "None" removes the dynamic ---
  const ppText2 = await clickAnnotated(page, "loudness pp", /voice 4/);
  check("None: pp note opens again", ppText2.length > 0);
  await dynSelectOf(page).selectOption("");
  await page.waitForTimeout(700);
  check("None: Confirm enabled", await confirmOf(page).isEnabled().catch(() => false));
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  abc = await abcOf(page);
  check("None: pp count dropped by one", countOf(abc, "!pp!") === 9, `pp=${countOf(abc, "!pp!")}`);
  check("None: the note A,,2 is still there without pp", abc.includes("A,,2"));
  // restore pp for a clean end state
  const bareText = await clickAnnotated(page, "A,,2", /voice 4/);
  check("None restore: bare note opens again", bareText.length > 0);
  await dynSelectOf(page).selectOption("pp");
  await page.waitForTimeout(500);
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  check("None restore: pp back to 10", countOf(await abcOf(page), "!pp!") === 10);
  await ctx.close();
}

// ---------------- iPhone-size 390x844, Berceuse ----------------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log("iphone PAGEERROR:", String(e).slice(0, 200)));
  await openBerceuse(page);
  const box = boxOf(page);
  const ppText = await clickAnnotated(page, "loudness pp", /voice 4/);
  check("iphone: pp note opens the edit box", ppText.length > 0, ppText.slice(0, 120));
  await dynSelectOf(page).selectOption("ff");
  await page.waitForTimeout(700);
  check("iphone: dropdown ff enables Confirm", await confirmOf(page).isEnabled().catch(() => false));
  check("iphone: dropdown ff previews", await previewVisible(page));
  await page.screenshot({ path: `${out}/04-iphone-dyn-ff.png` });
  await confirmOf(page).click();
  await page.waitForTimeout(1200);
  check("iphone: ABC reads !ff!A,,2", (await abcOf(page)).includes("!ff!A,,2"));
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
