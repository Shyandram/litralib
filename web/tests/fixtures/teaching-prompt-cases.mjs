// Synthetic source/response pairs test contracts, not measured reader comprehension.
export const teachingPromptCases = [
  { name: 'image restoration', task: 'Restore noisy images.', mechanism: 'Encode noisy pixels into features, denoise features, and reconstruct output pixels.', result: 'No numerical results supplied.' },
  { name: 'classification', task: 'Predict a class label.', mechanism: 'Encode the input, pool features, and compute class scores.', result: 'A held-out test reports 80% accuracy versus the 75% baseline.' },
  { name: 'object detection', task: 'Locate objects in images.', mechanism: 'Compute image features, propose boxes, and filter duplicate predictions.', result: 'The supplied benchmark reports AP 40 versus baseline AP 38.' },
  { name: 'generative model', task: 'Generate samples from noise.', mechanism: 'A learned denoiser reverses the corruption process.', result: 'No claim about speed or quality is supported.' },
  { name: 'video interpolation', task: 'Estimate a frame between two input frames.', mechanism: 'Estimate correspondence, align features, and synthesize the intermediate frame.', result: 'Figure 2 illustrates correspondence; it does not establish numerical superiority.' },
  { name: 'retrieval', task: 'Find relevant documents.', mechanism: 'Encode queries and documents, then rank vector similarity.', result: 'The benchmark reports recall@10 of 0.8 with the stated candidate pool.' },
  { name: 'systems', task: 'Reduce repeated computation.', mechanism: 'Cache reusable results and invalidate entries when inputs change.', result: 'The stated workload reports lower latency; other workloads were not evaluated.' },
  { name: 'theory', task: 'Establish a bound under assumptions.', mechanism: 'State boundedness assumptions, derive an inequality, and combine terms.', result: 'The result is a theorem, not an empirical improvement.' },
  { name: 'dataset paper', task: 'Provide a benchmark dataset.', mechanism: 'Collect examples, annotate labels, and define non-overlapping evaluation splits.', result: 'The contribution is the dataset; no new model is introduced.' },
  { name: 'missing evidence', task: 'Explain only the supplied excerpt.', mechanism: 'One processing stage is described; the remaining implementation is unavailable.', result: 'Results, baselines and generalization evidence are not available.' },
];
