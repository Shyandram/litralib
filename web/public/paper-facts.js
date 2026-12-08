// Facts for the paper page's side panel, found locally in the paper's own overview text (never by a model
// call): dataset and benchmark names the overview mentions. Known names are matched exactly; other names
// count only when the text calls them a dataset, benchmark or test set.
const KNOWN = [
  "ImageNet", "CIFAR-10", "CIFAR-100", "MNIST", "Fashion-MNIST", "SVHN", "COCO", "MS COCO", "Pascal VOC", "PASCAL VOC",
  "Cityscapes", "ADE20K", "KITTI", "nuScenes", "Waymo Open", "ScanNet", "ShapeNet", "ModelNet40", "LSUN", "CelebA", "CelebA-HQ", "FFHQ",
  "DIV2K", "DIV2KRK", "Flickr2K", "Set5", "Set14", "BSD100", "BSD68", "BSDS500", "Urban100", "Manga109", "RealSR", "DRealSR", "SIDD", "DND",
  "GoPro", "REDS", "Vimeo-90K", "Vid4", "LOL", "Rain100L", "Rain100H", "UIEB", "LIVE", "KonIQ-10k", "SPAQ", "TID2013", "KADID-10k",
  "Kinetics", "Kinetics-400", "UCF101", "HMDB51", "Something-Something", "AVA", "ActivityNet", "Charades",
  "LAION", "LAION-5B", "CC3M", "CC12M", "Conceptual Captions", "Visual Genome", "Flickr30k", "VQAv2", "GQA", "TextVQA", "OK-VQA", "MMBench", "MME", "SEED-Bench", "MMMU", "ScienceQA", "POPE",
  "GLUE", "SuperGLUE", "SQuAD", "MMLU", "GSM8K", "HumanEval", "MBPP", "BIG-bench", "HellaSwag", "ARC", "TruthfulQA", "WMT", "LibriSpeech", "Common Voice",
  "D4RL", "Atari", "MuJoCo", "Meta-World", "CARLA", "Habitat", "OGB", "Cora", "Citeseer", "PubMed",
];
const STOP = new Set(["The", "This", "These", "Our", "Their", "Each", "Both", "All", "Real", "New", "Large", "Synthetic", "Standard", "Public", "Test", "Training", "Validation", "Benchmark", "Dataset"]);
const escape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const KNOWN_PATTERN = new RegExp(`(?<![\\w-])(${[...KNOWN].sort((a, b) => b.length - a.length).map(escape).join("|")})(?![\\w-])`, "g");
// "the Foo dataset", "Foo benchmark", "Foo test set": a capitalised or digit-bearing name right before the noun.
const NAMED = /\b([A-Z][A-Za-z0-9]*(?:[-+][A-Za-z0-9]+)*)\s+(?:dataset|datasets|benchmark|benchmarks|test set|test sets|corpus)\b/g;

export function datasetMentions(texts) {
  const found = new Map();
  const add = (name) => {
    const key = name.toLowerCase();
    if (!found.has(key)) found.set(key, name);
  };
  for (const text of texts.flat().filter((item) => typeof item === "string")) {
    for (const match of text.matchAll(KNOWN_PATTERN)) add(match[1]);
    for (const match of text.matchAll(NAMED)) {
      const name = match[1];
      if (STOP.has(name) || name.length < 3 || !/[A-Z].*[A-Z0-9]|\d/.test(name)) continue;
      add(name);
    }
  }
  return [...found.values()].slice(0, 12);
}
