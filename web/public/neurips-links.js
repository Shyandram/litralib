export function neuripsPaperLinks(raw) {
  try {
    const url = new URL(raw);
    if (!['https:', 'http:'].includes(url.protocol) || !['proceedings.neurips.cc', 'papers.nips.cc'].includes(url.hostname) || url.port || url.username || url.password) return null;
    const match = url.pathname.match(/^\/(paper_files\/paper|paper)\/((?:19|20)\d{2})\/(?:hash|file)\/([a-f0-9]{32})-(?:Abstract(?:-([A-Za-z_]+))?\.html|Paper(?:-([A-Za-z_]+))?\.pdf)$/i);
    if (!match) return null;
    const track = match[4] || match[5] || '', suffix = track ? '-' + track : '';
    if (track && !['conference', 'datasets_and_benchmarks'].includes(track.toLowerCase())) return null;
    const base = `https://${url.hostname}/${match[1]}/${match[2]}`;
    return { abstractUrl: `${base}/hash/${match[3]}-Abstract${suffix}.html`, pdfUrl: `${base}/file/${match[3]}-Paper${suffix}.pdf`, year: match[2] };
  } catch { return null; }
}
