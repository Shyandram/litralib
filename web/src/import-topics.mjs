import { isLegacyCombinedTag, tagKey } from "./tag-vocabulary.mjs";

// The only evidence for automatic assignment is public bibliographic metadata.
// Keep the output bounded and never use a free-form excerpt as a label.
function topics(title) {
  const matches = [];
  const has = pattern => pattern.test(title);
  const add = (...names) => matches.push(...names);
  const retrieval = has(/\b(?:(?:text to image|image|person) retrieval|person re id(?:entification)?|person reid)\b/);
  if (retrieval) {
    if (has(/\btext to image\b/)) add("Text-to-Image Retrieval");
    if (has(/\bperson\b/)) add("Person Re-Identification");
    return matches;
  }

  if (has(/\b(?:llie|low light (?:image |video )?enhancement)\b/)) {
    add("Low-Light Image Enhancement");
    if (has(/\b(?:retinex|reflectance decomposition)\b/)) add("LLIE · Retinex Decomposition and Reflectance");
    if (has(/\b(?:unpaired|zero reference|zero shot|unsupervised)\b/)) add("LLIE · Unpaired and Zero-Reference Learning");
    if (has(/\b(?:transformers?|diffusion)\b/)) add("LLIE · Transformers and Diffusion");
    if (has(/\b(?:evaluation|benchmarks?)\b/)) add("LLIE · Evaluation and Benchmarks");
    if (has(/\b(?:wavelet|fourier|frequency|color space)\b/)) add("LLIE · Color and Frequency Representations");
    if (has(/\b(?:efficient|real time|lightweight)\b/)) add("LLIE · Efficiency and High-Resolution Deployment");
    if (has(/\b(?:semantic|multi ?modal|event guided)\b/)) add("LLIE · Semantic and Multimodal Cues");
  }
  if (has(/\b(?:super resolution|realsr|real isr)\b/)) {
    if (has(/\b(?:real world|real image|realsr|real isr|real degradation)\b/)) {
      add("Real-World Image Super-Resolution");
      if (has(/\b(?:real pairs|benchmarks?|paired data)\b/)) add("Real-ISR · Real Pairs and Benchmarks");
      if (has(/\b(?:unpaired|internal learning)\b/)) add("Real-ISR · Unpaired and Internal Learning");
      if (has(/\b(?:efficient sampling|one step|few step)\b/)) add("Real-ISR · Efficient Sampling");
      if (has(/\bdiffusion\b/)) add("Real-ISR · Diffusion Priors");
      if (has(/\b(?:fidelity|controllable)\b/)) add("Real-ISR · Fidelity and Control");
    } else add("Super-Resolution");
    if (has(/\b(?:blind|unknown degradation)\b/)) add("Blind Degradation");
  }
  if (has(/\b(?:all in one|unified) image restoration\b/)) add("All-in-One Image Restoration");
  if (has(/\b(?:face|facial) restoration\b/)) add("Face Restoration");
  if (has(/\bvideo restoration\b/)) add("Video Restoration");
  if (has(/\b(?:image|video|photo|camera|real world) denoising\b/)) add("Denoising");
  if (has(/\b(?:image|video|motion) deblurring\b/)) add("Deblurring");
  if (has(/\b(?:image|video) inpainting\b/)) add("Inpainting");
  if (has(/\b(?:deraining|rain removal)\b/)) add("Deraining");
  if (has(/\b(?:dehazing|haze removal)\b/)) add("Dehazing");
  if (has(/\b(?:desnowing|snow removal)\b/)) add("Desnowing");
  if (has(/\bcompression artifacts?\b/)) add("Compression Artifacts");
  if (has(/\bimage restoration\b/)) add("Image Restoration");
  if (has(/\bunderwater (?:image )?enhancement\b/)) add("Underwater Image Enhancement");
  if (has(/\bvideo enhancement\b/)) add("Video Enhancement");
  if (has(/\b(?:image )?color (?:correction|enhancement|grading)\b/)) add("Color and Tone");
  if (has(/\bexposure correction\b/)) add("Exposure Correction");
  if (has(/\b(?:hdr imaging|high dynamic range imaging)\b/)) add("Exposure and HDR");
  if (has(/\bimage (?:color )?enhancement\b/)) add("Image Enhancement");

  if (has(/\b(?:image editing|text guided editing)\b/)) add("Image Editing");
  if (has(/\bimage quality assessment\b/)) add("Image Quality Assessment");
  if (has(/\b(?:video generation|video synthesis|text to video|image to video|video diffusion)\b/)) add("Video Generation");
  if (has(/\btext to image\b/)) {
    if (has(/\bcompositional\b/)) add("Compositional Text-to-Image");
    if (has(/\b(?:personalization|personalized|controllable)\b/)) add("Control and Personalization");
    if (has(/\b(?:safety|evaluation)\b/)) add("Evaluation and Safety");
    add("Text-to-Image", "Image Generation");
  } else if (has(/\bimage (?:generation|synthesis)\b/)) add("Image Generation");
  if (has(/\bdiffusion\b/) && has(/\b(?:latent|models?|image|video|sampling|generative|restoration|llie)\b/)) {
    if (has(/\b(?:fast sampling|few step|one step)\b/)) add("Fast Sampling");
    add("Diffusion Models");
  }
  return matches;
}

const normalize = value => value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

export function importTopics({ title = "", abstract = "", folders = [] }, vocabulary) {
  const heading = normalize(title);
  let labels = topics(heading);
  if (!labels.length && /\bdegradation correction\b/.test(heading)
      && /\bimage restoration\b/.test(normalize(abstract.slice(0, 1200)))) labels.push("Image Restoration");
  // A precise dictionary phrase also supports disciplines outside computer vision.
  if (!labels.length && !/\bretrieval\b/.test(heading)) {
    labels = vocabulary.filter(entry => !isLegacyCombinedTag(entry.name) && [entry.name, ...entry.aliases].some(value => {
      const phrase = tagKey(value);
      return phrase.includes(" ") && (" " + heading + " ").includes(" " + phrase + " ");
    })).map(entry => entry.name);
  }
  if (!labels.length && !/\bretrieval\b/.test(heading)) {
    // Restrict abstract fallback to an explicit task statement.
    const task = abstract.slice(0, 1200).match(/\bwe (?:address|tackle|study|focus on|investigate) (?:the (?:problem|task) of )?([^.!?;]{1,140})/i);
    if (task) labels = topics(normalize(task[1]));
  }
  if (!labels.length) return folders;
  const names = new Map();
  for (const entry of vocabulary) {
    for (const alias of [entry.name, ...entry.aliases]) names.set(tagKey(alias), entry.name);
  }
  const canonical = label => names.get(tagKey(label)) ?? label;
  const seen = new Set(folders.map(label => tagKey(canonical(label))));
  const result = [...folders];
  for (const label of labels.slice(0, 3)) {
    if (result.length >= 100) break;
    const name = canonical(label);
    if (seen.has(tagKey(name)) || isLegacyCombinedTag(name) || name.includes(",")) continue;
    seen.add(tagKey(name));
    result.push(name);
  }
  return result;
}
