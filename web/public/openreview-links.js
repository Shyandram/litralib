export function isChallengeTitle(value) {
  return /^(?:verifying your browser|checking your browser|just a moment[.!…]*|access denied|attention required!)(?:\s*[|—-].*)?$/i.test(String(value ?? "").trim());
}

export function openReviewPaperUrl(raw) {
  try {
    let url = new URL(String(raw ?? "").trim());
    for (let count = 0; count < 3; count++) {
      if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && url.port !== "443") || !/^(?:www\.|api2?\.)?openreview\.net$/i.test(url.hostname)) return "";
      if (url.pathname !== "/challenge") break;
      let target = url.searchParams.get("redirect") ?? "";
      if (!target) return "";
      if (/^%(?:2f|68)/i.test(target)) target = decodeURIComponent(target);
      url = new URL(target, url);
    }
    if (!/^https?:$/.test(url.protocol) || url.username || url.password || (url.port && url.port !== "443") || !/^(?:www\.|api2?\.)?openreview\.net$/i.test(url.hostname) || !/^\/(forum|pdf|notes)\/?$/.test(url.pathname)) return "";
    const id = url.searchParams.get("id") ?? "";
    return /^[A-Za-z0-9_-]{1,128}$/.test(id) ? `https://openreview.net/forum?id=${encodeURIComponent(id)}` : "";
  } catch { return ""; }
}
