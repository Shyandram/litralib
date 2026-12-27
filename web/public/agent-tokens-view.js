// Settings → Agent access: personal read-only tokens for the person's own AI tools.
const el = (tag, text = '', cls = '') => { const node = document.createElement(tag); node.textContent = text; node.className = cls; return node; };
const button = (text, action, cls = 'button ghost') => { const node = el('button', text, cls); node.type = 'button'; node.onclick = action; return node; };
const scopeLabels = { 'publisher:read': 'Read publisher full text (requires Read library)', 'library:read': 'Read library (search, papers, evidence)', 'research:read': 'Read my research maps', propose: 'Suggest changes to my research maps (you review each one)' };
const when = (value) => (value ? new Date(value).toLocaleString() : 'Never');

export function createAgentTokensView({ host, api, isAdmin }) {
  let version = 0, showAll = false, created = null, loaded = false;
  function reset() { version++; created = null; showAll = false; loaded = false; host.replaceChildren(); }
  async function load() {
    const current = ++version;
    loaded = true;
    host.replaceChildren(el('p', 'Loading agent access…', 'muted'));
    try {
      const [tokens, activity] = await Promise.all([api('/api/settings/agent-tokens'), api('/api/settings/agent-activity' + (showAll ? '?all=1' : ''))]);
      if (current === version) draw(tokens, activity.entries);
    } catch (error) {
      if (current === version) host.replaceChildren(el('p', error.message, 'form-error'), button('Retry loading agent access', load));
    }
  }
  // The command reads the token from an environment variable so the secret never lands in shell history.
  function configSnippet() {
    const script = '/path/to/paperlib/web/mcp/litralib-mcp.mjs';
    return `export LITRALIB_TOKEN='<paste the token>'\nclaude mcp add litralib -e LITRALIB_URL=${location.origin} -e LITRALIB_TOKEN="$LITRALIB_TOKEN" -- node ${script}`;
  }
  function createdPanel() {
    const panel = el('section', '', 'agent-token-created');
    panel.setAttribute('aria-label', 'New agent token');
    const secret = el('input');
    secret.readOnly = true;
    secret.value = created.token;
    secret.setAttribute('aria-label', 'New agent token');
    const copy = button('Copy token', async () => {
      try { await navigator.clipboard.writeText(created.token); copy.textContent = 'Copied'; }
      catch { secret.select(); copy.textContent = 'Press Ctrl+C to copy'; }
    });
    const config = el('pre', configSnippet(), 'agent-token-config');
    panel.append(
      el('strong', `Token for ${created.record.name}`),
      el('p', 'Copy this token now. It will not be shown again.'),
      secret,
      copy,
      el('p', 'Example: add LitraLib to Claude Code. Set the token in your shell or a secret manager first, so it stays out of shell history. See the Agent access guide for Codex and Pi.', 'muted'),
      config,
    );
    return panel;
  }
  function form(scopes) {
    const node = el('form', '', 'settings-form agent-token-form');
    node.setAttribute('aria-label', 'Create an agent token');
    const name = el('input');
    name.maxLength = 60;
    name.required = true;
    name.placeholder = 'Claude Code on my laptop';
    const nameLabel = el('label', 'Name');
    nameLabel.append(name);
    const fieldset = el('fieldset', '', 'agent-token-scopes');
    fieldset.append(el('legend', 'Can read'));
    const boxes = scopes.filter(scope => scope !== 'publisher:read' || isAdmin()).map((scope) => {
      const box = el('input');
      box.type = 'checkbox';
      box.value = scope;
      box.checked = scope === 'library:read';
      const label = el('label', '', 'agent-token-scope');
      label.append(box, document.createTextNode(scopeLabels[scope] || scope));
      fieldset.append(label);
      return box;
    });
    const expiry = el('select');
    for (const days of [7, 30, 90, 365]) expiry.append(new Option(`${days} days`, String(days)));
    expiry.value = '30';
    const expiryLabel = el('label', 'Expires after');
    expiryLabel.append(expiry);
    const submit = el('button', 'Create token', 'button primary');
    submit.type = 'submit';
    const status = el('p', '', 'form-error');
    status.setAttribute('role', 'status');
    node.append(nameLabel, fieldset, expiryLabel, submit, status);
    node.onsubmit = async (event) => {
      event.preventDefault();
      const chosen = boxes.filter((box) => box.checked).map((box) => box.value);
      if (!chosen.length) { status.textContent = 'Choose at least one thing the token can read.'; return; }
      submit.disabled = true;
      try {
        created = await api('/api/settings/agent-tokens', { method: 'POST', body: { name: name.value, scopes: chosen, expiresInDays: Number(expiry.value) } });
        await load();
      } catch (error) {
        status.textContent = error.message;
        submit.disabled = false;
      }
    };
    return node;
  }
  function tokenList(tokens) {
    const list = el('ul', '', 'agent-token-list');
    if (!tokens.length) list.append(el('li', 'No agent tokens yet.', 'muted'));
    for (const token of tokens) {
      const item = el('li', '', 'agent-token-item');
      const stateLabel = { active: '', expired: 'Expired', invalidated: 'Stopped: your password, role or account status changed' }[token.state] || '';
      const meta = el('div', '', 'agent-token-meta');
      meta.append(
        el('strong', token.name),
        el('span', token.scopes.map((scope) => scopeLabels[scope] || scope).join(' · ')),
        el('small', `${token.prefix}… · created ${when(token.createdAt)} · ${token.state === 'expired' ? 'expired' : 'expires'} ${when(token.expiresAt)} · last used ${when(token.lastUsedAt)}`),
      );
      if (stateLabel) meta.append(el('span', stateLabel, 'agent-token-state'));
      if (token.state !== 'active') item.classList.add('agent-token-inactive');
      const revoke = button('Revoke', async () => {
        if (!confirm('Revoke this token? Tools using it stop working immediately.')) return;
        revoke.disabled = true;
        try { await api('/api/settings/agent-tokens/' + token.id, { method: 'DELETE' }); if (created?.record.id === token.id) created = null; await load(); }
        catch (error) { revoke.disabled = false; alert(error.message); }
      }, 'button danger');
      item.append(meta, revoke);
      list.append(item);
    }
    return list;
  }
  function activityTable(entries) {
    const section = el('section', '', 'agent-token-activity');
    const head = el('div', '', 'agent-token-activity-head');
    head.append(el('h4', 'Recent agent activity'));
    if (isAdmin()) {
      const toggle = button(showAll ? 'Show only mine' : 'Show all accounts', () => { showAll = !showAll; void load(); });
      head.append(toggle);
    }
    section.append(head);
    if (!entries.length) { section.append(el('p', 'No agent requests yet.', 'muted')); return section; }
    const table = el('table');
    const header = el('tr');
    for (const title of ['Time', 'Token', 'Request', 'Status']) header.append(el('th', title));
    table.append(header);
    for (const entry of entries.slice(0, 30)) {
      const row = el('tr');
      for (const value of [when(entry.at), entry.tokenName || 'Revoked token', entry.route, String(entry.status) + (entry.count > 1 ? ` ×${entry.count}` : '')]) row.append(el('td', value));
      table.append(row);
    }
    section.append(table);
    return section;
  }
  function draw({ tokens, scopes }, entries) {
    host.replaceChildren(
      ...(created ? [createdPanel()] : []),
      form(scopes),
      el('h4', 'Your tokens'),
      tokenList(tokens),
      activityTable(entries),
    );
    created = null;
  }
  return { load, reset, isLoaded: () => loaded };
}
