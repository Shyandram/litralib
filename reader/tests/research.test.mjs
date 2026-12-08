import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { createReaderServer } from '../server.mjs';
const mark = (quote, kind = 'highlight') => ({
  id: crypto.randomUUID(),
  kind,
  page: 2,
  quote,
  comment: 'PRIVATE interpretation should not be indexed',
  color: 'blue',
  rects: [{ x: 0.1, y: 0.2, width: 0.3, height: 0.03 }],
  createdAt: 100,
  updatedAt: 100,
});
test('Selected reader marks enter the existing GraphRAG engine with private scope, freshness and stable source citations', async () => {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'reader-research-'));
  let server, base;
  const start = async () => {
    server = createReaderServer({ dataDir });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${server.address().port}`;
  };
  const stop = async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  };
  const key = crypto.randomBytes(32).toString('base64url'),
    other = crypto.randomBytes(32).toString('base64url');
  const call = (route, method = 'GET', data, token = key) =>
    fetch(base + route, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Origin: base,
        ...(data ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(data ? { body: JSON.stringify(data) } : {}),
    });
  try {
    await start();
    const a = mark(
        'Quantum photonics improves resonator lifetime.',
        'underline',
      ),
      b = mark('Resonator cooling uses membrane isolation.', 'strikeout'),
      privateMark = mark('Photonic private unpublished finding.');
    const docs = ['a'.repeat(64), 'b'.repeat(64)];
    for (const [index, annotations] of [
      [0, [a, privateMark]],
      [1, [b]],
    ])
      assert.equal(
        (
          await call('/api/annotations/' + docs[index], 'PUT', {
            revision: 0,
            annotations,
          })
        ).status,
        200,
      );
    let response = await call('/api/research/workspaces', 'POST', {
      question: 'What does photonics improve?',
    });
    assert.equal(response.status, 201);
    let record = await response.json();
    const capture = (documentId, annotation, title) =>
      call(`/api/research/workspaces/${record.id}/evidence`, 'POST', {
        revision: record.revision,
        documentId,
        annotationId: annotation.id,
        annotationUpdatedAt: annotation.updatedAt,
        title,
        concepts: ['resonator'],
      });
    response = await capture(docs[0], a, 'Photonics paper');
    assert.equal(response.status, 200);
    record = await response.json();
    assert.equal(record.findings[0].position, 'unresolved');
    assert.equal(record.findings[0].source.quote, a.quote);
    response = await call(
      `/api/research/workspaces/${record.id}/evidence`,
      'POST',
      {
        revision: record.revision,
        documentId: docs[0],
        annotationId: privateMark.id,
        annotationUpdatedAt: 100,
        title: 'Forged',
        quote: 'Forged quote',
      },
    );
    assert.equal(response.status, 400);
    response = await capture(docs[1], b, 'Cooling paper');
    assert.equal(response.status, 200);
    record = await response.json();
    assert.equal(
      record.findings[1].position,
      'unresolved',
      'Strike-through must not imply opposition',
    );
    assert.equal(
      (
        await call(
          `/api/research/workspaces/${record.id}`,
          'GET',
          undefined,
          other,
        )
      ).status,
      404,
    );
    assert.deepEqual(
      (
        await (
          await call('/api/research/workspaces', 'GET', undefined, other)
        ).json()
      ).workspaces,
      [],
    );
    response = await call('/api/research/retrieve', 'POST', {
      workspaceId: record.id,
    });
    assert.equal(response.status, 200);
    const retrieved = await response.json();
    assert.equal(retrieved.meta.method, 'local-graph-bm25');
    assert.ok(
      retrieved.evidence.some(
        (item) => item.evidence.paperId === docs[1] && item.match === 'graph',
      ),
      'Shared selected concepts expand to real passages across documents',
    );
    assert.equal(
      retrieved.evidence.some((item) => item.snippet.includes('unpublished')),
      false,
      'Unselected annotations stay out of retrieval',
    );
    assert.equal(
      retrieved.evidence.some((item) => item.snippet.includes('PRIVATE')),
      false,
      'Interpretations are not original-paper evidence',
    );
    for (const item of retrieved.evidence) {
      assert.equal(
        item.evidence.source.documentFingerprint,
        item.evidence.paperId,
      );
      assert.ok(
        record.findings.some(
          (finding) => finding.id === item.evidence.source.findingId,
        ),
      );
    }
    response = await call('/api/research/retrieve', 'POST', {
      workspaceId: record.id,
      question: 'PRIVATE interpretation',
    });
    assert.equal((await response.json()).evidence.length, 0);
    const citation = `[E:${record.findings[0].id}]`;
    response = await call('/api/research/workspaces/' + record.id, 'PATCH', {
      revision: record.revision,
      answer: `A provisional result ${citation}`,
      assessments: [
        {
          id: record.findings[0].id,
          position: 'supports',
          note: 'My interpretation.',
        },
      ],
    });
    assert.equal(response.status, 200);
    record = await response.json();
    assert.equal(
      (
        await call('/api/research/workspaces/' + record.id, 'PATCH', {
          revision: 1,
          answer: 'stale edit',
        })
      ).status,
      409,
    );
    assert.equal(
      (
        await call('/api/research/workspaces/' + record.id, 'PATCH', {
          revision: record.revision,
          answer: `Invented [E:${crypto.randomUUID()}]`,
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await call('/api/annotations/' + docs[0], 'PUT', {
          revision: 1,
          annotations: [
            { ...a, quote: 'The passage was edited.', updatedAt: 101 },
            privateMark,
          ],
        })
      ).status,
      200,
    );
    const presented = await (
      await call('/api/research/workspaces/' + record.id)
    ).json();
    assert.equal(presented.findings[0].state, 'outdated');
    assert.equal(
      presented.findings[0].source.quote,
      a.quote,
      'Original capture survives edits',
    );
    const fresh = await (
      await call('/api/research/retrieve', 'POST', { workspaceId: record.id })
    ).json();
    assert.equal(fresh.meta.excluded, 1);
    assert.equal(
      fresh.evidence.some((item) => item.evidence.paperId === docs[0]),
      false,
    );
    const brief = await (
      await call(`/api/research/workspaces/${record.id}/export`)
    ).text();
    assert.match(brief, /outdated/);
    assert.ok(brief.includes(citation));
    assert.ok(brief.includes(docs[0]));
    await stop();
    await start();
    const restored = await (
      await call('/api/research/workspaces/' + record.id)
    ).json();
    assert.equal(restored.answer, record.answer);
    assert.equal(restored.findings[0].state, 'outdated');
  } finally {
    if (server?.listening) await stop();
    await fs.rm(dataDir, { recursive: true, force: true });
  }
});
