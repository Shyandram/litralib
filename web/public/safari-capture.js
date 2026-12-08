export function safariCaptureBookmarklet(origin) {
  const target = new URL(origin);
  if (!['http:', 'https:'].includes(target.protocol)) throw new Error('Invalid library URL');
  const base = JSON.stringify(target.origin + '/');
  return 'javascript:' + encodeURIComponent(`void(function(){if(!/^https?:$/.test(location.protocol)){alert('Open a paper webpage first.');return;}var u=new URL(${base});u.searchParams.set('paperlibCapture','1');u.searchParams.set('url',location.href);var m=document.querySelector('meta[name="citation_title"]')||document.querySelector('meta[property="og:title"]');u.searchParams.set('title',(m&&m.content||document.title||'').slice(0,1000));location.href=u.href;})()`);
}
