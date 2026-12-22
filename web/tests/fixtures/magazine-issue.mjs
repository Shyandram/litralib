// A made-up magazine issue: invented papers, people and numbers. Every quote below occurs in makeSources().
import crypto from 'node:crypto';

export const FIGURE_JPEG = Buffer.from('/9j/4AAQSkZJRgABAQAAAAAAAAD/2wBDABQODxIPDRQSEBIXFRQYHjIhHhwcHj0sLiQySUBMS0dARkVQWnNiUFVtVkVGZIhlbXd7gYKBTmCNl4x9lnN+gXz/wAALCAAYACgBAREA/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAWEAADAAAAAAAAAAAAAAAAAAAAFGH/2gAIAQEAAD8AlLwLwLwLwLwqrwLwLwLwLwqrwLwLwLwLw//Z', 'base64');
export const FIGURE_SHA = crypto.createHash('sha256').update(FIGURE_JPEG).digest('hex');
const hash = (value) => crypto.createHash('sha256').update(value).digest('hex');

const PAPERS = {
  R1: ['Harbor: Selective Restoration under Uncertainty', ['Ines Halvorsen', 'Tomas Reyes'], ['Harbor'], 'conference', 'proceedings', 'Example Vision Conference'],
  R2: ['Lantern: Paired Night Capture', ['Mei Lin'], ['Lantern'], 'preprint', 'preprint', ''],
  R3: ['Tidepool: Memory for Long Video Generation', ['Jun Park', 'Ana Silva'], ['Tidepool'], 'preprint', 'preprint', ''],
  R4: ['Quarry: Routing Experts for Universal Restoration', ['Kai Chen'], ['Quarry'], 'journal', 'journal', 'Journal of Example Imaging'],
  R5: ['Beacon: Few-Step Generation', ['Lena Novak'], ['Beacon'], 'preprint', 'preprint', ''],
  R6: ['Meadow: Tone Mapping for Archives', ['Omar Haddad'], ['Meadow'], 'repository', 'preprint', 'Example Repository'],
  R7: ['Drift: An Early Account of Restoration Priors', ['Ruth Adeyemi'], ['Drift'], 'journal', 'background', 'Journal of Example Imaging'],
  R8: ['Compass: Human Judgements of Enhanced Images', ['Sora Ito'], ['Compass'], 'conference', 'accepted', 'Example Learning Conference'],
};
const QUOTES = {
  R1: 'Harbor restores images at 31.4 dB on the held-out set',
  R2: 'The capture protocol records 1,200 paired scenes at night',
  R3: 'Tidepool keeps a fixed memory of 64 frames during sampling',
  R4: 'Quarry reaches 30.1 dB on the held-out set',
  R5: 'Beacon samples an image in 4 steps without guidance',
  R6: 'The archive set contains 310 scanned photographs',
  R7: 'Earlier priors were trained on synthetic degradations only',
  R8: 'Compass collects judgements from 85 observers',
};
export function makeSources() {
  return Object.fromEntries(Object.entries(PAPERS).map(([id, [title]]) => [id, {
    pages: [`${title}\nAbstract\nAn invented paper about images.`, `Results. ${QUOTES[id]}. Further text follows.`],
    abstract: `${title}. An invented paper about images.`, sha256: hash(id),
  }]));
}
const quote = (ref) => ({ kind: 'quote', ref, basis: 'fulltext', page: 2, quote: QUOTES[ref] });
const say = (id, text, ref) => ({ id, type: 'text', origin: 'ai', content: [{ text }, { ref }, { text: '.' }], evidence: [quote(ref)] });
const cell = (text, evidence = []) => ({ content: [{ text }], evidence });
const section = (id, kind, topicId, title, blocks, standfirst = '') => ({ id, kind, topicId, title, standfirst, blocks });

export function makeIssue(overrides = {}) {
  const refs = Object.fromEntries(Object.entries(PAPERS).map(([id, [title, authors, names, sourceType, status, venue]], index) => {
    const dates = { preprint: '', accepted: '', proceedings: '', journal: '' };
    dates[status === 'background' ? 'journal' : status] = status === 'background' ? '2021-05-04' : `2026-11-${10 + index}`;
    return [id, {
      title, authors, names, doi: '', arxiv: sourceType === 'preprint' ? `2611.0000${index}` : '', arxivVersion: sourceType === 'preprint' ? 'v1' : '',
      url: `https://papers.example/${id}`, venue, sourceType, dates, late: false, status, basis: 'fulltext', sourceUrl: `https://papers.example/${id}.pdf`, pdfSha256: hash(id),
    }];
  }));
  return {
    version: 1, id: '2026-12', revision: 0, language: 'en', coverDate: '2026-12-01',
    window: { from: '2026-10-31T16:00:00.000Z', to: '2026-11-30T16:00:00.000Z' }, cutoffAt: '2026-12-01T00:00:00.000Z', publishedAt: '', approvedBy: '', corrections: [],
    cover: { topicId: 'restoration', title: 'What a Restorer Should Leave Alone', claim: 'Recoverability is becoming part of the method.', lines: ['Memory in long video generation', 'Night capture, measured'] },
    sections: [
      section('editorial', 'editorial', '', 'Editorial', [{ id: 'editorial-1', type: 'text', origin: 'human', content: [{ text: 'This issue follows one question across three topics.' }], evidence: [] }]),
      section('overview', 'overview', '', 'Month in Review', [{ id: 'overview-chart', type: 'chart', origin: 'ai', caption: 'New arXiv papers by topic', unit: 'papers', evidence: [], bars: [
        { label: 'Generation', value: 5, evidence: [{ kind: 'count', source: 'weekly', method: 'topic:generation', value: 5 }] },
        { label: 'Restoration', value: 3, evidence: [{ kind: 'count', source: 'weekly', method: 'topic:restoration', value: 3 }] }] }]),
      section('generation-feature', 'feature', 'generation', 'What a Video Model Remembers', [
        { id: 'gen-problem', type: 'heading', origin: 'ai', content: [{ text: 'Problem' }], evidence: [] },
        say('gen-1', 'Tidepool holds 64 frames in memory while sampling', 'R3')]),
      section('generation-highlights', 'highlights', 'generation', 'Research Highlights', [
        say('gen-h1', 'Beacon samples in 4 steps', 'R5'), say('gen-h2', 'Tidepool fixes its memory size', 'R3')]),
      section('restoration-feature', 'feature', 'restoration', 'What a Restorer Should Leave Alone', [
        say('res-1', 'The authors report 31.4 dB for Harbor', 'R1'),
        { id: 'res-gap', type: 'text', origin: 'ai', content: [{ text: 'The reported gap is 1.3 dB.' }], evidence: [{ kind: 'derived', formula: 'a - b', result: '1.3',
          inputs: [{ name: 'a', value: '31.4', evidence: quote('R1') }, { name: 'b', value: '30.1', evidence: quote('R4') }] }] },
        { id: 'res-table', type: 'table', origin: 'ai', caption: 'Reported results on the held-out set', columns: ['Method', 'PSNR (dB)'], evidence: [], rows: [
          [cell('Harbor'), cell('31.4', [quote('R1')])], [cell('Quarry'), cell('30.1', [quote('R4')])], [cell('Drift'), cell('Not reported')]] },
        { id: 'res-figure', type: 'figure', origin: 'ai', figure: 'F1', evidence: [] },
        say('res-2', 'Early priors used synthetic degradations', 'R7')], 'Three papers ask when a model should stop.'),
      section('restoration-routing', 'feature', 'restoration', 'Experts and Routers', [
        { id: 'route-list', type: 'list', origin: 'edited', items: [[{ text: 'Quarry routes experts' }, { ref: 'R4' }], [{ text: 'Harbor abstains' }, { ref: 'R1' }]], evidence: [quote('R4'), quote('R1')] }]),
      section('restoration-highlights', 'highlights', 'restoration', 'Research Highlights', [
        say('res-h1', 'Quarry reports 30.1 dB', 'R4'), say('res-h2', 'Harbor abstains where evidence is thin', 'R1')]),
      section('enhancement-feature', 'feature', 'enhancement', 'Night Capture, Measured', [say('enh-1', 'Lantern records 1200 paired night scenes', 'R2')]),
      section('enhancement-highlights', 'highlights', 'enhancement', 'Research Highlights', [
        say('enh-h1', 'Meadow covers 310 scanned photographs', 'R6'), say('enh-h2', 'Compass gathers 85 observers', 'R8')]),
      section('references', 'references', '', 'References and Disclosures', [{ id: 'disclosure', type: 'text', origin: 'human', content: [{ text: 'Drafted with an AI model and approved by an editor.' }], evidence: [] }]),
    ],
    refs,
    figures: { F1: { ref: 'R1', label: 'Figure 1', caption: 'An invented gradient.', page: 2, license: 'CC BY', licenseUrl: 'https://creativecommons.org/licenses/by/4.0/', permission: '', cropped: true, sha256: FIGURE_SHA, width: 40, height: 24, withdrawn: false } },
    ...overrides,
  };
}

export function makeIndex(overrides = {}) {
  const papers = Object.entries(PAPERS).map(([id, [title, authors, , sourceType, status, venue]], index) => ({
    title, authors, url: `https://papers.example/${id}`, topicId: ['restoration', 'enhancement', 'generation', 'restoration', 'generation', 'enhancement', 'unclassified', 'enhancement'][index],
    sourceType, venue, date: `2026-11-${10 + index}`, dateKind: status === 'background' ? 'journal' : status, peerReview: ['conference', 'journal'].includes(sourceType) ? 'yes' : 'unverified', retracted: id === 'R7',
  }));
  return { version: 1, id: '2026-12', papers, sources: [
    { name: 'arXiv', status: 'complete', found: 5, duplicates: 1, excluded: 1, note: '' },
    { name: 'OpenAlex', status: 'partial', found: 8, duplicates: 2, excluded: 1, note: 'One page failed.' },
    { name: 'OpenReview', status: 'not-queried', found: 0, duplicates: 0, excluded: 0, note: 'Needs an account.' }], ...overrides };
}
