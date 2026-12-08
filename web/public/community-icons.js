const paths = {
  discussion: 'M7 8h10M7 12h6M5 3h14a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H9l-6 4V5a2 2 0 0 1 2-2Z',
  paper: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Zm0 0v6h6M8 13h8M8 17h5',
  slides: 'M3 3h18M5 3v13h14V3M12 16v5M8 21l4-3 4 3M8 8h8M8 11h5',
  reply: 'm9 4-6 6 6 6M3 10h10a7 7 0 0 1 7 7v3',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  edit: 'm16 3 5 5M4 20l4-1L21 6a2 2 0 0 0-3-3L5 16Zm0 0h7',
  remove: 'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7M14 10v7',
  send: 'm22 2-7 20-4-9-9-4Zm0 0L11 13',
  check: 'm5 12 4 4L20 5',
  refresh: 'M20 7v5h-5M4 17v-5h5M6 6a8 8 0 0 1 13 3M18 18A8 8 0 0 1 5 15',
  chevron: 'm6 9 6 6 6-6',
};
export function communityIcon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  for (const [key,value] of Object.entries({viewBox:'0 0 24 24',fill:'none',stroke:'currentColor','stroke-width':name==='more'?'3':'1.7','stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true',focusable:'false'})) svg.setAttribute(key,value);
  svg.classList.add('community-icon');
  const path=document.createElementNS(svg.namespaceURI,'path');path.setAttribute('d',paths[name]);svg.append(path);return svg;
}
