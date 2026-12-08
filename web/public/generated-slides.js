export function generatedSlidesSection({ paper, api, canGenerate, read, notify, onUsage, onAvailable, modelChoice = () => undefined }) {
  const el = (tag, className = '', text) => { const node = document.createElement(tag); node.className = className; if (text !== undefined) node.textContent = text; return node; };
  const section = el('details', 'pi-summary-section generated-slides-section');
  section.append(el('summary', '', 'Slides generator · Pi'));
  section.append(el('p', 'muted', 'A short research presentation: first what the paper adds, how it differs from named earlier work and how it compares, then the method, original figures, equations and limits. Presenter notes explain the details separately. Cover + up to 15 content slides. Uses the model selected above or in Settings → LLM service. Generation uses your weekly AI allowance. Uploaded slides stay separate.'));
  const status = el('p', 'assistant-status', 'Loading generated slides…'); status.setAttribute('role', 'status');
  const controls = el('div', 'generated-slides-controls');
  const create = el('button', 'button ghost', 'Generate PDF'); create.type = 'button'; create.disabled = true;
  const open = el('button', 'button ghost', 'Read generated slides'); open.type = 'button'; open.hidden = true;
  const download = el('a', 'button ghost', 'Download PDF'); download.href = `/api/papers/${paper.id}/generated-slides/pdf`; download.download = 'generated-slides.pdf'; download.hidden = true;
  const cancel = el('button', 'button ghost', 'Cancel'); cancel.type = 'button'; cancel.hidden = true;
  const evidence = el('details', 'generated-slides-evidence'); evidence.append(el('summary', '', 'Original figure sources'));
  const sources = el('ol'); evidence.append(sources); evidence.hidden = true;
  const notes = el('details', 'generated-slides-notes'); notes.append(el('summary', '', 'Presenter notes'));
  const notesContent = el('div');
  const saveNotes = el('button', 'button ghost', 'Download notes'); saveNotes.type = 'button';
  notes.append(saveNotes, notesContent); notes.hidden = true;
  if (canGenerate) controls.append(create, cancel);
  controls.append(open, download); section.append(status, controls, notes, evidence);
  let data, busy = false, jobId = '', polling = false;
  const draw = value => {
    data = value;
    const manifest = data.slides;
    onAvailable?.(data.available ? manifest : null);
    create.textContent = manifest ? 'Regenerate PDF' : 'Generate PDF';
    create.disabled = busy || data.requiresInsights || data.insightsStale;
    download.hidden = !data.available;
    // When the host shows the deck itself (the paper details' Slides control), reading has one home there.
    open.hidden = !data.available || Boolean(onAvailable);
    open.disabled = busy;
    cancel.hidden = !busy;
    evidence.hidden = !manifest;
    sources.replaceChildren(...(manifest?.figures || []).map(figure => el('li', '', `${figure.label} · Paper page ${figure.page}: ${figure.caption}`)));
    notes.hidden = !manifest?.presenterNotes?.length;
    notesContent.replaceChildren(...(manifest?.presenterNotes || []).map(item => {
      const entry = el('details', 'pi-summary-section');
      entry.append(el('summary', '', `${item.slide}. ${item.title}`), el('p', '', item.notes));
      return entry;
    }));
    status.textContent = manifest ? `${manifest.contentSlides} content slides + cover · ${new Date(manifest.createdAt).toLocaleString()}${manifest.model ? ' · ' + manifest.model : ''}${manifest.templateUpdateAvailable ? ' · Regenerate to apply the improved presentation template.' : ''}${manifest.stale ? ' · Outdated: paper or insights changed.' : ''}${data.available ? '' : ' · PDF missing; regenerate after restoring a metadata-only backup.'}` : data.requiresInsights ? 'Generate Paper insights first, then create a slide brief here.' : data.insightsStale ? 'Regenerate outdated Paper insights before creating a slide brief.' : 'Ready to build a brief. The original paper must contain readable figure captions.';
  };
  saveNotes.addEventListener('click', () => {
    const text = [`# ${paper.title}`, '', 'LitraLib generated presenter notes — verify against the original paper.', '', ...(data?.slides?.presenterNotes || []).flatMap(item => [`## ${item.slide}. ${item.title}`, '', item.notes, ''])].join('\n');
    const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
    const link = el('a'); link.href = url; link.download = 'presenter-notes.md'; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  async function monitor(initial) {
    if (polling) return; polling = true; busy = true;
    let job = initial; jobId = job.id;
    create.disabled = open.disabled = true; cancel.hidden = false;
    try {
      while (['queued', 'running'].includes(job.status)) {
        status.textContent = job.status === 'queued' ? 'Queued for slides generation…' : `${job.stage || 'Building slides'}…`;
        await new Promise(resolve => setTimeout(resolve, 1200));
        if (!section.isConnected) return;
        job = await api(`/api/slides/jobs/${jobId}`);
      }
      if (job.status === 'failed') throw new Error(job.error || 'Slides generation failed.');
      await load();
      if (job.status === 'cancelled') status.textContent = 'Slides generation cancelled. Existing slides were kept.';
      else notify('Generated slide PDF is ready.');
    } catch (error) { status.textContent = error.message; notify(error.message, true); }
    finally { busy = false; polling = false; jobId = ''; cancel.hidden = true; create.disabled = Boolean(data?.requiresInsights || data?.insightsStale); open.disabled = false; await onUsage?.().catch(() => {}); }
  }
  async function load() {
    const value = await api(`/api/papers/${paper.id}/generated-slides`);
    if (!section.isConnected) return;
    draw(value);
    if (value.job && !polling) void monitor(value.job);
  }
  create.addEventListener('click', async () => {
    if (busy) return;
    create.disabled = true; status.textContent = 'Queuing slides generation…';
    try { const selected = modelChoice(); const job = await api(`/api/papers/${paper.id}/generated-slides`, { method: 'POST', body: selected && selected !== 'default' ? {modelChoice:selected} : {} }); await onUsage?.().catch(() => {}); await monitor(job); }
    catch (error) { status.textContent = error.message; notify(error.message, true); create.disabled = Boolean(data?.requiresInsights || data?.insightsStale); }
  });
  cancel.addEventListener('click', async () => { if (jobId) { try { await api(`/api/slides/jobs/${jobId}`, { method: 'DELETE' }); } catch (error) { notify(error.message, true); } } });
  open.addEventListener('click', () => { if (data?.slides && data.available) read({ ...paper, generatedSlides: data.slides }, 'generated-slides'); });
  section.addEventListener('toggle', () => { if (section.open && !busy) load().catch(error => { status.textContent = error.message; }); });
  section.addEventListener('refresh-slides', () => { if (!busy) load().catch(error => { status.textContent = error.message; }); });
  queueMicrotask(() => { if (section.isConnected) load().catch(error => { status.textContent = error.message; }); });
  return section;
}
