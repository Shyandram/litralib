// Validated-shape slide plans for the Typst template tests, with small synthetic JPEGs. Each image has a frame and
// both diagonals, so a cropped or stretched image is visible in a low-resolution render.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);

export async function solidJpeg(width, height, { color = '#dfe6f1', ink = '#2a4a8a', text = '' } = {}) {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'litralib-jpeg-'));
  try {
    const output = path.join(directory, 'image.jpg'), stroke = Math.max(4, Math.round(Math.min(width, height) / 40));
    const args = ['-size', `${width}x${height}`, `xc:${color}`, '-fill', 'none', '-stroke', ink, '-strokewidth', String(stroke),
      '-draw', `rectangle ${stroke},${stroke} ${width - 1 - stroke},${height - 1 - stroke}`, '-draw', `line 0,0 ${width - 1},${height - 1}`, '-draw', `line ${width - 1},0 0,${height - 1}`];
    if (text) args.push('-stroke', 'none', '-fill', '#111111', '-pointsize', String(Math.round(height * 0.5)), '-gravity', 'center', '-annotate', '+0+0', text);
    await execute('/usr/bin/convert', [...args, '-type', 'TrueColor', '-quality', '85', output]);
    return await fs.readFile(output);
  } finally { await fs.rm(directory, { recursive: true, force: true }); }
}

const math = name => fs.readFile(new URL(`./typst-math/${name}.svg`, import.meta.url), 'utf8');
const identity = { authors: 'Hao-Yu Hsu and Shenlong Wang and Alexander G. Schwing', institutions: [{ name: 'University of Illinois Urbana-Champaign', source: 'paper-front-matter', evidence: '' }], publication: { name: 'arXiv preprint', year: '2026', source: 'metadata', evidence: '' }, url: 'https://arxiv.org/abs/2611.29064' };
const slide = (kind, section, title, extra = {}) => ({ kind, section, title, layout: 'bullets', bullets: [], takeaway: '', speakerNotes: '', ...extra });
const headTable = {
  context: 'ImageNet-1K 256x256, 200 epochs, with CFG, Base (~215M); mean of five evaluation seeds',
  columns: ['Method', 'gFID (lower better)', 'IS (higher better)', 'rFID (lower better)'],
  rows: [{ cells: ['Separate', '3.96', '267.7', '1.38'] }, { cells: ['UNITE', '2.23', '282.1', '1.41'] }, { cells: ['UNIFIED (t dec = −1)', '2.08', '314.4', '0.95'], self: true }],
};

async function equationSet() {
  const [eq, zt, eps] = await Promise.all(['eq', 'zt', 'eps'].map(math));
  return [{
    latex: 'z_t = t z + (1-t)\\epsilon', reference: 'Equation 1, Section 3.1', svg: eq, jpeg: await solidJpeg(1200, 130, { color: '#ffffff', text: 'z = t z + (1 - t) e' }),
    symbols: [{ symbol: 'z', meaning: 'clean latent of an image', svg: zt }, { symbol: 'z_t', meaning: 'noised latent at noise level t', svg: zt }, { symbol: 't', meaning: 'noise level; 0 is pure noise, 1 is clean' }, { symbol: '\\epsilon', meaning: 'standard Gaussian noise', svg: eps }],
  }];
}

async function unified() {
  const figures = [
    { jpeg: await solidJpeg(1600, 800), page: 2, label: 'Figure 1', caption: 'Figure 1: (Left) Selected samples from UNIFIED on ImageNet-1K 256 x 256. (Right) Full unification is not merely feasible.' },
    { jpeg: await solidJpeg(1400, 1000, { color: '#f1ece0' }), page: 4, label: 'Figure 2', caption: 'Figure 2: From three networks to one shared transformer.' },
    { jpeg: await solidJpeg(1960, 700, { color: '#e3f0e6' }), page: 10, label: 'Figure 4', caption: 'Figure 4: Generation quality across training and sampling budgets.' },
  ];
  const plan = [
    { kind: 'cover', title: 'Single-Transformer Latent Diffusion', bullets: [], identity },
    slide('contributions', 'Overview', 'One transformer replaces the encoder, generator and decoder', { items: [{ name: 'UNIFIED', role: 'One shared diffusion transformer that encodes, generates and decodes.' }, { name: 'position-aligned sequence maps', role: 'A layout that keeps pixels, latents and noised latents at the same index.' }] }),
    slide('novelty', 'Motivation', 'Earlier single-network methods still keep some network parts for specific jobs', { prior: [{ name: 'UNITE', does: 'One generative encoder does encoding and generation in one stage.', gap: 'It still decodes pixels with a separate network.' }, { name: 'LDM-is-AE', does: 'Splits one DiT by depth into encoding and decoding blocks.', gap: 'Turns the capacity choice into a choice of split depth.' }, { name: 'DSD', does: 'Adds a dedicated diffusion head to one network.', gap: 'Relies on DINO alignment from a pretrained encoder.' }], thisPaper: 'Shares every backbone weight across all three jobs, with no readout tokens, no pretrained encoder and no adversarial loss.' }),
    slide('results', 'Evidence', 'UNIFIED beats UNITE in gFID at all three model sizes', { role: 'headline', takeaway: 'At Base size, UNIFIED reaches gFID 2.08 against 2.23 for UNITE.', bullets: ['UNIFIED has lower gFID at every size; the paper\'s smallest-size reconstruction (rFID) is worse (1.75 vs 1.27).'], table: headTable }),
    slide('figure', 'Evidence', 'What the comparison shows', { role: 'headline-figure', figureIndex: 0, context: headTable.context, bullets: ['Compare bars at each size: UNIFIED is lower than UNITE, and Tiny UNIFIED (62M) is close to Small UNITE (117M).'] }),
    slide('diagram', 'Method', 'One backbone runs three passes that differ only in tokens and timestep', { diagramIndex: 0, bullets: ['Read left to right: all three boxes are the same network; only the mode token and timestep change.'] }),
    slide('figure', 'Method', 'Removing readout tokens aligns every pass to the same image positions', { figureIndex: 1, bullets: ['Compare panels (b) UNITE, (c) UNITE++ and (d) UNIFIED: only the last has no readout tokens and uses aligned sequences.'] }),
    slide('equation', 'Method', 'The timestep says how clean the content is, from noise to data', { equationIndex: 0, equationView: 'symbols', bullets: ['t=0 is pure noise and t=1 is clean, so encoding clean image patches uses t=1.'] }),
    slide('text', 'Method', 'Training runs all three passes; sampling uses generation then one decode', { layout: 'steps', bullets: ['Training: encode, add noise, decode with L1 plus LPIPS loss; predict the clean latent with flow matching and stop-gradient.', 'Stop-gradient treats the latent as constant in the generation loss, so it cannot collapse to a trivial solution.', 'Inference: integrate noise to latent over [0,1], then one decoding pass gives pixels.'] }),
    slide('figure', 'Evidence', 'Quality holds across training budgets, with a compute cost', { figureIndex: 2, takeaway: 'gFID keeps falling with more epochs and more sampling steps.', bullets: ['Left panels vary training; right panels vary sampling steps, with gFID lower being better.'] }),
    slide('text', 'Discussion', 'Full unification works for images but has costs and open questions', { takeaway: 'Sharing weights is not enough; layout and timesteps make it work.', bullets: ['Costs more compute, and the latent cannot be frozen, so reconstruction must stay on throughout training.', 'On QM9 molecules with no token grid, it generates equally well but reconstructs slightly worse.', 'Comparisons with UNITE are at 256x256; only evaluation seeds were varied, not training runs.'] }),
  ];
  return { plan, figures, equations: await equationSet(), diagrams: [await solidJpeg(1800, 700, { color: '#eef3fb' })], paper: { title: 'Single-Transformer Latent Diffusion', titleAbbr: 'UNIFIED' } };
}

const cjkTitle = '以單一擴散變換器同時完成影像編碼、潛在空間生成與像素解碼的統一架構：位置對齊序列映射、時間步條件設計、停止梯度訓練策略，以及在不同模型規模與訓練預算下的完整實驗分析與限制討論';
// 170 CJK characters: more than two lines at 24 pt, so the takeaway ends in "…".
const cjkTakeaway = '共享權重本身不足以成功，位置對齊與時間步設計才是關鍵，這一點在所有模型規模下都成立，並且在分子資料上也觀察到相同趨勢；'.repeat(3).slice(0, 170);
async function cjkLong() {
  const figures = [{ jpeg: await solidJpeg(1500, 900), page: 3, label: '圖 2', caption: '圖 2：三個網路合併為一個共享變換器。' }];
  const plan = [
    { kind: 'cover', title: '單一變換器潛在擴散模型：以同一組權重完成編碼、生成與解碼', bullets: [], identity: { ...identity, authors: '許浩宇、王聖龍、亞歷山大・施文', institutions: [{ name: '伊利諾大學厄巴納－香檳分校', source: 'paper-front-matter', evidence: '' }] } },
    slide('text', 'Overview', cjkTitle, { takeaway: cjkTakeaway, bullets: ['訓練時同時執行編碼、加噪與解碼三個步驟，以 L1 與 LPIPS 損失重建影像，並以流匹配預測乾淨的潛在表示。', '停止梯度讓生成損失把潛在表示視為常數，因此模型不會退化成把所有輸入映射到同一點的平凡解。', '推論時先在零到一的區間積分把雜訊變成潛在表示，再用一次解碼得到像素，整個過程只使用同一個網路。'] }),
    slide('figure', 'Method', '移除讀出標記讓每一次前向傳遞都對齊到相同的影像位置', { figureIndex: 0, bullets: ['比較 (b) UNITE、(c) UNITE++ 與 (d) UNIFIED 三個面板：只有最後一個沒有讀出標記，並且使用位置對齊的序列。'] }),
  ];
  return { plan, figures, equations: [], diagrams: [], paper: { title: plan[0].title } };
}

async function tableWide() {
  const name = i => `Very long baseline method number ${i} (v2)`.padEnd(40, '+');
  const table = { context: 'Six metrics on the combined benchmark; values as reported in the paper', columns: ['Method', 'PSNR (higher better)', 'SSIM (higher better)', 'LPIPS (lower better)', 'FID (lower better)', 'Latency (ms, lower)'],
    rows: [1, 2, 3, 4].map(i => ({ cells: [name(i), `${24 + i}.1${i}`, `0.7${i}2`, `0.2${9 - i}1`, `${130 - i * 3}.4`, `${40 + i * 7}`] })).concat([{ cells: [name(5).replace('Very long baseline', 'Our proposed restoration'), '29.87', '0.791', '0.188', '101.2', '35'], self: true }]) };
  const plan = [{ kind: 'cover', title: 'A wide results table', bullets: [] }, slide('results', 'Evidence', 'Six metrics for five long-named methods', { role: 'headline', bullets: ['Ours is best on every metric in this synthetic table.'], table })];
  return { plan, figures: [], equations: [], diagrams: [], paper: { title: 'A wide results table' } };
}

// Too many rows for the page even at 22 pt: the template keeps the first rows and reports overflow.
async function tableLong() {
  const table = { context: 'Eighteen rows cannot fit on one slide', columns: ['Method', 'PSNR (higher better)', 'SSIM (higher better)', 'LPIPS (lower better)'],
    rows: Array.from({ length: 18 }, (_, i) => ({ cells: [`Row ${String(i + 1).padStart(2, '0')} restoration method with a long descriptive name`, `${20 + i}.5`, `0.6${i % 10}0`, `0.3${i % 10}1`], ...(i === 17 ? { self: true } : {}) })) };
  const plan = [{ kind: 'cover', title: 'A long results table', bullets: [] }, slide('results', 'Evidence', 'Eighteen methods in one table', { role: 'headline', bullets: ['Only the first rows fit.'], table })];
  return { plan, figures: [], equations: [], diagrams: [], paper: { title: 'A long results table' } };
}

async function figureShape(width, height, label) {
  const figures = [{ jpeg: await solidJpeg(width, height), page: 5, label, caption: `${label}: a synthetic ${width}x${height} figure.` }];
  const plan = [{ kind: 'cover', title: `A ${width}x${height} figure`, bullets: [] }, slide('figure', 'Evidence', `The ${width}x${height} figure keeps its shape`, { figureIndex: 0, bullets: ['The frame and both diagonals show that the image is neither cropped nor stretched.'] })];
  return { plan, figures, equations: [], diagrams: [], paper: { title: plan[0].title } };
}

async function sparseText() {
  const plan = [{ kind: 'cover', title: 'A sparse deck', bullets: [] }, slide('text', 'Discussion', 'One point is enough here', { bullets: ['Sharing weights alone is not enough.'] })];
  return { plan, figures: [], equations: [], diagrams: [], paper: { title: 'A sparse deck' } };
}

async function equationJpegOnly() {
  const equations = [{ latex: 'z_t = t z + (1-t)\\epsilon', reference: 'Equation 1, Section 3.1', svg: null, jpeg: await solidJpeg(1200, 130, { color: '#ffffff', text: 'z = t z + (1 - t) e' }),
    symbols: [{ symbol: 'z_t', meaning: 'noised latent at noise level t', jpeg: await solidJpeg(90, 60, { color: '#ffffff', text: 'zt' }) }, { symbol: '\\epsilon', meaning: 'standard Gaussian noise' }] }];
  const plan = [{ kind: 'cover', title: 'Equations from JPEG only', bullets: [] },
    slide('equation', 'Method', 'The noising path in one line', { equationIndex: 0, equationView: 'symbols', bullets: ['t=0 is pure noise and t=1 is clean.'] }),
    slide('equation', 'Method', 'Reading the same equation step by step', { equationIndex: 0, equationView: 'walkthrough', takeaway: 'The noised latent mixes data and noise linearly.', bullets: ['Draw noise from a standard Gaussian.', 'Mix it with the clean latent using weight t.', 'At t=1 the result is the clean latent itself.'] })];
  return { plan, figures: [], equations, diagrams: [], paper: { title: 'Equations from JPEG only' } };
}

export const hostileTitle = '#import "evil.typ": *';
async function everyKind() {
  const figures = [
    { jpeg: await solidJpeg(1600, 900), page: 3, label: 'Figure 3', caption: 'Figure 3: qualitative comparison.' },
    { jpeg: await solidJpeg(1600, 1000, { color: '#f1ece0' }), page: 6, label: 'Figure 5', caption: 'Figure 5: samples next to the table.' },
    { jpeg: await solidJpeg(1200, 900, { color: '#e3f0e6' }), page: null, label: 'Figure 7', caption: 'Figure 7: a figure whose page was not recorded.' },
  ];
  const small = { context: 'ImageNet 256x256, Base models', columns: ['Method', 'gFID', 'IS'], rows: [{ cells: ['UNITE', '2.23', '282.1'] }, { cells: ['DSD', '2.41', '270.5'] }, { cells: ['Ours', '2.08', '314.4'], self: true }] };
  const wide = { context: 'Five metrics on two datasets', columns: ['Method', 'PSNR on RealSR (higher better)', 'SSIM on RealSR (higher better)', 'LPIPS on DRealSR (lower better)', 'NIQE on DRealSR (lower better)'],
    rows: [{ cells: ['StableSR with forty denoising steps', '24.70', '0.7085', '0.3018', '5.91'] }, { cells: ['DiffBIR with fifty denoising steps', '24.75', '0.6567', '0.3636', '5.53'] }, { cells: ['TEASR one-step (ours)', '24.83', '0.7198', '0.2542', '5.43'], self: true }] };
  const ablation = { context: 'Ablation on RealSR, one-step sampling', columns: ['Variant', 'PSNR (higher better)', 'LPIPS (lower better)'], rows: [{ cells: ['Without DTC', '23.93', '0.2917'] }, { cells: ['With DTC', '25.52', '0.2235'] }, { cells: ['DTC + TAR', '24.83', '0.2542'], self: true }] };
  const plan = [
    { kind: 'cover', title: hostileTitle, bullets: ['A cover without identity shows its points.', 'Typst syntax in any text stays literal: $x$ *y* #let z = 1'] },
    slide('contributions', 'Overview', 'Three contributions', { items: [{ name: 'Shared backbone', role: 'One network encodes, generates and decodes.' }, { name: 'Aligned sequences', role: 'Pixels and latents share positions.' }, { name: '', role: 'A training recipe without adversarial losses.' }] }),
    slide('contributions', 'Overview', 'Four contributions in a grid', { items: ['Encoder', 'Generator', 'Decoder', 'Recipe'].map(name => ({ name, role: `The ${name.toLowerCase()} shares every weight with the other parts.` })) }),
    slide('novelty', 'Motivation', 'What earlier work leaves open', { prior: [{ name: 'Usual approach', does: 'Trains a separate autoencoder first.', gap: 'Its latent is frozen before generation starts.' }], thisPaper: 'Trains one network for all three jobs at once.' }),
    slide('text', 'Motivation', 'Three numbered points', { bullets: ['The first point explains the setting in one sentence.', 'The second point names the difficulty.', 'The third point states the goal.'] }),
    slide('text', 'Method', 'Four steps joined by arrows', { layout: 'steps', takeaway: 'Each step feeds the next.', bullets: ['Encode the image.', 'Add noise.', 'Denoise with the shared network.', 'Decode to pixels.'] }),
    slide('text', 'Motivation', 'Challenge and goal', { layout: 'comparison', bullets: ['Challenge: restoration must recover missing detail.', 'Goal: preserve the structure of the original input.', 'Before: three separate networks.', 'After: one shared network.'] }),
    slide('figure', 'Evidence', 'A figure without a page number', { figureIndex: 2, bullets: ['The source line leaves the page out when the paper page is unknown.'] }),
    slide('figure', 'Evidence', 'What the comparison shows', { role: 'headline-figure', figureIndex: 0, context: 'RealSR, 4x upscaling', bullets: ['Look at the fur texture: ours keeps the strands separate.'] }),
    slide('diagram', 'Method', 'A drawn diagram', { diagramIndex: 0, bullets: ['Read it from left to right.'] }),
    slide('equation', 'Method', 'An equation with symbols', { equationIndex: 0, equationView: 'symbols', takeaway: 'The latent is a mix of data and noise.', bullets: ['Unused here.'] }),
    slide('equation', 'Method', 'An equation walked through', { equationIndex: 0, equationView: 'walkthrough', bullets: ['Sample t uniformly.', 'Mix data and noise.'] }),
    slide('results', 'Evidence', 'The headline comparison beside its figure', { role: 'headline', evidenceLayout: 'combined', figureIndex: 1, figureNote: 'Compare the samples row by row.', bullets: ['Ours has the lowest gFID and the highest IS.'], table: small }),
    slide('results', 'Evidence', 'A combined table too wide for its figure', { role: 'headline', evidenceLayout: 'combined', figureIndex: 1, figureNote: 'Samples.', bullets: ['TEASR has the best value in every column.'], table: wide }),
    slide('results', 'Evidence', 'Ablation of the two components', { role: 'ablation', bullets: ['Adding DTC raises PSNR; TAR trades some PSNR for LPIPS.'], table: ablation }),
    slide('results', 'Evidence', 'A plain results table', { role: '', bullets: ['Values as reported in the paper.'], table: small }),
  ];
  return { plan, figures, equations: await equationSet(), diagrams: [await solidJpeg(1600, 600, { color: '#eef3fb' })], paper: { title: hostileTitle } };
}

export async function typstFixtures() {
  const cases = { unified, 'cjk-long': cjkLong, 'table-wide': tableWide, 'table-long': tableLong,
    'figure-wide': () => figureShape(2000, 400, 'Figure 8'), 'figure-tall': () => figureShape(600, 1800, 'Figure 9'),
    'sparse-text': sparseText, 'equation-jpeg-only': equationJpegOnly, 'every-kind': everyKind };
  const fixtures = {};
  for (const [name, build] of Object.entries(cases)) fixtures[name] = await build();
  const token = 'W'.repeat(40);
  const table = { columns: Array.from({ length: 4 }, (_, i) => ('Metric ' + i + ' with a long heading for this test')), rows: [{ cells: [token, '1', '2', '3'], self: true }] };
  fixtures.tokens = { plan: [{ kind: 'cover', title: 'Long names', bullets: [] },
    slide('results', 'Evidence', 'Table', { table }),
    slide('contributions', 'Overview', 'Names', { items: [token, 'Method B', 'Method C'].map(name => ({ name, role: 'A method.' })) }),
    slide('text', 'Method', 'Long identifier in a step', { layout: 'steps', bullets: [token, 'Estimate', 'Refine', 'Finish'] })] };
  return fixtures;
}
export { cjkTitle, cjkTakeaway };
