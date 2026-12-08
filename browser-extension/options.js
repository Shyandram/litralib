import { DEFAULT_SERVER, normalizedServerUrl } from "./server-settings.js";
const form = document.querySelector("#options-form");
const input = document.querySelector("#server-url");
const status = document.querySelector("#status");

chrome.storage.sync.get({ serverUrl: DEFAULT_SERVER }).then(({ serverUrl }) => { input.value = serverUrl; })
  .catch(() => { status.textContent = "Could not load settings. Reopen this page to try again."; });

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  status.textContent = "";
  const submit = form.querySelector('button[type="submit"]');
  submit.disabled = true;
  try {
    const serverUrl = normalizedServerUrl(input.value);
    await chrome.storage.sync.set({ serverUrl });
    input.value = serverUrl;
    status.textContent = `Saved. Papers will open at ${serverUrl}.`;
  } catch (error) {
    status.textContent = error.message;
  } finally {
    submit.disabled = false;
  }
});
