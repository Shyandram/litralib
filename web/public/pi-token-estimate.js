const featureNames = {
  summarize: "Insights",
  ask: "Paper question",
  slides: "Slides",
  note: "Note",
  research: "External research",
  "research-answer": "Research answer",
  "research-review": "Map review",
  "research-design": "Research design",
  "research-draft": "Storyline draft",
  "research-run": "Research run step",
  "project-proposal": "Project proposal",
  "writer-agent": "Writer request",
  "connection-test": "Connection test",
};

export function modelTokenAverage(averages, target, feature) {
  return averages?.find(item => item.provider === target?.provider && item.model === target?.model && item.feature === feature);
}

export function tokenAverageText(average) {
  return average
    ? `~${average.averageTokens.toLocaleString()} tokens (${average.samples.toLocaleString()} ${average.samples === 1 ? "run" : "runs"})`
    : "No measured runs yet";
}

export function modelTokenSummary(averages, target, features = Object.keys(featureNames), showEveryFeature = false) {
  const items = features.map(feature => [feature, modelTokenAverage(averages, target, feature)]);
  if (!items.some(([, average]) => average)) return "No measured runs for this model yet";
  return items.filter(([, average]) => average || showEveryFeature)
    .map(([feature, average]) => `${featureNames[feature]} · ${tokenAverageText(average)}`).join(" / ");
}
