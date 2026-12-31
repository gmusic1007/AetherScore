// Browser test for the note-selection prototype (branch note-selection-261230).
// Serves the built app via `vite preview` (started separately on :4173).
// Usage: node test-note-selection.mjs <baseUrl> <outDir>
import { chromium } from "playwright-core";
import { mkdirSync } from "node:fs";

const base = process.argv[2] || "http://127.0.0.1:4173/";
const out = process.argv[3] || "/tmp/nstest/shots";
mkdirSync(out, { recursive: true });

const log = (...a) => console.log("[test]", ...a);
const results = [];
const check = (name, ok, extra = "") => {
  results.push({ name, ok, extra });
  log(`${ok ? "PASS" : "FAIL"} — ${name}${extra ? " — " + extra : ""}`);
};

// All clickable note groups, with the centre of their inked notehead child
// (clicking the middle of a group's bounding box can miss the glyph).
async function noteTargets(page) {
  // The notation lives in a scrollable box and, on a phone, far down the page:
  // bring it into view first, or the coordinates land outside the viewport.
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

async function openCapsule(page) {
  await page.goto(base, { waitUntil: "networkidle" });
  await page.getByText("Zocharti Loch", { exact: false }).first().click();
  await page.waitForSelector("svg", { timeout: 15000 });
  await page.waitForTimeout(1200); // let the notation render
}

// Click note groups in order until the edit box shows a pitched note
// (snippet starting with A-G, not a rest). Returns the snippet or "".
async function clickPitchedNote(page) {
  const box = page.getByTestId("note-edit-box");
  const targets = await noteTargets(page);
  log(`found ${targets.length} note targets`);
  for (const t of targets) {
    await page.mouse.click(t.x, t.y);
    await page.waitForTimeout(350);
    if (await box.isVisible().catch(() => false)) {
      const text = (await box.textContent().catch(() => "")) || "";
      const m = text.match(/Note\s+(\S+)/);
      if (m && /^[A-G]/.test(m[1])) return m[1];
      if (m) log(`  clicked a rest (${m[1]}), trying next note`);
    }
  }
  return "";
}

async function clickAnyNote(page) {
  const targets = await noteTargets(page);
  if (!targets.length) return false;
  await page.mouse.click(targets[0].x, targets[0].y);
  await page.waitForTimeout(400);
  const visible = await page.getByTestId("note-edit-box").isVisible().catch(() => false);
  if (!visible) {
    const atPoint = await page.evaluate(
      ([x, y]) => {
        const el = document.elementFromPoint(x, y);
        return el ? `${el.tagName}.${(el.getAttribute("class") || "").split(" ").slice(0, 4).join(".")}` : "nothing";
      },
      [targets[0].x, targets[0].y],
    );
    log(`  third click missed: element at point is ${atPoint}`);
  }
  return visible;
}

const browser = await chromium.launch({
  executablePath: "/usr/bin/google-chrome",
  args: ["--no-sandbox"],
});

const ALT = { A: "B", B: "C", C: "D", D: "E", E: "F", F: "G", G: "A" };
const changeLetter = (s) => s.replace(/^[A-Ga-g]/, (m) => ALT[m.toUpperCase()] || "E");

// ---------------- desktop 1440x900 ----------------
{
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log("PAGEERROR:", String(e).slice(0, 200)));
  await openCapsule(page);

  const hasNoteClasses = await page.evaluate(() =>
    [...document.querySelectorAll("svg [class]")].some((e) => /\babcjs-n\d+\b/.test(e.getAttribute("class") || "")),
  );
  check("add_classes on rendered notes", hasNoteClasses);

  const snippet = await clickPitchedNote(page);
  check("note click opens edit box with a pitched note", snippet.length > 0, snippet);
  const box = page.getByTestId("note-edit-box");
  const boxText = (await box.textContent().catch(() => "")) || "";
  log("box text:", JSON.stringify(boxText.slice(0, 200)));
  await page.screenshot({ path: `${out}/01-desktop-selected.png` });

  // --- type a change ---
  const changed = changeLetter(snippet);
  log(`changing snippet ${snippet} -> ${changed}`);
  await box.locator("input").fill(changed);
  await page.waitForTimeout(700);
  const previewShown = await page.getByText("Previewing in the score above").isVisible().catch(() => false);
  check("valid change live-previews", previewShown);
  await page.screenshot({ path: `${out}/02-desktop-preview.png` });

  // --- invalid input is rejected ---
  await box.locator("input").fill("QQQ");
  await page.waitForTimeout(500);
  const errShown = await page.getByText("Not a valid ABC note").isVisible().catch(() => false);
  const previewGone = !(await page.getByText("Previewing in the score above").isVisible().catch(() => false));
  check("invalid snippet rejected with error, no preview", errShown && previewGone);
  await page.screenshot({ path: `${out}/03-desktop-invalid.png` });

  // --- Esc reverts and deselects ---
  await page.keyboard.press("Escape");
  await page.waitForTimeout(400);
  check("Esc closes the edit box", !(await box.isVisible().catch(() => false)));

  // --- confirm path on a fresh selection ---
  const snippet2 = await clickPitchedNote(page);
  check("second note click selects a pitched note", snippet2.length > 0, snippet2);
  const changed2 = changeLetter(snippet2);
  log(`confirming change ${snippet2} -> ${changed2}`);
  await box.locator("input").fill(changed2);
  await page.waitForTimeout(700);
  await box.getByRole("button", { name: "Confirm" }).click();
  await page.waitForTimeout(1200);
  check("Confirm closes the edit box", !(await box.isVisible().catch(() => false)));
  const abc = await page.locator("textarea").inputValue();
  check("ABC source contains the confirmed change", abc.includes(changed2), `changed=${changed2}`);
  const stored = await page.evaluate(() => localStorage.getItem("score-portal-storage") || "");
  check("change persisted to localStorage", stored.includes(changed2));
  await page.screenshot({ path: `${out}/04-desktop-applied.png` });

  // --- regression: a note clicked after Confirm reads the NEW source ---
  // (A stale click-listener closure used to slice the snippet from the
  // pre-confirm ABC, so the next click selected nothing.)
  const snippet3 = await clickPitchedNote(page);
  check("note click after Confirm selects from the new source", snippet3 === changed2, snippet3);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(300);

  // --- empty-space click deselects ---
  const anySelected = await clickAnyNote(page);
  check("third note click selects", anySelected);
  const holder = await page.evaluate(() => {
    const divs = [...document.querySelectorAll("div")];
    const d = divs.find((x) => x.querySelector(":scope > svg"));
    if (!d) return null;
    const r = d.getBoundingClientRect();
    return { x: r.x + r.width - 5, y: r.y + r.height - 5 };
  });
  if (holder) await page.mouse.click(holder.x, holder.y);
  await page.waitForTimeout(400);
  check("clicking empty space deselects", !(await box.isVisible().catch(() => false)));
  await ctx.close();
}

// ---------------- iPhone-size 390x844 ----------------
{
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => log("iphone PAGEERROR:", String(e).slice(0, 200)));
  await openCapsule(page);
  const snippet = await clickPitchedNote(page);
  const box = page.getByTestId("note-edit-box");
  check("iphone: note click opens edit box with a pitched note", snippet.length > 0, snippet);
  await page.screenshot({ path: `${out}/05-iphone-selected.png` });
  const changed = changeLetter(snippet);
  await box.locator("input").fill(changed);
  await page.waitForTimeout(700);
  const previewShown = await page.getByText("Previewing in the score above").isVisible().catch(() => false);
  check("iphone: valid change previews", previewShown);
  await page.screenshot({ path: `${out}/06-iphone-preview.png` });
  await ctx.close();
}

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) {
  console.log("FAILED:", failed.map((f) => f.name).join("; "));
  process.exit(1);
}
