export function projectPicker(form, { api, save }) {
  const projectSelect = form.elements.namedItem("project");
  const topicSelect = form.elements.namedItem("topic");
  const status = form.querySelector("[data-project-message]");
  const newProject = form.querySelector("[data-new-project]");
  const submit = form.querySelector('[type="submit"]');
  let generation = 0;

  async function populateTopics() {
    const id = projectSelect.value;
    const sequence = ++generation;
    submit.disabled = true;
    topicSelect.replaceChildren();
    if (!id) return;
    const project = await api(`/api/projects/${encodeURIComponent(id)}`);
    if (sequence !== generation) return;
    const topics = new Map(project.topics.map(topic => [topic.id, topic]));
    topicSelect.replaceChildren(...project.topics.map(topic => {
      const labels = [];
      for (let item = topic; item; item = topics.get(item.parentId)) labels.unshift(item.title);
      return new Option(labels.join(" / "), topic.id);
    }));
    submit.disabled = !project.topics.length;
  }

  projectSelect.addEventListener("change", () => void populateTopics().catch(error => { status.textContent = error.message; }));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (!projectSelect.value || !topicSelect.value) return;
    submit.disabled = true;
    status.textContent = "";
    try {
      await save(projectSelect.value, topicSelect.value);
      status.textContent = "Saved to the research topic.";
    } catch (error) { status.textContent = error.message; }
    finally { submit.disabled = false; }
  });
  return async function load() {
    const sequence = ++generation;
    status.textContent = "Loading research topics…";
    submit.disabled = true;
    newProject.hidden = true;
    projectSelect.replaceChildren();
    topicSelect.replaceChildren();
    try {
      const projects = await api("/api/projects");
      if (sequence !== generation) return;
      projectSelect.replaceChildren(...projects.map(item => new Option(item.title, item.id)));
      newProject.hidden = Boolean(projects.length);
      status.textContent = projects.length ? "" : "Create a research topic to choose a destination.";
      await populateTopics();
    } catch (error) { status.textContent = error.message; }
  };
}
