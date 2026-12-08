import test from 'node:test';
import assert from 'node:assert/strict';
import { recoverySnapshot, recoverEvidence } from '../public/research-draft.js';
import { researchExamples, exampleResearchDraft } from '../public/research-examples.js';
import { normalizeResearchCanvas } from '../src/research-workspaces.mjs';

test('recovery retains user edits but rechecks source excerpts against current permissions and versions',()=>{
  const draft={findings:[{note:'My assessment',evidence:{paperId:'paper',kind:'insight',field:'method',index:0,version:'v1',quote:'Private method',source:{title:'Private source'}}}]};
  const snapshot=recoverySnapshot(draft);
  assert.doesNotMatch(JSON.stringify(snapshot),/Private method|Private source/);
  assert.equal(snapshot.findings[0].note,'My assessment');
  const current={id:'paper',status:'current',fields:{method:['Authorized method']},versions:{method:'v1'},insightSource:{title:'Authorized source'}};
  assert.equal(recoverEvidence(snapshot,[current]).findings[0].evidence.quote,'Authorized method');
  for (const [papers,state] of [[[],'missing-paper'],[[{...current,status:'restricted',fields:{},versions:{}}],'restricted'],[[{...current,versions:{method:'v2'}}],'outdated'],[[{...current,status:'outdated'}],'outdated']]) {
    const restored=recoverEvidence(draft,papers).findings[0].evidence;
    assert.equal(restored.state,state);assert.equal(restored.quote,'');assert.equal(restored.source,null);
  }
  assert.equal(draft.findings[0].evidence.quote,'Private method','Original in-memory map is unchanged');
});

test('both examples have valid connected canvases and contain no invented source evidence',()=>{
  for(const example of researchExamples){
    const draft=exampleResearchDraft(example.id);
    const canvas=normalizeResearchCanvas(draft.canvas,draft,true);
    assert.equal(canvas.nodes.length,draft.canvas.nodes.length);
    assert.equal(canvas.edges.length,draft.canvas.edges.length);
    assert.deepEqual(draft.findings,[]);assert.deepEqual(draft.paperIds,[]);
    assert.match(draft.question,/^Example:/);
    assert.ok(canvas.nodes.some(node=>node.type==='question'));
    assert.ok(canvas.nodes.some(node=>node.type==='answer'));
    assert.ok(canvas.nodes.every(node=>canvas.edges.some(edge=>edge.source===node.id||edge.target===node.id)));
  }
});
