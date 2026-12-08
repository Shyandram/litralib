import { normalizeResearchCanvas } from '../src/research-workspaces.mjs';
import { investigationMarkdown } from '../public/research-model.js';
import { createSystemBackup } from '../src/system-backup.mjs';
import { reviewFixture, designFixture } from './fixtures/research-analysis.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  parseResearchAnalysis,
  researchAnalysisSnapshot,
} from '../src/research-analysis.mjs';
import {
  applyAnalysisRecommendation,
  analysisFingerprint,
  analysisPrerequisites,
} from '../public/research-analysis-model.js';
import { createPaperlibServer } from '../src/server.mjs';
const ids = Array.from({ length: 8 }, () => crypto.randomUUID());
const fixture = () => ({
  id: ids[7],
  question: 'Cooling pilot',
  subquestions: [],
  paperIds: [],
  findings: [],
  answer: '',
  nextSteps: '',
  revision: 1,
  canvas: {
    version: 1,
    includeLegacy: false,
    nodes: [
      {
        id: ids[0],
        type: 'claim',
        label: 'Cooling depends on water',
        details: 'Original condition and uncertainty.',
        interpretation: '',
        origin: 'user',
      },
      {
        id: ids[1],
        type: 'claim',
        label: 'Water limits cooling',
        details: 'Second original rationale.',
        interpretation: '',
        origin: 'user',
      },
      {
        id: ids[2],
        type: 'note',
        label: 'Unused planning note',
        details: 'Keep only if relevant.',
        interpretation: '',
        origin: 'user',
      },
      {
        id: ids[3],
        type: 'experiment',
        label: 'Pilot measurement',
        details: 'Observed a lower effect at one dry site.',
        interpretation: 'Not yet replicated.',
        origin: 'user',
      },
    ],
    edges: [
      { id: ids[4], source: ids[0], target: ids[1], relation: 'related' },
    ],
    layout: { [ids[1]]: { x: 10, y: 20 } },
  },
});
test('Pi review validates references and protects observations, provenance and source nodes', () => {
  const draft = fixture(),
    { snapshot } = researchAnalysisSnapshot(draft, { context: () => null }, {});
  const result = parseResearchAnalysis(
    JSON.stringify(reviewFixture(snapshot)),
    snapshot,
  );
  assert.equal(result.recommendations.length, 2);
  for (const rec of [
    { type: 'remove_node', proposal: { nodeId: 'paper:missing' } },
    {
      type: 'revise_node',
      proposal: { nodeId: ids[3], details: 'Invented measurements' },
    },
    {
      type: 'merge_nodes',
      proposal: { nodeIds: [ids[0], ids[3]], label: 'Merged', details: '' },
    },
    { type: 'remove_edge', proposal: { edgeId: 'citation:source' } },
    {
      type: 'add_edge',
      proposal: { source: ids[0], target: ids[0], relation: 'proves' },
    },
  ]) {
    const invalid = reviewFixture(snapshot);
    invalid.recommendations = [{ ...invalid.recommendations[0], ...rec }];
    assert.throws(() =>
      parseResearchAnalysis(JSON.stringify(invalid), snapshot),
    );
  }
  const inventedToken = reviewFixture(snapshot);
  inventedToken.recommendations[0].proposal.details =
    '[evidence ' + crypto.randomUUID() + ']';
  assert.throws(
    () => parseResearchAnalysis(JSON.stringify(inventedToken), snapshot),
    /unsupported citation in proposed text/,
  );
  const invented = reviewFixture(snapshot);
  invented.concerns[0].evidenceIds = ['E999'];
  assert.throws(
    () => parseResearchAnalysis(JSON.stringify(invented), snapshot),
    /outside this map/,
  );
});
test('Accepted edits preserve sources, merge originals, clean connections and keep layout-only changes valid', () => {
  const draft = fixture(),
    before = JSON.stringify(draft);
  const added = applyAnalysisRecommendation(draft, {
    type: 'add_node',
    proposal: {
      type: 'question',
      label: 'What would falsify this?',
      details: 'A proposed check',
      connectTo: ids[0],
      direction: 'from',
      relation: 'tested by',
    },
  });
  assert.equal(added.draft.canvas.nodes.at(-1).origin, 'pi');
  assert.equal(JSON.stringify(draft), before);
  const planned = applyAnalysisRecommendation(draft, {
    type: 'add_node',
    proposal: {
      type: 'experiment',
      label: 'A replication plan',
      details: 'Collect new observations.',
    },
  });
  assert.equal(planned.draft.canvas.nodes.at(-1).experimentStatus, 'planned');
  assert.equal(
    normalizeResearchCanvas(planned.draft.canvas, planned.draft, true).nodes.at(
      -1,
    ).experimentStatus,
    'planned',
  );
  assert.match(
    investigationMarkdown(planned.draft),
    /proposed experiment plan; no observations recorded/,
  );
  const merged = applyAnalysisRecommendation(draft, {
    type: 'merge_nodes',
    proposal: {
      nodeIds: [ids[0], ids[1]],
      label: 'Conditional water effect',
      details: 'Review both rationales.',
    },
  });
  assert.match(merged.draft.canvas.nodes[0].details, /Original condition/);
  assert.match(merged.draft.canvas.nodes[0].details, /Second original/);
  assert.equal(merged.draft.canvas.edges.length, 0);
  assert.equal(merged.draft.canvas.layout[ids[1]], undefined);
  assert.deepEqual(
    merged.draft.canvas.nodes.find((n) => n.type === 'experiment'),
    draft.canvas.nodes[3],
  );
  const removed = applyAnalysisRecommendation(draft, {
    type: 'remove_node',
    proposal: { nodeId: ids[1] },
  });
  assert.equal(removed.draft.canvas.edges.length, 0);
  const moved = structuredClone(draft);
  moved.canvas.layout[ids[1]].x = 600;
  moved.revision++;
  assert.equal(analysisFingerprint(moved), analysisFingerprint(draft));
  moved.canvas.nodes[0].details = 'Changed premise';
  assert.notEqual(analysisFingerprint(moved), analysisFingerprint(draft));
  const large = fixture();
  large.canvas.nodes[0].details = 'a'.repeat(8000);
  assert.throws(
    () =>
      applyAnalysisRecommendation(large, {
        type: 'merge_nodes',
        proposal: { nodeIds: [ids[0], ids[1]], label: 'Merged', details: '' },
      }),
    /too long/,
  );
});
test('Pi analysis API accounts for usage, rejects stale/foreign workspaces, cancels and rechecks source versions', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-analysis-'));
  let calls = 0,
    lastPrompt = '',
    malformed = false;
  const app = await createPaperlibServer({
    dataDir: dir,
    pdfDir: dir + '/pdfs',
    password: 'analysis-admin-password',
    piOptions: {
      runner: async ({ prompt }) => {
        calls++;
        lastPrompt = prompt;
        const snapshot = JSON.parse(prompt.split('MAP JSON:\n')[1]);
        const result = reviewFixture(snapshot);
        if (malformed) result.recommendations[0].nodeIds = ['FOREIGN_NODE'];
        return { answer: JSON.stringify(result) };
      },
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie = '', method = 'GET', body) =>
    fetch(origin + url, {
      method,
      headers: {
        Cookie: cookie,
        Origin: origin,
        'Content-Type': 'application/json',
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  const login = async (username, password) => {
    const r = await request('/api/session', '', 'POST', { username, password });
    assert.equal(r.status, 200);
    return r.headers.get('set-cookie').split(';')[0];
  };
  try {
    const user = await app.settingsStore.createAccount({
      username: 'analysis-user',
      role: 'user-pro',
      password: 'analysis-user-password',
    });
    await app.settingsStore.createAccount({
      username: 'analysis-editor',
      role: 'editor',
      password: 'analysis-editor-password',
    });
    const cookie = await login('analysis-user', 'analysis-user-password'),
      admin = await login('admin', 'analysis-admin-password'),
      editor = await login('analysis-editor', 'analysis-editor-password');
    assert.equal((await request('/api/research/analyses')).status, 401);
    assert.equal(
      (await request('/api/research/analyses', editor, 'POST', {})).status,
      403,
    );
    assert.equal(
      (await (await request('/api/research/analyses', cookie)).json()).data
        .canAnalyze,
      false,
    );
    app.settingsStore.data.piInsightsShared = true;
    const paper = await app.store.create({
      title: 'Cooling field study',
      abstract: 'Cooling was lower at one dry site.',
      note: 'PRIVATE_NOTE_NOT_IN_ANALYSIS',
    });
    const context = (
      await (
        await request('/api/research/evidence?ids=' + paper.id, cookie)
      ).json()
    ).data.papers[0];
    const input = fixture();
    input.paperIds = [paper.id];
    input.findings = [
      {
        id: ids[5],
        subquestionId: '',
        position: 'unresolved',
        note: 'Check the original.',
        evidence: {
          paperId: paper.id,
          field: 'abstract',
          index: 0,
          version: context.versions.abstract,
          quote: 'FORGED_QUOTE',
        },
      },
    ];
    let workspace = (
      await (
        await request('/api/research/workspaces', cookie, 'POST', input)
      ).json()
    ).data;
    const start = () =>
      request('/api/research/analyses', cookie, 'POST', {
        workspaceId: workspace.id,
        revision: workspace.revision,
        focus: 'Inspect circular assumptions.',
        snapshot: { quote: 'FORGED_MAP' },
      });
    assert.equal(
      (
        await request('/api/research/analyses', admin, 'POST', {
          workspaceId: workspace.id,
          revision: workspace.revision,
        })
      ).status,
      404,
    );
    assert.equal(
      (
        await request('/api/research/analyses', cookie, 'POST', {
          workspaceId: workspace.id,
          revision: workspace.revision - 1,
        })
      ).status,
      409,
    );
    const first = await start();
    assert.equal(first.status, 202);
    const job = (await first.json()).data;
    await app.researchAnalysis.queue;
    const completed = (
      await (await request('/api/research/analyses/' + job.id, cookie)).json()
    ).data;
    assert.equal(completed.status, 'completed');
    assert.equal(calls, 1);
    assert.equal(app.piService.usage.overview(user.id).used, 1);
    assert.equal(
      (await request('/api/research/analyses/' + job.id, admin)).status,
      404,
    );
    assert.doesNotMatch(lastPrompt, /FORGED_QUOTE|FORGED_MAP|PRIVATE_NOTE/);
    assert.match(lastPrompt, /Cooling was lower/);
    assert.doesNotMatch(
      JSON.stringify(app.paperAssistant.data.piUsage),
      /Cooling pilot|circular assumptions|Original condition/,
    );
    const unchanged = (
      await (
        await request('/api/research/workspaces/' + workspace.id, cookie)
      ).json()
    ).data;
    assert.deepEqual(
      unchanged.canvas,
      workspace.canvas,
      'Analysis alone never mutates the map',
    );
    workspace.canvas.layout[ids[0]] = { x: 600, y: 200 };
    workspace = (
      await (
        await request(
          '/api/research/workspaces/' + workspace.id,
          cookie,
          'PATCH',
          workspace,
        )
      ).json()
    ).data;
    assert.equal(
      (await (await request('/api/research/analyses/' + job.id, cookie)).json())
        .data.status,
      'completed',
      'Layout changes retain a semantic analysis',
    );
    workspace.canvas.nodes[0].details = 'A changed premise';
    workspace = (
      await (
        await request(
          '/api/research/workspaces/' + workspace.id,
          cookie,
          'PATCH',
          workspace,
        )
      ).json()
    ).data;
    const invalid = (
      await (await request('/api/research/analyses/' + job.id, cookie)).json()
    ).data;
    assert.equal(invalid.status, 'invalidated');
    assert.equal(invalid.analysis, undefined);
    malformed = true;
    const invalidJob = (await (await start()).json()).data;
    await app.researchAnalysis.queue;
    assert.equal(
      (
        await (
          await request('/api/research/analyses/' + invalidJob.id, cookie)
        ).json()
      ).data.status,
      'failed',
    );
    malformed = false;
    const sourceJob = (await (await start()).json()).data;
    await app.researchAnalysis.queue;
    await app.store.update(paper.id, { abstract: 'Source content changed.' });
    assert.equal(
      (
        await (
          await request('/api/research/analyses/' + sourceJob.id, cookie)
        ).json()
      ).data.status,
      'invalidated',
    );
    let began;
    const running = new Promise((r) => (began = r));
    app.piService.runner = async ({ signal }) => {
      began();
      return new Promise((resolve, reject) =>
        signal.addEventListener('abort', () => reject(new Error('cancelled')), {
          once: true,
        }),
      );
    };
    const cancelJob = (await (await start()).json()).data;
    await running;
    assert.equal((await start()).status, 409);
    assert.equal(
      (
        await (
          await request(
            '/api/research/analyses/' + cancelJob.id,
            cookie,
            'DELETE',
          )
        ).json()
      ).data.status,
      'cancelled',
    );
    await app.researchAnalysis.queue;
    assert.equal(app.piService.usage.overview(user.id).used, 4);
    app.piService.preflight = async () => {
      throw Object.assign(new Error('Sandbox unavailable'), { status: 503 });
    };
    const unavailable = (
      await (await request('/api/research/analyses', cookie)).json()
    ).data;
    assert.equal(unavailable.runtimeAvailable, false);
    assert.match(
      unavailable.runtimeMessage,
      /This availability check uses no Pi quota/,
    );
    assert.equal((await start()).status, 503);
    assert.equal(app.piService.usage.overview(user.id).used, 4);
    app.piService.preflight = async () => {};
    app.researchAnalysis.paused = true;
    assert.equal((await start()).status, 503);
    app.researchAnalysis.paused = false;
    const receipts = app.paperAssistant.data.piUsage.records;
    for (let i = 0; i < 6; i++)
      receipts.push({ ...receipts[0], id: 'quota-analysis-' + i });
    assert.equal((await start()).status, 429);
    app.settingsStore.data.piInsightsShared = false;
    assert.equal(
      (await request('/api/research/analyses/' + job.id, cookie)).status,
      403,
    );
  } finally {
    app.researchAnalysis.invalidate();
    await app.researchAnalysis.queue;
    app.server.closeAllConnections();
    await new Promise((r) => app.server.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Analysis input bounds large maps and omits changed evidence instead of presenting stale quotes', () => {
  const draft = fixture();
  draft.canvas.nodes = Array.from({ length: 60 }, () => ({
    id: crypto.randomUUID(),
    type: 'claim',
    label: 'Long premise '.repeat(60),
    details: 'Untrusted detail '.repeat(500),
    interpretation: 'A provisional interpretation '.repeat(70),
    origin: 'user',
  }));
  draft.paperIds = [ids[6]];
  draft.findings = Array.from({ length: 80 }, (_, i) => ({
    id: crypto.randomUUID(),
    subquestionId: '',
    position: 'unresolved',
    note: 'A long user assessment '.repeat(70),
    evidence: {
      paperId: ids[6],
      kind: 'abstract',
      field: 'abstract',
      index: 0,
      quote: i ? '\u0000'.repeat(3000) : 'STALE_EXCERPT_NOT_SENT',
      version: 'a'.repeat(64),
      state: i ? 'current' : 'outdated',
      source: { title: 'Long source title '.repeat(100) },
    },
  }));
  const { snapshot } = researchAnalysisSnapshot(
    draft,
    { context: () => ({ title: 'Study', year: 2025, doi: '' }) },
    {},
  );
  assert.equal(snapshot.evidence.length, 79);
  assert.equal(snapshot.omittedEvidence, 1);
  assert.equal(snapshot.truncated, true);
  assert.ok(JSON.stringify(snapshot).length <= 220000);
  assert.doesNotMatch(JSON.stringify(snapshot), /STALE_EXCERPT_NOT_SENT/);
});

test('Revision and relationship suggestions apply locally while preserving captured evidence', () => {
  const draft = fixture();
  draft.findings = [
    { id: ids[5], evidence: { quote: 'An exact captured source passage.' } },
  ];
  const revised = applyAnalysisRecommendation(draft, {
    type: 'revise_node',
    proposal: {
      nodeId: ids[0],
      label: 'A conditional claim',
      details: 'A narrower interpretation.',
    },
  }).draft;
  assert.equal(revised.canvas.nodes[0].origin, 'pi');
  assert.deepEqual(revised.findings, draft.findings);
  const connected = applyAnalysisRecommendation(draft, {
    type: 'add_edge',
    proposal: { source: ids[0], target: ids[5], relation: 'informed by' },
  }).draft;
  assert.equal(connected.canvas.edges.length, 2);
  assert.deepEqual(connected.findings, draft.findings);
  const disconnected = applyAnalysisRecommendation(draft, {
    type: 'remove_edge',
    proposal: { edgeId: ids[4] },
  }).draft;
  assert.equal(disconnected.canvas.edges.length, 0);
  assert.deepEqual(disconnected.findings, draft.findings);
  assert.throws(
    () =>
      applyAnalysisRecommendation(draft, {
        type: 'remove_node',
        proposal: { nodeId: ids[5] },
      }),
    /node that changed/,
  );
});

test('Backup restore cancels running Pi map analysis and preserves its usage receipt', async () => {
  const dir = await fs.mkdtemp(
    path.join(os.tmpdir(), 'research-analysis-restore-'),
  );
  let began;
  const running = new Promise((resolve) => (began = resolve));
  const app = await createPaperlibServer({
    dataDir: dir,
    pdfDir: dir + '/pdfs',
    password: 'analysis-restore-password',
    piOptions: {
      runner: async ({ signal }) => {
        began();
        return new Promise((resolve, reject) =>
          signal.addEventListener(
            'abort',
            () => reject(new Error('cancelled')),
            { once: true },
          ),
        );
      },
    },
  });
  await new Promise((resolve) => app.server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const login = await fetch(origin + '/api/session', {
      method: 'POST',
      headers: { Origin: origin, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'admin',
        password: 'analysis-restore-password',
      }),
    });
    const headers = {
      Origin: origin,
      'Content-Type': 'application/json',
      Cookie: login.headers.get('set-cookie').split(';')[0],
    };
    const workspace = await app.researchAnalysis.research.save(
      null,
      fixture(),
      { accountId: 'admin', role: 'admin' },
    );
    const backup = await createSystemBackup(app);
    const job = await app.researchAnalysis.start(
      { workspaceId: workspace.id, revision: workspace.revision },
      { accountId: 'admin', role: 'admin' },
    );
    await running;
    const response = await fetch(origin + '/api/admin/restore', {
      method: 'POST',
      headers,
      body: JSON.stringify({ confirm: 'RESTORE ALL DATA', backup }),
    });
    assert.equal(response.status, 200);
    await app.researchAnalysis.queue;
    assert.equal(app.researchAnalysis.jobs.get(job.id).status, 'cancelled');
    assert.equal(app.researchAnalysis.jobs.get(job.id).analysis, undefined);
    assert.equal(app.piService.usage.overview('admin', 'admin').used, 1);
    assert.equal(app.researchAnalysis.paused, false);
    assert.equal(
      app.researchAnalysis.research.get(workspace.id, {
        accountId: 'admin',
        role: 'admin',
      }).canvas.nodes[0].details,
      fixture().canvas.nodes[0].details,
    );
  } finally {
    app.researchAnalysis.invalidate();
    await app.researchAnalysis.queue;
    app.server.closeAllConnections();
    await new Promise((resolve) => app.server.close(resolve));
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test('Design guidance links new steps by key, gates dependents and allows only additive edits', () => {
  const draft = fixture();
  const { snapshot } = researchAnalysisSnapshot(draft, { context: () => null }, { accountId: 'a' });
  const raw = designFixture(snapshot, ids[0]);
  const report = parseResearchAnalysis(JSON.stringify(raw), snapshot, { mode: 'design' });
  assert.deepEqual(report.recommendations.map((r) => r.proposal.key || ''), ['water-claim', 'site-comparison', '']);
  // Review mode never accepts references to proposed nodes.
  assert.throws(() => parseResearchAnalysis(JSON.stringify(raw), snapshot), /invalid proposed link/);
  const forward = structuredClone(raw);
  forward.recommendations[1].proposal.connectTo = 'new:later-step';
  assert.throws(() => parseResearchAnalysis(JSON.stringify(forward), snapshot, { mode: 'design' }), /invalid proposed link/);
  const duplicate = structuredClone(raw);
  duplicate.recommendations[1].proposal.key = 'water-claim';
  assert.throws(() => parseResearchAnalysis(JSON.stringify(duplicate), snapshot, { mode: 'design' }), /design step key/);
  const removal = structuredClone(raw);
  removal.recommendations.push({ type: 'remove_node', reason: 'x', nodeIds: [], evidenceIds: [], proposal: { nodeId: ids[2] } });
  assert.throws(() => parseResearchAnalysis(JSON.stringify(removal), snapshot, { mode: 'design' }), /design guidance cannot make/);

  const [claim, experiment, question] = report.recommendations;
  assert.deepEqual(analysisPrerequisites(experiment), ['water-claim']);
  assert.throws(() => applyAnalysisRecommendation(draft, experiment), /builds on first/);
  const created = new Map();
  let id = 0;
  const makeId = () => `00000000-0000-4000-8000-00000000000${++id}`;
  const first = applyAnalysisRecommendation(draft, claim, makeId, created);
  assert.equal(first.createdKey, 'water-claim');
  created.set(first.createdKey, first.selected);
  const second = applyAnalysisRecommendation(first.draft, experiment, makeId, created);
  const plan = second.draft.canvas.nodes.find((n) => n.id === second.selected);
  assert.equal(plan.experimentStatus, 'planned');
  assert.equal(plan.origin, 'pi');
  assert.ok(second.draft.canvas.edges.some((e) => e.source === first.selected && e.target === plan.id && e.relation === 'tested by'));
  const third = applyAnalysisRecommendation(second.draft, question, makeId, created);
  assert.ok(third.draft.canvas.edges.some((e) => e.source === third.selected && e.target === first.selected && e.relation === 'challenges'));
});

test('Design guidance API validates mode and anchor and sends the design brief', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-design-'));
  let lastPrompt = '';
  const app = await createPaperlibServer({
    dataDir: dir,
    pdfDir: dir + '/pdfs',
    password: 'design-admin-password',
    piOptions: {
      runner: async ({ prompt }) => {
        lastPrompt = prompt;
        const snapshot = JSON.parse(prompt.split('MAP JSON:\n')[1]);
        const anchor = JSON.parse(prompt.split('ANCHOR NODE ID JSON:\n')[1].split('\n')[0]);
        return { answer: JSON.stringify(designFixture(snapshot, anchor)) };
      },
    },
  });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie = '', method = 'GET', body) =>
    fetch(origin + url, { method, headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const login = await request('/api/session', '', 'POST', { username: 'admin', password: 'design-admin-password' });
    const cookie = login.headers.get('set-cookie').split(';')[0];
    const workspace = (await (await request('/api/research/workspaces', cookie, 'POST', fixture())).json()).data;
    const post = (body) => request('/api/research/analyses', cookie, 'POST', { workspaceId: workspace.id, revision: workspace.revision, ...body });
    assert.equal((await post({ mode: 'plan' })).status, 400);
    assert.equal((await post({ anchorId: ids[0] })).status, 400, 'an anchor needs design mode');
    assert.equal((await post({ mode: 'design', anchorId: ids[2] })).status, 400, 'notes are not design anchors');
    assert.equal((await post({ mode: 'design', focus: 'x'.repeat(1001) })).status, 400);
    const started = await post({ mode: 'design', anchorId: ids[0], focus: 'Two field seasons, thermal camera available.' });
    assert.equal(started.status, 202);
    const job = (await started.json()).data;
    assert.equal(job.mode, 'design');
    await app.researchAnalysis.queue;
    const done = (await (await request('/api/research/analyses/' + job.id, cookie)).json()).data;
    assert.equal(done.status, 'completed');
    assert.equal(done.anchorId, ids[0]);
    assert.equal(done.analysis.recommendations.length, 3);
    assert.match(lastPrompt, /RESEARCH DESIGN GUIDE/);
    assert.match(lastPrompt, /thermal camera available/);
    assert.match(JSON.stringify(app.paperAssistant.data.piUsage), /Research design guidance/);
    assert.doesNotMatch(JSON.stringify(app.paperAssistant.data.piUsage), /thermal camera/);
  } finally {
    await new Promise((r) => app.server.close(r));
  }
});

test('Agent proposals may add evidence whose quote always comes from the current source', () => {
  const draft = fixture();
  const { snapshot } = researchAnalysisSnapshot(draft, { context: () => null }, { accountId: 'a' });
  const paperId = crypto.randomUUID();
  const context = { fields: { abstract: ['Cooling was lower at one dry site.'] }, versions: { abstract: 'v1' }, source: { title: 'Cooling field study' }, fieldSources: {} };
  const evidenceSource = (id) => (id === paperId ? context : null);
  const report = (recommendations) => ({ summary: 'Agent suggestions', strengths: [], concerns: [], limitations: [], recommendations });
  const claim = { type: 'add_node', reason: 'State the claim.', nodeIds: [], evidenceIds: [], proposal: { type: 'claim', key: 'c', label: 'Water limits cooling', details: '' } };
  const passage = (proposal) => ({ type: 'add_evidence', reason: 'Direct support.', caveat: '', nodeIds: [], evidenceIds: [], proposal: { paperId, field: 'abstract', index: 0, version: 'v1', position: 'supports', note: 'One site only.', ...proposal } });
  const parsed = parseResearchAnalysis(report([claim, passage({ quote: 'FORGED', connectTo: 'new:c', relation: 'supports' })]), snapshot, { mode: 'agent', evidenceSource });
  const evidence = parsed.recommendations[1].proposal;
  assert.equal(evidence.quote, 'Cooling was lower at one dry site.', 'the quote is taken from the source, never from the agent');
  assert.equal(evidence.kind, 'abstract');
  assert.throws(() => parseResearchAnalysis(report([passage({ version: 'v0' })]), snapshot, { mode: 'agent', evidenceSource }), (e) => e.status === 409 && /changed or is unavailable/.test(e.message));
  assert.throws(() => parseResearchAnalysis(report([passage({ paperId: crypto.randomUUID() })]), snapshot, { mode: 'agent', evidenceSource }), (e) => e.status === 409);
  assert.throws(() => parseResearchAnalysis(report([passage({ index: 3 })]), snapshot, { mode: 'agent', evidenceSource }), (e) => e.status === 409);
  assert.throws(() => parseResearchAnalysis(report([passage({ position: 'proves' })]), snapshot, { mode: 'agent', evidenceSource }), /evidence assessment/);
  assert.throws(() => parseResearchAnalysis(report([passage({ key: 'e', connectTo: 'new:e' })]), snapshot, { mode: 'agent', evidenceSource }), /invalid proposed link/, 'a step cannot build on itself');
  assert.throws(() => parseResearchAnalysis(report([{ type: 'remove_node', reason: 'x', nodeIds: [], evidenceIds: [], proposal: { nodeId: ids[2] } }]), snapshot, { mode: 'agent', evidenceSource }), /cannot make/);
  assert.throws(() => parseResearchAnalysis(report([passage({})]), snapshot, { mode: 'design', evidenceSource }), /cannot make/);
  assert.throws(() => parseResearchAnalysis(JSON.stringify(report([passage({})])), snapshot), /unsupported recommendation/);

  const created = new Map();
  let n = 0;
  const makeId = () => `00000000-0000-4000-8000-0000000000${String(++n).padStart(2, '0')}`;
  const [claimItem, evidenceItem] = parsed.recommendations.map((item) => ({ ...item, agentName: 'Claude Code' }));
  assert.throws(() => applyAnalysisRecommendation(draft, evidenceItem, makeId, created), /builds on first/);
  const first = applyAnalysisRecommendation(draft, claimItem, makeId, created);
  created.set(first.createdKey, first.selected);
  const node = first.draft.canvas.nodes.find((x) => x.id === first.selected);
  assert.equal(node.origin, 'agent');
  assert.equal(node.agentName, 'Claude Code');
  const second = applyAnalysisRecommendation(first.draft, evidenceItem, makeId, created);
  const finding = second.draft.findings.find((f) => f.id === second.selected);
  assert.equal(finding.position, 'supports');
  assert.equal(finding.proposedBy, 'Claude Code');
  assert.deepEqual(finding.evidence, { paperId, field: 'abstract', index: 0, version: 'v1', kind: 'abstract', quote: 'Cooling was lower at one dry site.', state: 'current' });
  assert.ok(second.draft.paperIds.includes(paperId));
  assert.ok(second.draft.canvas.edges.some((e) => e.source === first.selected && e.target === finding.id && e.relation === 'supports'));
  assert.throws(() => applyAnalysisRecommendation(second.draft, { ...evidenceItem, proposal: { ...evidenceItem.proposal, connectTo: undefined } }, makeId, created), /already saved on this map/);

  const canvas = normalizeResearchCanvas(structuredClone(second.draft.canvas), second.draft, true);
  const kept = canvas.nodes.find((x) => x.id === first.selected);
  assert.equal(kept.origin, 'agent', 'saving keeps agent authorship');
  assert.equal(kept.agentName, 'Claude Code');
});

test('Markdown export names the agent behind accepted suggestions and evidence', () => {
  const draft = fixture();
  draft.canvas.nodes.push({ id: crypto.randomUUID(), type: 'claim', label: 'Agent claim', details: '', interpretation: '', origin: 'agent', agentName: 'Claude Code' });
  draft.findings.push({ id: crypto.randomUUID(), subquestionId: '', position: 'supports', note: '', proposedBy: 'Claude Code', evidence: { paperId: crypto.randomUUID(), field: 'abstract', index: 0, kind: 'abstract', quote: 'Q', version: 'v', state: 'current', source: { title: 'T' } } });
  const markdown = investigationMarkdown(draft);
  assert.match(markdown, /Authorship: suggestion from Claude Code, accepted by the researcher\./);
  assert.match(markdown, /Proposed by Claude Code; kept by the researcher\./);
});

test('Accepted agent revisions and evidence notes stay attributed to the agent', () => {
  const draft = fixture();
  const revised = applyAnalysisRecommendation(draft, { type: 'revise_node', agentName: 'Claude Code', proposal: { nodeId: ids[0], label: 'Sharper claim' } });
  const node = revised.draft.canvas.nodes.find((n) => n.id === ids[0]);
  assert.equal(node.origin, 'agent', 'an agent revision is not credited to Pi');
  assert.equal(node.agentName, 'Claude Code');
  assert.equal(applyAnalysisRecommendation(draft, { type: 'revise_node', proposal: { nodeId: ids[0], label: 'Pi wording' } }).draft.canvas.nodes.find((n) => n.id === ids[0]).origin, 'pi');
  const paperId = crypto.randomUUID();
  const kept = applyAnalysisRecommendation(draft, { type: 'add_evidence', agentName: 'Claude Code', proposal: { paperId, field: 'abstract', index: 0, version: 'v', kind: 'abstract', quote: 'Q', position: 'supports', note: 'One site only.' } });
  const finding = kept.draft.findings.find((f) => f.id === kept.selected);
  assert.equal(finding.note, 'Agent note (Claude Code): One site only.', 'the agent note is never shown as the researcher\'s own interpretation');
});

test('Research runs may return up to 20 items, and their kept passages are attributed to Pi', () => {
  const draft = fixture();
  const { snapshot } = researchAnalysisSnapshot(draft, { context: () => null }, { accountId: 'a' });
  const report = { summary: 'Run', strengths: [], concerns: [], limitations: [], recommendations: Array.from({ length: 20 }, (_, i) => ({ type: 'add_node', reason: 'r' + i, nodeIds: [], evidenceIds: [], proposal: { type: 'note', label: 'Note ' + i, details: '' } })) };
  assert.equal(parseResearchAnalysis(report, snapshot, { mode: 'agent', maxRecommendations: 20 }).recommendations.length, 20);
  assert.throws(() => parseResearchAnalysis(report, snapshot, { mode: 'agent' }), /too many recommendations/);
  const kept = applyAnalysisRecommendation(draft, { type: 'add_evidence', proposal: { paperId: crypto.randomUUID(), field: 'abstract', index: 0, version: 'v', kind: 'abstract', quote: 'Q', position: 'context', note: 'Background only.' } });
  const finding = kept.draft.findings.find((f) => f.id === kept.selected);
  assert.equal(finding.proposedBy, 'Pi');
  assert.equal(finding.note, 'Pi note: Background only.');
});

test('Draft from my papers: one Pi request from the papers on the map, additive lines only, stored as design guidance', async () => {
  const { snapshot } = researchAnalysisSnapshot(fixture(), { context: () => null }, { accountId: 'a' });
  const add = (key, type, label, extra = {}) => ({ type: 'add_node', reason: 'Belongs in the story.', caveat: '', nodeIds: [], evidenceIds: [], proposal: { type, key, label, details: '', ...extra } });
  const answer = { summary: 'A first storyline.', strengths: [], concerns: [], limitations: [], recommendations: [add('why', 'motivation', 'Cities heat up'), add('hard', 'challenge', 'Hard to measure', { connectTo: 'new:why', direction: 'from', relation: 'leads to' })] };
  assert.equal(parseResearchAnalysis(JSON.stringify(answer), snapshot, { mode: 'draft' }).recommendations.length, 2);
  const revise = structuredClone(answer); revise.recommendations.push({ type: 'revise_node', reason: 'x', caveat: '', nodeIds: [], evidenceIds: [], proposal: { nodeId: ids[0], label: 'New words' } });
  assert.throws(() => parseResearchAnalysis(JSON.stringify(revise), snapshot, { mode: 'draft' }), /storyline draft cannot make/, 'a draft never rewrites what the author wrote');

  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'research-draft-'));
  let lastPrompt = '', calls = 0;
  const app = await createPaperlibServer({ dataDir: dir, pdfDir: dir + '/pdfs', password: 'draft-admin-password',
    piOptions: { runner: async ({ prompt }) => { calls++; lastPrompt = prompt; return { answer: JSON.stringify(answer) }; } } });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${app.server.address().port}`;
  const request = (url, cookie = '', method = 'GET', body) =>
    fetch(origin + url, { method, headers: { Cookie: cookie, Origin: origin, 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  try {
    const cookie = (await request('/api/session', '', 'POST', { username: 'admin', password: 'draft-admin-password' })).headers.get('set-cookie').split(';')[0];
    const empty = (await (await request('/api/research/workspaces', cookie, 'POST', fixture())).json()).data;
    const none = await request('/api/research/analyses', cookie, 'POST', { workspaceId: empty.id, revision: empty.revision, mode: 'draft' });
    assert.equal(none.status, 400);
    assert.match((await none.json()).error.message, /Add papers or kept passages/);
    assert.equal(calls, 0, 'nothing is asked without papers');
    const paper = await app.store.create({ title: 'Cooling field study', abstract: 'Cooling was lower at one dry site because water was scarce.' });
    const withPaper = (await (await request('/api/research/workspaces', cookie, 'POST', { ...fixture(), id: crypto.randomUUID(), paperIds: [paper.id] })).json()).data;
    assert.equal((await request('/api/research/analyses', cookie, 'POST', { workspaceId: withPaper.id, revision: withPaper.revision, mode: 'draft', anchorId: ids[0] })).status, 400, 'a draft has no anchor');
    const started = await request('/api/research/analyses', cookie, 'POST', { workspaceId: withPaper.id, revision: withPaper.revision, mode: 'draft', focus: 'For a CVPR workshop.' });
    assert.equal(started.status, 202);
    const job = (await started.json()).data;
    await app.researchAnalysis.queue;
    const done = (await (await request('/api/research/analyses/' + job.id, cookie)).json()).data;
    assert.deepEqual([done.status, done.mode, done.analysis.recommendations.length, calls], ['completed', 'draft', 2, 1]);
    assert.match(lastPrompt, /FIRST STORYLINE/);
    assert.match(lastPrompt, /Cooling field study/);
    assert.match(lastPrompt, /CVPR workshop/);
    assert.match(JSON.stringify(app.paperAssistant.data.piUsage), /Storyline draft from my papers/);
    const sets = (await (await request('/api/research/proposals?workspaceId=' + withPaper.id, cookie)).json()).data;
    assert.ok(JSON.stringify(sets).includes('pi-design'), 'kept in the proposal inbox as design guidance (older releases and backups read it)');
  } finally {
    app.researchAnalysis.invalidate();
    await app.researchAnalysis.queue;
    app.server.closeAllConnections();
    await new Promise((r) => app.server.close(r));
    await fs.rm(dir, { recursive: true, force: true });
  }
});
