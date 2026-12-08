// Interactive tour of LitraLib's research flow. Everything here is simulated in the page;
// the papers, passages and people are fictional.
(() => {
  const root = document.getElementById("tour");
  if (!root) return;
  const $ = sel => root.querySelector(sel);
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; };

  const PAPER = { title: "When Do Retrieval-Augmented Models Hallucinate?", meta: "Priya Nair, Tomás Ruiz · NeurIPS 2025" };
  const QUESTION = "Does retrieval stop a model from making unsupported claims?";
  const PASSAGES = [
    { id: "p4", text: "When the retrieved passage is relevant, unsupported claims fall from 12% to 4% of answers.", src: "Nair & Ruiz 2025 · p. 4", stance: "supports",
      note: "Strong effect, but only measured on relevant passages." },
    { id: "p7", text: "With an irrelevant passage in context, unsupported claims rise to 19%, above the no-retrieval baseline.", src: "Nair & Ruiz 2025 · p. 7", stance: "challenges",
      note: "Retrieval can make things worse when the passage is off-topic." },
    { id: "p9", text: "All experiments use English open-domain questions; we do not test specialised domains.", src: "Nair & Ruiz 2025 · p. 9", stance: "limits",
      note: "Check before applying this to medical or legal questions." },
  ];
  const STANCES = [["supports", "Supports"], ["challenges", "Challenges"], ["limits", "Limits"]];

  const state = { step: 0, added: false, asked: false, found: false, kept: [], assessed: {}, answered: false };

  const STEPS = [
    { title: "Add a paper", body: "Paste a title, DOI, arXiv ID or link, then choose <b>Add paper</b>. LitraLib fills in the metadata.",
      why: "The browser extension does the same from any paper page.", target: "#t-add", done: () => state.added, act: () => addPaper() },
    { title: "Ask a question", body: "Choose <b>Research</b> on the paper. A private research canvas opens with your question on it.",
      why: "Start from a question, an idea or an observation. The canvas is yours; others don't see it.", target: "#t-research", done: () => state.asked, act: () => ask() },
    { title: "Find related evidence", body: "Choose <b>Find related evidence</b>. Matching passages from your library appear in a separate <b>Candidates</b> panel.",
      why: "Candidates never land on your canvas by themselves, so the map only holds what you chose.", target: "#t-find", done: () => state.found, act: () => find() },
    { title: "Keep what matters", body: "Choose <b>Keep as evidence</b> on one or more passages. Each one joins the canvas as <b>Unresolved</b>.",
      why: "The quote is stored with its source and page, so you can always go back to the original.", target: ".cand:not(.kept) .keep", done: () => state.kept.length > 0, act: () => keep(PASSAGES.find(p => !state.kept.includes(p.id)).id) },
    { title: "Record your judgment", body: "Mark each kept passage as <b>Supports</b>, <b>Challenges</b> or <b>Limits</b>. Your note is stored apart from the quote.",
      why: "Original text, AI summaries and your interpretation always stay distinguishable.", target: ".node.evidence:not(.assessed) .assess .mini", done: () => Object.keys(state.assessed).length > 0,
      act: () => { const id = state.kept.find(k => !state.assessed[k]); assess(id, PASSAGES.find(p => p.id === id).stance); } },
    { title: "Write the answer", body: "Choose <b>Draft answer</b> to write an answer that cites your evidence, then <b>Export brief</b> for a source-linked Markdown summary.",
      why: "Months later, every claim still leads back to the passage behind it.", target: "#t-answer", done: () => state.answered, act: () => answer() },
  ];

  // ---------- actions ----------
  function addPaper() {
    if (state.added) return;
    state.added = true;
    $("#t-input").value = "arXiv:2511.04217";
    const card = el("div", "paper new", `<b>${PAPER.title}</b><small>${PAPER.meta}</small>`);
    const btn = el("button", "mini primary", "Research"); btn.id = "t-research"; btn.type = "button";
    btn.addEventListener("click", ask); card.append(btn);
    $(".lib-list").prepend(card);
    $("#t-add").disabled = true;
    advance();
  }
  function ask() {
    if (!state.added || state.asked) return;
    state.asked = true;
    $(".canvas-empty").remove();
    $(".canvas-head").style.display = "flex";
    const q = el("div", "node question", `<div class="kind">Question</div><div>${QUESTION}</div>`);
    $(".nodes").append(q);
    $("#t-research").disabled = true;
    advance();
  }
  function find() {
    if (!state.asked || state.found) return;
    state.found = true;
    $(".app-body").classList.add("with-panel");
    const list = $(".cand-list");
    PASSAGES.forEach(p => {
      const c = el("div", "cand", `<q>${p.text}</q><div class="src">${p.src}</div>`);
      c.dataset.id = p.id;
      const b = el("button", "mini keep", "Keep as evidence"); b.type = "button";
      b.addEventListener("click", () => keep(p.id));
      c.append(b); list.append(c);
    });
    $("#t-count").textContent = PASSAGES.length;
    $("#t-find").disabled = true;
    advance();
  }
  function keep(id) {
    if (state.kept.includes(id)) return;
    state.kept.push(id);
    const p = PASSAGES.find(x => x.id === id);
    const cand = root.querySelector(`.cand[data-id="${id}"]`);
    cand.classList.add("kept"); const kb = cand.querySelector(".keep"); kb.disabled = true; kb.textContent = "Kept";
    const n = el("div", "node evidence", `<div class="kind">Evidence <span class="badge">Unresolved</span></div><q>${p.text}</q><div class="src">${p.src}</div>`);
    n.dataset.id = id;
    const row = el("div", "assess");
    STANCES.forEach(([key, label]) => {
      const b = el("button", "mini", label); b.type = "button"; b.setAttribute("aria-pressed", "false");
      b.addEventListener("click", () => assess(id, key));
      row.append(b);
    });
    n.append(row);
    const answerNode = $(".node.answer");
    answerNode ? $(".nodes").insertBefore(n, answerNode) : $(".nodes").append(n);
    if (state.step === 3) advance(); else render();
  }
  function assess(id, stance) {
    state.assessed[id] = stance;
    const p = PASSAGES.find(x => x.id === id);
    const n = root.querySelector(`.node.evidence[data-id="${id}"]`);
    n.classList.add("assessed");
    const badge = n.querySelector(".badge");
    badge.className = "badge " + stance; badge.textContent = STANCES.find(s => s[0] === stance)[1];
    n.querySelectorAll(".assess .mini").forEach(b => b.setAttribute("aria-pressed", String(b.textContent.toLowerCase() === stance)));
    if (!n.querySelector(".note")) n.append(el("div", "note", `<b>Your note:</b> ${p.note}`));
    if (state.answered) updateAnswer();
    if (state.step === 4) advance(); else render();
  }
  function citedText() {
    const order = state.kept.filter(id => state.assessed[id]);
    const refs = stance => order.filter(id => state.assessed[id] === stance).map(id => `<span class="cite">[${order.indexOf(id) + 1}]</span>`).join("");
    const S = refs("supports") && "retrieval cuts unsupported claims when the passages are relevant" + refs("supports");
    const C = refs("challenges") && "an off-topic passage can make unsupported claims more common" + refs("challenges");
    const L = refs("limits") && "the evidence covers only English open-domain questions" + refs("limits");
    let s = S && C ? `${S}, but ${C}` : (S || C);
    if (L) s = s ? `${s}; ${L}` : L;
    if (!s) return { html: "Not enough assessed evidence yet.", order };
    return { html: s.charAt(0).toUpperCase() + s.slice(1) + ".", order };
  }
  function updateAnswer() {
    const a = $(".node.answer .answer-text"); if (a) a.innerHTML = citedText().html;
  }
  function answer() {
    if (!Object.keys(state.assessed).length || state.answered) return;
    state.answered = true;
    const n = el("div", "node answer", `<div class="kind">Answer</div><div class="answer-text"></div>`);
    const exp = el("button", "mini primary", "Export brief"); exp.type = "button"; exp.id = "t-export"; exp.style.marginTop = "8px";
    exp.addEventListener("click", openBrief);
    n.append(exp);
    $(".nodes").append(n);
    updateAnswer();
    $("#t-answer").disabled = true;
    advance();
  }
  function openBrief() {
    const { html, order } = citedText();
    const plain = html.replace(/<span class="cite">(\[\d+\])<\/span>/g, " $1");
    const lines = [`# ${QUESTION}`, "", `**Answer.** ${plain}`, "", "## Evidence", ""];
    order.forEach((id, i) => {
      const p = PASSAGES.find(x => x.id === id);
      lines.push(`[${i + 1}] ${STANCES.find(s => s[0] === state.assessed[id])[1]} · ${PAPER.title} (${p.src.replace("Nair & Ruiz 2025 · ", "")})`, `> ${p.text}`, `Note: ${p.note}`, "");
    });
    lines.push("## Next check", "", "Test the effect on questions from a specialised domain.");
    document.querySelector("#t-brief pre").textContent = lines.join("\n");
    document.querySelector("#t-brief").classList.add("open");
    document.querySelector("#t-brief .close").focus();
  }

  // ---------- guide ----------
  function advance() { if (state.step < STEPS.length - 1) state.step++; render(); }
  function render() {
    const s = STEPS[state.step];
    $(".tour-count").textContent = `Step ${state.step + 1} of ${STEPS.length}`;
    $(".tour-guide h3").textContent = s.title;
    $(".tour-body").innerHTML = s.body;
    $(".why").textContent = s.why;
    root.querySelectorAll(".tour-progress span").forEach((b, i) => b.classList.toggle("done", i < state.step || (i === state.step && s.done())));
    root.querySelectorAll(".hint").forEach(n => n.classList.remove("hint"));
    const allDone = state.step === STEPS.length - 1 && s.done();
    if (!allDone) { const t = root.querySelector(s.target); if (t && !t.disabled) t.classList.add("hint"); }
    $("#t-do").disabled = s.done();
    $("#t-back").disabled = state.step === 0;
    $(".tour-done").style.display = allDone ? "block" : "none";
    if (allDone) { const e = $("#t-export"); if (e) e.classList.add("hint"); }
  }

  $("#t-add").addEventListener("click", addPaper);
  $("#t-input").addEventListener("keydown", e => { if (e.key === "Enter") addPaper(); });
  $("#t-find").addEventListener("click", find);
  $("#t-answer").addEventListener("click", answer);
  $("#t-do").addEventListener("click", () => STEPS[state.step].act());
  $("#t-back").addEventListener("click", () => { if (state.step > 0) { state.step--; render(); } });
  $("#t-restart").addEventListener("click", () => { location.hash = "try"; location.reload(); });
  document.querySelector("#t-brief .close").addEventListener("click", () => document.querySelector("#t-brief").classList.remove("open"));
  document.querySelector("#t-brief").addEventListener("click", e => { if (e.target.id === "t-brief") document.querySelector("#t-brief").classList.remove("open"); });
  document.addEventListener("keydown", e => { if (e.key === "Escape") document.querySelector("#t-brief").classList.remove("open"); });
  render();
})();
