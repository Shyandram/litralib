// Writer templates (Admin): the bundled venue kits (read-only, with their license) and the zips the Admin uploads.
// An upload starts hidden; the Admin names it, picks its main document and compiler, then offers it to writers.
// Text is set, never HTML.
const el = (tag, text = '', cls = '') => { const node = document.createElement(tag); node.textContent = text; node.className = cls; return node; };
const field = (text, input) => { const label = el('label', text); label.append(input); return label; };
const COMPILERS = [['pdflatex', 'pdfLaTeX'], ['xelatex', 'XeLaTeX'], ['lualatex', 'LuaLaTeX'], ['latex', 'LaTeX']];
const size = (bytes) => bytes >= 1024 * 1024 ? (bytes / 1024 / 1024).toFixed(1) + ' MB' : Math.max(1, Math.round(bytes / 1024)) + ' KB';

export function createWriterTemplatesSettings({ host, api, isAdmin }) {
  let version = 0;
  async function load(message = '') {
    const current = ++version;
    if (!isAdmin()) { host.replaceChildren(); return; }
    if (!host.childElementCount) host.replaceChildren(el('p', 'Loading Writer templates…', 'muted'));
    try { const data = await api('/api/admin/writer-templates'); if (current === version) draw(data.templates, message); }
    catch (error) { if (current === version) host.replaceChildren(el('p', error.message, 'form-error')); }
  }
  function uploadForm(status) {
    const form = el('form', '', 'settings-form writer-templates-upload');
    form.setAttribute('aria-label', 'Upload a Writer template');
    const file = el('input'); file.type = 'file'; file.accept = '.zip,application/zip'; file.name = 'zip';
    const button = el('button', 'Upload', 'button'); button.type = 'submit';
    form.append(field('Template zip (up to 50 MB)', file), button);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      const chosen = file.files?.[0];
      if (!chosen) { status.textContent = 'Choose a .zip file.'; return; }
      if (chosen.size > 50 * 1024 * 1024) { status.textContent = 'A template zip may be at most 50 MB.'; return; }
      status.textContent = 'Uploading…'; button.disabled = true;
      try {
        await api('/api/admin/writer-templates?name=' + encodeURIComponent(chosen.name), { method: 'POST', body: chosen, headers: { 'Content-Type': 'application/zip' } });
        await load('Uploaded. Hidden until you choose Offer to writers.');
      } catch (error) { status.textContent = error.message; button.disabled = false; }
    });
    return form;
  }
  function kitRow(template) {
    const row = el('li', '', 'writer-template writer-template-kit');
    row.append(el('strong', template.name), el('span', [template.venue, template.version].filter(Boolean).join(' · '), 'muted'));
    if (template.description) row.append(el('p', template.description, 'muted'));
    const license = el('a', 'License: ' + (template.license?.name || 'see source')); license.href = template.license?.url || '#'; license.target = '_blank'; license.rel = 'noopener noreferrer';
    row.append(license, el('span', 'Bundled with LitraLib · ' + size(template.size), 'muted'));
    return row;
  }
  function uploadRow(template, status) {
    const row = el('li', '', 'writer-template');
    const form = el('form', '', 'settings-form');
    form.setAttribute('aria-label', 'Template ' + template.name);
    const name = el('input'); name.maxLength = 120; name.value = template.name; name.required = true;
    const description = el('textarea'); description.maxLength = 500; description.rows = 2; description.value = template.description || '';
    const main = el('select');
    if (!template.main) main.append(new Option('Choose the main document', ''));
    for (const path of template.texFiles || []) main.append(new Option(path, path));
    main.value = template.main || '';
    const compiler = el('select');
    for (const [value, label] of COMPILERS) compiler.append(new Option(label, value));
    compiler.value = template.compiler;
    const offer = el('input'); offer.type = 'checkbox'; offer.checked = !template.hidden;
    const offerLabel = el('label', '', 'switch-label'); offerLabel.append(offer, el('span', 'Offer to writers'));
    const save = el('button', 'Save', 'button'); save.type = 'submit';
    const remove = el('button', 'Delete', 'button ghost danger'); remove.type = 'button';
    form.append(field('Name', name), field('Description', description), field('Main document', main), field('Compiler', compiler), offerLabel,
      el('p', size(template.size) + (template.hidden ? ' · hidden from writers' : ' · offered to writers'), 'muted'), save, remove);
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (offer.checked && !main.value) { status.textContent = 'Choose the main document before offering it.'; return; }
      status.textContent = 'Saving…';
      try {
        await api('/api/admin/writer-templates/' + template.id, { method: 'PATCH', body: { name: name.value, description: description.value, ...(main.value ? { main: main.value } : {}), compiler: compiler.value, hidden: !offer.checked } });
        await load('Saved.');
      } catch (error) { status.textContent = error.message; }
    });
    remove.addEventListener('click', async () => {
      if (!confirm('Delete the template “' + template.name + '”? Projects already made from it stay as they are.')) return;
      status.textContent = 'Deleting…';
      try { await api('/api/admin/writer-templates/' + template.id, { method: 'DELETE' }); await load('Deleted.'); }
      catch (error) { status.textContent = error.message; }
    });
    row.append(form);
    return row;
  }
  function draw(templates, message) {
    const status = el('p', message, 'muted'); status.setAttribute('role', 'status');
    const kits = templates.filter((item) => item.kind === 'kit'), uploads = templates.filter((item) => item.kind === 'admin');
    const kitList = el('ul', '', 'writer-template-list'); kitList.append(...kits.map(kitRow));
    const uploadList = el('ul', '', 'writer-template-list'); uploadList.append(...uploads.map((item) => uploadRow(item, status)));
    host.replaceChildren(
      el('h4', 'Uploaded templates'), uploadForm(status), status,
      uploads.length ? uploadList : el('p', 'No uploaded templates yet. Upload a venue’s official author kit as a .zip.', 'muted'),
      el('h4', 'Venue kits bundled with LitraLib'),
      kits.length ? kitList : el('p', 'No venue kits are bundled. Upload the kits you need above.', 'muted'),
    );
  }
  return { load };
}
