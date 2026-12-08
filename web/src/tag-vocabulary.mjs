import crypto from "node:crypto";

const text = (value, max) => typeof value === "string" ? value.trim().slice(0, max) : "";
export const tagDictionaryFingerprint = vocabulary => crypto.createHash("sha256").update(JSON.stringify(vocabulary.map(({ name, definition }) => ({ name, definition })))).digest("hex");
export const tagKey = value => text(value, 200).normalize("NFKC").toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
export const LEGACY_COMBINED_TAG = "Self-Supervised / Vision-Language Learning";
export const isLegacyCombinedTag = name => ["SSL/VLM", LEGACY_COMBINED_TAG].some(value => tagKey(value) === tagKey(name));

// Canonical labels describe tasks, methods or resources. Aliases identify the
// same concept; related concepts are deliberately separate dictionary entries.
const defaults = [
  ["Image Classification", "Cls", "Image classification and recognition.", ["Cls", "Classification"]],
  ["Low-Light Image Enhancement", "LLIE", "Enhancement of images captured in low light.", ["LLIE", "Low-Light Enhancement"]],
  ["Super-Resolution", "SR", "Reconstruction of higher-resolution images or video.", ["SR", "super resolution"]],
  ["Diffusion Models", "DM", "Diffusion models and diffusion-based inference or generation.", ["Diffusion", "diffusion model", "diffusion sampling"]],
  ["All-in-One Image Restoration", "AIOIR", "A single image restoration system handling multiple degradation types.", ["AIOIR", "All-in-One Restoration", "unified image restoration"]],
  ["Generative Adversarial Networks", "GAN", "Generative adversarial networks and adversarial image synthesis.", ["GAN", "generative adversarial network"]],
  [LEGACY_COMBINED_TAG, "SSL/VLM", "Legacy combined group for self-supervised and vision-language learning; review before splitting.", ["SSL/VLM"]],
  ["Image Quality Assessment", "IQA", "Perceptual image quality assessment and evaluation metrics.", ["IQA", "Image Quality"]],
  ["Datasets", "", "Papers primarily introducing a dataset or benchmark resource.", ["database", "dataset", "datasets"]],
  ["Image Generation", "Gen", "Synthesis of new images, including text-to-image generation.", ["Gen", "text to image generation", "image synthesis"]],
  ["Autoregressive Models", "AR", "Autoregressive modeling or generation; variational methods alone do not qualify.", ["AutoReg", "Autoregressive", "autoregressive modeling", "autoregressive generation"]],
  ["Agentic Image Restoration", "AgentIR", "Agents that select or coordinate tools or steps for image restoration.", ["AgentIR", "Agentic Restoration"]],
  ["Image Segmentation", "Seg", "Image or video segmentation.", ["segment", "Segmentation", "video segmentation"]],
  ["State-Space Models", "SSM", "State-space neural architectures, including Mamba.", ["mamba", "state space model", "state space models"]],
  ["Object Detection", "Det", "Object detection in images or video.", ["detect", "Detection"]],
  ["Video", "", "Methods whose primary subject is video or temporal visual processing.", ["video processing"]],
  ["All-in-One Video Restoration", "AIOVR", "One video restoration system for multiple degradation types.", ["AIOVR", "all in one video restoration"]],
  ["Vision-Language Models", "VLM", "Joint visual and language modeling or learning.", ["Vision-Language", "vision language model", "vision language learning"]],
  ["Self-Supervised Learning", "SSL", "Learning representations from self-supervised objectives.", ["self supervised learning"]],
  ["Language Models", "LM", "Language modeling and adaptation of large language models.", ["large language models", "large language model", "language modeling"]],
  ["Image Restoration", "IR", "Restoring degraded images; a broad fallback when no specific restoration task fits.", ["image restoration"]],
];

export function normalizeTagVocabulary(input) {
  if (input === undefined) return defaults.map(([name, abbreviation, definition, aliases]) => ({ name, abbreviation, definition, aliases: [...aliases] })).sort((a, b) => a.name.localeCompare(b.name));
  if (!Array.isArray(input) || input.length > 100) throw new Error("Use a dictionary of at most 100 public tags.");
  const keys = new Map();
  return input.map(entry => {
    const name = text(entry?.name, 100), definition = text(entry?.definition, 500);
    const abbreviation = text(entry?.abbreviation, 24);
    if (!tagKey(name) || !definition) throw new Error("Each tag needs a name and a definition.");
    const aliases = [...new Set((Array.isArray(entry.aliases) ? entry.aliases : []).map(value => text(value, 100)).filter(Boolean))].slice(0, 20);
    for (const value of [name, ...aliases]) {
      const key = tagKey(value);
      if (!key) throw new Error("Tag aliases must contain letters or numbers.");
      if (keys.has(key) && keys.get(key) !== name) throw new Error(`The name or alias “${value}” belongs to more than one tag.`);
      keys.set(key, name);
    }
    if (input.filter(other => tagKey(other?.name) === tagKey(name)).length > 1) throw new Error(`Duplicate tag “${name}”.`);
    return { name, abbreviation, definition, aliases };
  });
}

export function canonicalTag(value, vocabulary) {
  const key = tagKey(value);
  return vocabulary.find(entry => [entry.name, ...entry.aliases].some(alias => tagKey(alias) === key));
}

export function normalizePublicTagSuggestions(value) {
  const seen = new Set();
  return (Array.isArray(value) ? value : []).map(item => ({ name: text(item?.name, 100), reason: text(item?.reason, 400) }))
    .filter(item => item.name && item.reason && !seen.has(tagKey(item.name)) && seen.add(tagKey(item.name))).slice(0, 3);
}
