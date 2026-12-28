// Link previews for event pages. Apps such as WhatsApp don't run the page's script, so they would only see the
// generic title in event.html. vercel.json sends just those apps' visits to /e/<name>-<id> here, and they get the
// event's picture and title. People opening the link still get event.html as before.
const SITE = "PeanutButterJelly.fun";
const TAGLINE = "Mining Hidden Gems Around You";

const esc = (v) => String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// The event as any visitor can read it: the database gives nothing for drafts or events staff took down
async function findEvent(id) {
  const url = (process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key || !/^[a-z0-9]{3,40}$/.test(id)) return null;
  const res = await fetch(`${url}/rest/v1/events?select=data&id=eq.${id}&limit=1`, {
    headers: { apikey: key, Authorization: `Bearer ${key}` },
    signal: AbortSignal.timeout(4000),
  });
  if (!res.ok) return null;
  const data = (await res.json())[0]?.data;
  if (!data) return null;
  // the same pictures the page itself would show (safeImg in src/eventsStore.js)
  const image = (Array.isArray(data.images) ? data.images : []).find((u) => typeof u === "string" &&
    /^[^\s'"()<>\\&;#]+$/.test(u) && (u.startsWith("https://") || u.startsWith(`${url}/storage/v1/object/public/`)));
  return { title: String(data.title || "").trim(), image };
}

export function previewPage({ title, image }, address) {
  const name = title || `Event on ${SITE}`;
  const tags = [
    ["property", "og:type", "website"],
    ["property", "og:site_name", SITE],
    ["property", "og:title", name],
    ["property", "og:description", `${SITE} · ${TAGLINE}`],
    ["property", "og:url", address],
    ...(image ? [["property", "og:image", image], ["property", "og:image:alt", name]] : []),
    ["name", "twitter:card", image ? "summary_large_image" : "summary"],
  ];
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>${esc(title ? `${title} — ${SITE}` : name)}</title>
${tags.map(([kind, key, value]) => `<meta ${kind}="${key}" content="${esc(value)}">`).join("\n")}
</head>
<body><a href="${esc(address)}">${esc(name)}</a></body>
</html>
`;
}

export default async function handler(req, res) {
  const slug = String(req.query?.slug || "");
  const event = await findEvent(slug.split("-").pop()).catch(() => null);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store"); // the same address serves people the real page, so never keep this one
  res.status(200).send(previewPage(event || {}, `https://${req.headers.host}/e/${encodeURIComponent(slug)}`));
}
