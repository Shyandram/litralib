import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPaperlibServer } from "../src/server.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const dialogWidth = locator => locator.evaluate(async dialog => {
  await Promise.allSettled(dialog.getAnimations().map(animation => animation.finished));
  return dialog.getBoundingClientRect().width;
});
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "settings-layout-"));
const password = "settings-layout-password";
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, "pdfs"), password });
let browser;
try {
  for (const tag of ["SR", "Diffusion", "AIOIR", "SSL/VLM", "IQA", "AgentIR", "LLIE", "database", "GAN", "AutoReg", "video", "Cls", "segment", "detect", "mamba", "Gen", "AIOVR"]) await app.store.create({ title: `Research for ${tag}`, authors: "A Researcher", year: "2026", folders: [tag] });
  for (const role of ["user", "visitor"]) await app.settingsStore.createAccount({ username: role, role, password });
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const [role, width] of [["admin", 1680], ["admin", 1440], ["admin", 1024], ["admin", 768], ["admin", 390], ["admin", 320], ["user", 390], ["visitor", 390]]) {
    // Measured after the dialog settles: reduced motion skips its 140ms opening animation.
    const context = await browser.newContext({ viewport: { width, height: 900 }, reducedMotion: "reduce" });
    try {
      const page = await context.newPage(), errors = [];
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(origin + "/?signin=1");
      await page.locator("#username").fill(role); await page.locator("#password").fill(password);
      await page.locator("#login-form button[type=submit]").click();
      await page.locator("#app").waitFor({ state: "visible" });
      if (width < 760) await page.locator("#mobile-library-toggle").click();
      await page.locator("#settings-button").click();
      await page.locator("#settings-dialog[open]").waitFor();
      const settings = page.locator("#settings-dialog");
      const settingsWidth = settings.getByRole("combobox", { name: "Width", exact: true });
      const content = settings.locator(".settings-category-content");
      const categories = page.locator("#settings-dialog [data-settings-category]");
      assert.equal(await page.locator('#settings-dialog [aria-current="page"]').count(), 1);
      const checkLayout = async () => {
        const problems = await page.locator("#settings-dialog").evaluate(dialog => {
          const issues = [], bounds = dialog.getBoundingClientRect();
          for (const selector of [".modal-head", ".settings-category-nav", ".settings-category-content", ".settings-section:not([hidden])", ".settings-form"]) {
            for (const element of dialog.querySelectorAll(selector)) {
              if (!element.getClientRects().length) continue;
              const rect = element.getBoundingClientRect();
              if (rect.left < bounds.left - 1 || rect.right > bounds.right + 1) issues.push(`${selector} escapes dialog`);
              if (!element.matches(".settings-category-nav") && element.scrollWidth > element.clientWidth + 1) issues.push(`${selector} overflows horizontally`);
            }
          }
          for (const selector of ["#close-settings", "[data-dialog-width]"]) {
            const control = dialog.querySelector(selector).getBoundingClientRect();
            if (control.left < 0 || control.right > innerWidth || control.top < 0 || control.bottom > innerHeight) issues.push(`${selector} outside viewport`);
          }
          return issues;
        });
        assert.deepEqual(problems, [], `${role} at ${width}px`);
      };
      await checkLayout();
      const headerBefore = await page.locator("#settings-dialog .modal-head").boundingBox();
      await content.evaluate(element => { element.scrollTop = element.scrollHeight; });
      assert.deepEqual(await page.locator("#settings-dialog .modal-head").boundingBox(), headerBefore);
      assert.equal(await page.locator("#settings-dialog").evaluate(element => element.scrollTop), 0);
      if (role !== "visitor") {
        await categories.filter({ hasText: "Capture" }).click();
        await page.locator("#copy-safari-capture").waitFor({ state: "visible" });
        assert.equal(await content.evaluate(element => element.scrollTop), 0);
        await checkLayout();
      } else assert.equal(await page.locator('[data-settings-category="capture"]').isVisible(), false);
      if (role === "admin") {
        await page.locator('[data-settings-category="library"]').click();
        await page.locator(".tag-review-apply").waitFor();
        assert.equal(await page.locator(".settings-tag-manager").getAttribute("open"), null);
        const review = await page.getByRole("button", { name: "Review public tags", exact: true }).boundingBox();
        assert.equal(review.y >= 0 && review.y + review.height <= 900, true);
        await page.locator(".settings-tag-manager > summary").click();
        await page.locator("#folder-settings-list").waitFor({ state: "visible" });
        await checkLayout();
        await page.locator(".tag-dictionary > summary").click();
        assert.equal(await page.locator(".tag-dictionary-entry[open]").count(), 0);
        await page.locator(".tag-dictionary-entry > summary").first().click();
        await checkLayout();
        await categories.filter({ hasText: "Backup" }).click();
        const download = page.waitForEvent("download");
        await page.getByRole("link", { name: "Download backup with PDFs" }).click();
        const file = await download;
        await page.locator("#restore-backup-file").setInputFiles(await file.path());
        await page.locator("#restore-backup-summary").getByText(/0 PDF files/).waitFor();
        await page.locator("#backup-download-status").getByText(/fits the current restore limit/).waitFor();
        await checkLayout();
      } else assert.equal(await page.locator('[data-settings-category="library"]').isVisible(), false);
      await page.locator('[data-settings-category="appearance"]').click();
      if (width === 320) {
        await page.locator("#theme-select").selectOption("dark");
        await page.locator("#font-size-range").focus();
        await page.locator("#font-size-range").press("End");
        await checkLayout();
      }
      await checkLayout();
      const settingsWide = await dialogWidth(settings);
      assert.equal(await settingsWidth.inputValue(), "wide");
      await settingsWidth.selectOption("narrow");
      assert.equal(await settings.getAttribute("data-width"), "narrow");
      const settingsNarrow = await dialogWidth(settings);
      if (width >= 1024) assert.ok(settingsNarrow < settingsWide, `Settings should shrink from ${settingsWide}px at ${width}px`);
      assert.equal(await settings.locator('[data-settings-panel="appearance"]').isVisible(), true);
      await checkLayout();
      await page.locator("#close-settings").click();
      assert.equal(await settings.isVisible(), false);
      if (role === "admin" && (width === 1680 || width === 320)) {
        if (width < 760 && !(await page.locator("#users-button").isVisible())) await page.locator("#mobile-library-toggle").click();
        await page.locator("#users-button").click();
        const users = page.locator("#users-dialog");
        const usersWidth = users.getByRole("combobox", { name: "Width", exact: true });
        assert.equal(await usersWidth.inputValue(), "wide");
        const usersWide = await dialogWidth(users);
        await users.locator('[data-users-category="accounts"]').click();
        await users.locator(".account-settings-fields").first().waitFor();
        await usersWidth.selectOption("narrow");
        const usersNarrow = await dialogWidth(users);
        if (width === 1680) assert.ok(usersNarrow < usersWide);
        assert.equal(await users.locator('[data-users-panel="accounts"]').isVisible(), true);
        for (const category of ["accounts", "activity", "create", "pi", "requests"]) {
          await users.locator(`[data-users-category="${category}"]`).click();
          if (category === "pi") {
            const policy = users.getByRole("region", { name: "Allowance policy" });
            const mode = policy.getByRole("combobox", { name: "Accounting mode" });
            await mode.selectOption("tokens");
            const admin = policy.getByRole("group", { name: "Admin", exact: true });
            await admin.getByRole("spinbutton", { name: "Weekly regular units" }).fill("48000");
            await admin.getByRole("spinbutton", { name: "Weekly grace units" }).fill("12000");
            await mode.selectOption("requests");
            assert.equal(await admin.getByRole("spinbutton", { name: "Weekly requests" }).inputValue(), "50");
            await mode.selectOption("tokens");
            assert.equal(await admin.getByRole("spinbutton", { name: "Weekly grace units" }).inputValue(), "12000");
            const save = policy.getByRole("button", { name: "Save allowance policy" });
            await save.click();
            await policy.getByRole("status").filter({ hasText: "Saved." }).waitFor();
            await users.getByText(/Token cost units · .*48,000 regular left/).waitFor();
            await mode.selectOption("requests");
            await save.click();
            await policy.getByRole("status").filter({ hasText: "Saved." }).waitFor();
          }
          const issues = await users.evaluate(dialog => {
            const shell = dialog.querySelector(".users-shell");
            const header = dialog.querySelector(".modal-head");
            const issues = [shell, header].filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className);
            for (const control of header.querySelectorAll("button, select")) {
              const { left, right, top, bottom } = control.getBoundingClientRect();
              if (left < 0 || right > innerWidth || top < 0 || bottom > innerHeight) issues.push(control.id || "width control");
            }
            return issues;
          });
          assert.deepEqual(issues, [], `User management ${category} overflows at ${width}px`);
        }
        await usersWidth.selectOption("wide");
        assert.equal(await dialogWidth(users), usersWide);
        if (width === 1680) await usersWidth.selectOption("narrow");
        await page.locator("#close-users").click();
        if (width === 1680) {
          await page.reload();
          await page.locator("#settings-button").click();
          assert.equal(await settingsWidth.inputValue(), "narrow");
          assert.equal(await dialogWidth(settings), settingsNarrow);
          await page.locator("#close-settings").click();
          await page.locator("#users-button").click();
          assert.equal(await usersWidth.inputValue(), "narrow");
          assert.equal(await dialogWidth(users), usersNarrow);
        }
      }
      assert.deepEqual(errors, []);
      console.log(`Dialog layout passed: ${role}, ${width}px`);
    } finally { await context.close(); }
  }
} finally { await browser?.close(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
