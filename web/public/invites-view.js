// Admin → Users → Invites: single-use sign-up links. A link is shown once, when it is created.
const el = (tag, text = "", cls = "") => { const node = document.createElement(tag); node.textContent = text; node.className = cls; return node; };
const button = (text, action, cls = "button ghost") => { const node = el("button", text, cls); node.type = "button"; node.onclick = action; return node; };
export const INVITE_ROLE_LABELS = { user: "User", "user-pro": "User Pro", editor: "Editor", "editor-pro": "Editor Pro", visitor: "Visitor" };
const STATE_LABELS = { open: "Open", used: "Used", expired: "Expired", revoked: "Revoked" };
const day = (value) => new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });

export function inviteLink(origin, token) {
  return `${origin}/#invite=${encodeURIComponent(token)}`;
}

// Invite tokens travel in the URL fragment, so they never reach server logs or referrers.
export function inviteFromHash(hash) {
  const match = /^#invite=([A-Za-z0-9_-]{48})$/.exec(String(hash ?? ""));
  return match ? match[1] : "";
}

export function createInvitesView({ host, api, toast }) {
  let created = null;
  let version = 0;

  function form() {
    const wrapper = el("form", "", "invite-create");
    const role = el("select");
    role.name = "role";
    role.setAttribute("aria-label", "Role for the new account");
    for (const [value, label] of Object.entries(INVITE_ROLE_LABELS)) role.append(new Option(label, value));
    const note = el("input");
    note.name = "note";
    note.maxLength = 120;
    note.placeholder = "Who is it for? (optional, only Admin sees this)";
    note.setAttribute("aria-label", "Invite note");
    const submit = el("button", "Create invite link", "button primary");
    submit.type = "submit";
    wrapper.append(role, note, submit);
    wrapper.addEventListener("submit", async (event) => {
      event.preventDefault();
      submit.disabled = true;
      try {
        created = await api("/api/admin/invites", { method: "POST", body: { role: role.value, note: note.value } });
        note.value = "";
        await load();
      } catch (error) { toast(error.message, true); }
      finally { submit.disabled = false; }
    });
    return wrapper;
  }

  function createdPanel() {
    const link = inviteLink(location.origin, created.token);
    const panel = el("section", "", "invite-created");
    panel.setAttribute("aria-label", "New invite link");
    const field = el("input");
    field.readOnly = true;
    field.value = link;
    field.setAttribute("aria-label", "Invite link");
    const copy = button("Copy link", async () => {
      try { await navigator.clipboard.writeText(link); copy.textContent = "Copied"; }
      catch { field.select(); copy.textContent = "Press Ctrl+C to copy"; }
    }, "button primary");
    panel.append(
      el("strong", `Invite for a new ${INVITE_ROLE_LABELS[created.record.role]}`),
      el("p", `Send this link privately. It works once and expires on ${day(created.record.expiresAt)}. It will not be shown again.`, "muted"),
      el("div", "", "invite-link-row"),
    );
    panel.lastChild.append(field, copy, button("Done", () => { created = null; void load(); }));
    return panel;
  }

  function row(invite) {
    const item = el("li", "", `invite-row is-${invite.state}`);
    const copy = el("div", "", "invite-row-copy");
    const detail = invite.state === "used" ? `used by @${invite.usedBy}` : invite.state === "open" ? `expires ${day(invite.expiresAt)}` : `created ${day(invite.createdAt)}`;
    copy.append(
      el("strong", `${INVITE_ROLE_LABELS[invite.role]}${invite.note ? ` · ${invite.note}` : ""}`),
      el("span", `${STATE_LABELS[invite.state]} · ${detail}`, "muted"),
    );
    item.append(copy);
    if (invite.state === "open") {
      const revoke = button("Revoke", async () => {
        if (!window.confirm("Revoke this invite link? Anyone holding it will no longer be able to sign up.")) return;
        revoke.disabled = true;
        try { await api(`/api/admin/invites/${invite.id}`, { method: "DELETE" }); toast("Invite revoked"); await load(); }
        catch (error) { toast(error.message, true); revoke.disabled = false; }
      }, "button ghost");
      item.append(revoke);
    }
    return item;
  }

  async function load() {
    const current = ++version;
    try {
      const { invites } = await api("/api/admin/invites");
      if (current !== version) return;
      const open = invites.filter((invite) => invite.state === "open").length;
      const list = el("ul", "", "invite-list");
      list.append(...invites.slice(0, 20).map(row));
      host.replaceChildren(
        form(),
        ...(created ? [createdPanel()] : []),
        el("p", invites.length ? `${open} open invite${open === 1 ? "" : "s"}` : "No invites yet.", "muted"),
        ...(invites.length ? [list] : []),
      );
    } catch (error) {
      if (current === version) host.replaceChildren(el("p", error.message, "form-error"), button("Retry loading invites", load));
    }
  }

  return { load, reset() { version++; created = null; host.replaceChildren(); } };
}
