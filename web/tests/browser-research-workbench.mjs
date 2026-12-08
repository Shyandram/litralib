import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createPaperlibServer } from "../src/server.mjs";
import { paperFingerprint } from "../src/pi-paper.mjs";

const { chromium } = await import(process.env.PLAYWRIGHT_MODULE || "playwright");
const dir = await fs.mkdtemp(path.join(os.tmpdir(), "research-workbench-browser-"));
const password = "research-browser-password";
const app = await createPaperlibServer({ dataDir: dir, pdfDir: path.join(dir, "pdfs"), password });
let browser;
try {
  const first = await app.store.create({ title: "Urban trees and local heat", authors: "Ada Ecologist", year: "2025", abstract: "Urban trees reduce local temperature in the studied city.", url: "https://example.org/trees", folders: ["Ecology"] });
  const second = await app.store.create({ title: "Drought and cooling outcomes", authors: "Lin Researcher", year: "2026", abstract: "Water availability changes the cooling outcome.", url: "https://example.org/drought", folders: ["Climate"] });
  for (const paper of [first, second]) app.paperAssistant.data.sessions[paper.id] = { pi: { summary: { tldr: "A source-grounded explanation.", method: [`Method evidence from ${paper.title}.`], results: ["Reported observations in the studied setting."], limitations: ["One location; transfer is uncertain."], fingerprint: paperFingerprint(paper), createdAt: "2026-10-18T00:00:00.000Z", source: { kind: "pdf" } }, chats: {} } };
  await app.paperAssistant.persist();
  await new Promise(resolve => app.server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH } : {}) });
  for (const width of [1440, 768, 390, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    try {
      const page = await context.newPage(), errors = [];let modelCalls=0;page.on("request",request=>{if(request.method()==="POST"&&/\/api\/(?:research\/answers|papers\/[^/]+\/pi)/.test(request.url()))modelCalls++;});
      page.on("pageerror", error => errors.push(error.message));
      await page.goto(origin + "/?signin=1"); await page.locator("#username").fill("admin"); await page.locator("#password").fill(password);
      await page.locator("#login-form button[type=submit]").click(); await page.locator("#app").waitFor({ state: "visible" });
      const open = async () => { if(width<760)await page.locator('#mobile-library-toggle').click();await page.locator('#paper-graph-button').click();await page.locator('.graph-options > summary').click();await page.getByRole('button',{name:'Advanced investigation tools',exact:true}).click();await page.locator('#research-question').waitFor(); };
      // Selecting papers is a Table-view action; cards are the default view.
      if(width===1440){await page.getByRole('button',{name:'Table',exact:true}).click();for(const paper of [first,second])await page.getByRole('checkbox',{name:`Select ${paper.title}`,exact:true}).check();}
      await open();
      await page.locator(".research-status").filter({ hasText: "Private investigation" }).waitFor();
      await page.locator("#research-question").fill(`When does vegetation reduce heat? ${width}`);
      page.once("dialog", dialog => dialog.dismiss());
      await page.getByRole("button", { name: "Close paper connections", exact: true }).click();
      assert.equal(await page.locator("#research-question").inputValue(), `When does vegetation reduce heat? ${width}`);
      await page.locator('.research-decomposition > summary').click();
      await page.getByRole("textbox", { name: "New subquestion", exact: true }).fill("Which assumptions limit transfer?");
      await page.getByRole("button", { name: "Add subquestion", exact: true }).click();
      await page.getByRole('button', { name: 'Choose papers myself', exact: true }).click();
      if (await page.locator(".research-paper-search").getAttribute("open") === null) await page.locator(".research-paper-search > summary").click();
      await page.locator(".research-candidate").filter({ hasText: first.title }).locator("input").check();
      await page.locator(`.research-paper[data-paper-id="${first.id}"]`).waitFor();
      await page.locator(".research-candidate").filter({ hasText: second.title }).locator("input").check();
      await page.locator(`.research-paper[data-paper-id="${second.id}"]`).waitFor();
      await page.getByRole("combobox", { name: "Evidence target question", exact: true }).selectOption({ label: "Which assumptions limit transfer?" });
      for (const paper of [first, second]) await page.locator(`.research-paper[data-paper-id="${paper.id}"]`).getByRole("button", { name: "Capture evidence", exact: true }).first().click();
      await page.getByRole("button", { name: /^Saved evidence/ }).click();
      assert.equal(await page.locator(".research-finding").count(), 2);
      await page.getByRole("combobox", { name: "Your assessment of this evidence" }).first().selectOption("supports");
      await page.getByRole("combobox", { name: "Your assessment of this evidence" }).nth(1).selectOption("challenges");
      await page.getByRole("textbox", { name: "Your interpretation of this excerpt" }).first().fill("Evidence supporting a conditional mechanism.");
      await page.locator('[data-review-filter="challenges"]').click();
      assert.equal(await page.locator('.research-finding:visible').count(),1);
      assert.match(await page.locator('.research-finding:visible').innerText(),/Drought/);
      await page.getByRole('combobox',{name:'Filter saved evidence',exact:true}).selectOption('all');
      assert.equal(await page.locator('.research-finding:visible').count(),2);
      await page.getByRole('button',{name:'Cite in my answer',exact:true}).first().click();
      assert.match(await page.locator('#research-answer').inputValue(),/\[evidence [a-f0-9-]+\]/);
      await page.locator('.research-answer-sources button').click();
      assert.equal(await page.locator('.research-finding:visible').count(),2);
      if(process.env.RESEARCH_SCREENSHOT_DIR){
        for(const theme of ['light','dark']){
          await page.evaluate(value=>document.documentElement.dataset.theme=value,theme);
          await page.locator('.research-review-host').scrollIntoViewIfNeeded();
          await page.screenshot({path:path.join(process.env.RESEARCH_SCREENSHOT_DIR,`evidence-review-${width}-${theme}.png`),animations:"disabled"});
        }
        await page.evaluate(()=>document.documentElement.dataset.theme='light');
      }
      await page.getByRole('button', { name: 'My answer', exact: true }).click();
      await page.locator("#research-answer").fill("The effect appears conditional on water availability; verify the original studies.");
      await page.locator("#research-next-steps").fill("Compare dry and well-watered sites in the same season.");
      await page.getByRole("button", { name: "Save investigation", exact: true }).click();
      await page.locator(".research-status").filter({ hasText: "Investigation saved privately" }).waitFor();
      await page.locator('.research-files > summary').click();
      const savedId = await page.getByRole("combobox", { name: "Open a saved investigation" }).inputValue(); assert.ok(savedId);
      await page.locator('.research-files > summary').click();
      await page.getByRole('button', { name: /^Saved evidence/ }).click();
      await page.getByRole("button", { name: "View question map", exact: true }).click();
      await page.locator('.research-visual-graph[data-graph-ready=true]').waitFor();
      await page.locator('.research-map-outline > summary').click();
      assert.equal(await page.getByRole("button", { name: /^Saved evidence/ }).getAttribute("aria-pressed"), "true");
      assert.equal(await page.getByRole("button", { name: "My answer", exact: true }).getAttribute("aria-pressed"), "false");
      assert.match(await page.locator(".research-question-map").innerText(), /Which assumptions limit transfer/);
      assert.match(await page.locator(".research-question-map").innerText(), /Supports \(your assessment\)/);
      assert.match(await page.locator(".research-question-map").innerText(), /Challenges \(your assessment\)/);
      assert.match(await page.locator(".research-question-map").innerText(), /Urban trees and local heat/);
      if (process.env.RESEARCH_SCREENSHOT_DIR) {
        await fs.mkdir(process.env.RESEARCH_SCREENSHOT_DIR, { recursive: true });
        console.log(JSON.stringify(await page.evaluate(() => ({ scrollY, headTop: document.querySelector('.graph-head').getBoundingClientRect().top, headBottom: document.querySelector('.graph-head').getBoundingClientRect().bottom, hostTop: document.querySelector('#graph-host').getBoundingClientRect().top, hostBottom: document.querySelector('#graph-host').getBoundingClientRect().bottom, canvasHeight: document.querySelector('.graph-canvas').clientHeight }))));
        await page.screenshot({ path: path.join(process.env.RESEARCH_SCREENSHOT_DIR, `question-map-${width}.png`) });
      }
      const checkLayout = async () => {
        const problems = await page.locator(".research-workbench").evaluate(root => {
          const bounds = root.getBoundingClientRect();
          const issues = [...root.querySelectorAll(".research-toolbar,.research-comparison,.research-finding,.research-question-map,.research-subquestion-controls")].filter(node => node.getClientRects().length).filter(node => { const r = node.getBoundingClientRect(); return r.left < bounds.left - 1 || r.right > bounds.right + 1 || node.scrollWidth > node.clientWidth + 1; }).map(node => node.className);
          const head = document.querySelector('.graph-head').getBoundingClientRect(), canvas = document.querySelector('.graph-canvas').getBoundingClientRect();
          if (head.top < 0 || head.bottom > innerHeight) issues.push('workbench header outside viewport');
          if (canvas.bottom > innerHeight + 1) issues.push('workbench canvas extends below viewport');
          return issues;
        }); assert.deepEqual(problems, [], `${width}px layout`);
      };
      await checkLayout();
      await page.locator('.research-files > summary').click();
      const downloadPromise = page.waitForEvent("download"); await page.getByRole("button", { name: "Export brief", exact: true }).click();
      const download = await downloadPromise, brief = await fs.readFile(await download.path(), "utf8");
      assert.match(brief, /secondary evidence/); assert.match(brief, /Evidence supporting a conditional mechanism/); assert.match(brief, /https:\/\/example.org\/trees/);
      await page.getByRole("button", { name: "Close paper connections", exact: true }).click();
      await open(); await page.locator(".research-status").filter({ hasText: "Private investigation" }).waitFor();
      await page.locator('.research-files > summary').click();
      await page.getByRole("combobox", { name: "Open a saved investigation" }).selectOption(savedId);
      await page.locator(".research-status").filter({ hasText: "Saved investigation opened" }).waitFor();
      assert.equal(await page.locator("#research-answer").inputValue(), "The effect appears conditional on water availability; verify the original studies.");
      await page.getByRole("button", { name: /^Saved evidence/ }).click();
      assert.equal(await page.locator(".research-finding").count(), 2); await checkLayout();
      await page.getByRole("button", { name: "Return to related papers", exact: true }).click();
      await page.getByRole("button", { name: "Advanced investigation tools", exact: true }).waitFor();
      await page.getByRole("button", { name: "Close paper connections", exact: true }).click();
      if (width < 760) await page.locator("#mobile-library-toggle").click();
      await page.locator("#logout-button").click(); await page.locator("#login-screen").waitFor({ state: "visible" });
      assert.equal(await page.locator(".research-workbench").count(), 0); assert.deepEqual(errors, []); assert.equal(modelCalls,0,"Evidence review and citations make no model calls");
      console.log(`Research workbench passed at ${width}px: question, comparison, evidence, map, persistence, export and logout.`);
    } finally { await context.close(); }
  }
} finally { await browser?.close(); await new Promise(resolve => app.server.close(resolve)); await fs.rm(dir, { recursive: true, force: true }); }
