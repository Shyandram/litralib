// Hand-labeled small retrieval contrasts, not a production relevance benchmark.
export const researchGraphDocuments = [
  { id: 'a', text: 'Tree cooling declines during drought due to root resistance.', keywords: ['Root resistance'] },
  { id: 'b', text: 'Root resistance restricts hydraulic conductance.', keywords: ['Root resistance', 'Hydraulic conductance'] },
  { id: 'c', text: 'Hydraulic conductance controls stomatal closure.', keywords: ['Hydraulic conductance', 'Leaf pressure'] },
  { id: 'd', text: 'Leaf pressure changes cellular turgor.', keywords: ['Leaf pressure'] },
  { id: 'e', text: 'Camera blur is caused by optical motion.', keywords: ['Optical motion'] },
  { id: 'f', text: 'Antibiotics accumulate when serum clearance falls.', keywords: ['Serum clearance'] },
  { id: 'g', text: 'Serum clearance depends on renal filtration.', keywords: ['Serum clearance', 'Renal filtration'] },
  { id: 'h', text: 'Renal filtration varies with hydration.', keywords: ['Renal filtration'] },
  { id: 'i', text: 'Financial clearance uses auction pricing.', keywords: ['Auction pricing'] },
];
export const researchGraphQueries = [
  { id: 'cooling', query: 'Why does tree cooling decline during drought?', relevant: ['a', 'b', 'c'] },
  { id: 'conductance', query: 'What determines hydraulic conductance?', relevant: ['a', 'b', 'c', 'd'] },
  { id: 'accumulation', query: 'When do antibiotics accumulate?', relevant: ['f', 'g', 'h'] },
];
