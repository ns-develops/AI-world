// Gör om mejltexten till enkel HTML. I HTML visas länkar som läsbar text (t.ex. www.creativetech.se),
// så att Outlooks "Safe Links" bara byter adressen bakom länken – inte texten mottagaren ser.
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function linkify(text) {
  return esc(text).replace(/\b((?:https?:\/\/|www\.)[^\s<]+[^\s<.,;:!?)\]])/g, (m) => {
    const href = m.startsWith('www.') ? `https://${m}` : m.replace(/&amp;/g, '&');
    const label = m.replace(/^https?:\/\//, '').replace(/\/$/, '');
    return `<a href="${esc(href)}" style="color:#2f6fde">${label}</a>`;
  });
}

/** Det mottagaren ser: hela adressen med den unika koden, t.ex. www.creativetech.se/avregistrera/b959f8… */
const optoutLabel = (url) => {
  try {
    const u = new URL(url);
    return `${u.hostname.startsWith('www.') ? '' : 'www.'}${u.hostname}${u.pathname}`; // t.ex. www.creativetech.se/avregistrera/b959f8…
  } catch {
    return 'avregistrera';
  }
};

/** body = mejltexten, optout = avregistreringslänken (visas som "Klicka här") */
export function toHtml(body, optout) {
  const paragraphs = String(body)
    .trim()
    .split(/\n{2,}/)
    .map((p) => {
      const lines = p.split('\n');
      if (lines.every((l) => /^\s*[•*-]\s+/.test(l)))
        return `<ul style="margin:0 0 14px;padding-left:20px">${lines.map((l) => `<li>${linkify(l.replace(/^\s*[•*-]\s+/, ''))}</li>`).join('')}</ul>`;
      return `<p style="margin:0 0 14px">${lines.map(linkify).join('<br>')}</p>`;
    })
    .join('');
  return `<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.5;color:#23263a">${paragraphs}
<p style="margin:24px 0 0;font-size:12px;color:#888">Vill ni inte få fler mejl från oss? Avregistrera er här: <a href="${esc(optout)}" style="color:#888">${esc(optoutLabel(optout))}</a></p>
</body></html>`;
}
