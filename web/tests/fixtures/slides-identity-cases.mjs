// Structured-output grounding cases, not claims of live-model accuracy.
export const slidesIdentityCases = [
  { name: 'conference', paper: { booktitle: 'IEEE/CVF Conference on Computer Vision and Pattern Recognition', year: '2025' }, expectedVenue: 'IEEE/CVF Conference on Computer Vision and Pattern Recognition' },
  { name: 'journal', paper: { journal: 'IEEE Transactions on Pattern Analysis and Machine Intelligence', year: '2024' }, expectedVenue: 'IEEE Transactions on Pattern Analysis and Machine Intelligence' },
  { name: 'institution in library', paper: { institution: 'Example Institute of Technology' }, expectedInstitution: 'Example Institute of Technology' },
  { name: 'institution in paper', paper: {}, frontMatterText: 'Ada Lin Example University Abstract We restore images.', institutions: [{ name: 'Example University', evidence: 'Ada Lin Example University' }], expectedInstitution: 'Example University' },
  { name: 'unverified institution', paper: {}, frontMatterText: 'Ada Lin Independent researcher.', institutions: [{ name: 'Invented University', evidence: 'Invented University' }], expectedInstitution: '' },
  { name: 'mismatched quote', paper: {}, frontMatterText: 'Example University Research Lab.', institutions: [{ name: 'Example University', evidence: 'Another University' }], expectedInstitution: '' },
  { name: 'publisher is not affiliation', paper: { publisher: 'IEEE' }, expectedInstitution: '' },
  { name: 'arxiv preprint', paper: { arxiv: '1706.03762', year: '2017' }, expectedVenue: 'arXiv preprint' },
  { name: 'published venue before arxiv journal', paper: { journal: 'arXiv', booktitle: 'European Conference on Computer Vision', arxiv: '1706.03762', year: '2024' }, expectedVenue: 'European Conference on Computer Vision' },
  { name: 'venue from paper', paper: {}, frontMatterText: 'Published in Example Journal, 2025.', publication: { name: 'Example Journal', year: '2025', evidence: 'Published in Example Journal, 2025.' }, expectedVenue: 'Example Journal' },
  { name: 'unverified venue', paper: {}, frontMatterText: 'Example research preprint.', publication: { name: 'CVPR', year: '2025', evidence: 'CVPR 2025' }, expectedVenue: '' },
  { name: 'metadata takes precedence', paper: { journal: 'Verified Journal', year: '2024' }, frontMatterText: 'Example Journal 2025.', publication: { name: 'Example Journal', year: '2025', evidence: 'Example Journal 2025.' }, expectedVenue: 'Verified Journal' },
];
