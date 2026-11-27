import { getSql } from "@/lib/db";

const SLUG = /^[a-f0-9]{16}$/;
const SECRET = /^[a-f0-9]{32}$/;
const MAX_IMAGES = 24;
const MAX_B64 = 280_000;

type Saved = { token_id: number; mime: string; b64: string; title: string; symbol: string };

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: { "cache-control": "no-store" },
  });
}

function cleanText(value: unknown, max: number): string {
  return String(value ?? "").trim().slice(0, max);
}

export async function serveDropArt(request: Request): Promise<Response | null> {
  const url = new URL(request.url);
  if (url.pathname !== "/api/a" && !url.pathname.startsWith("/api/a/")) return null;
  if (request.method === "OPTIONS") return new Response(null, { status: 204 });
  if (url.pathname === "/api/a") {
    if (request.method !== "POST") return new Response("no", { status: 405 });
    return saveArt(request);
  }
  const match = url.pathname.match(/^\/api\/a\/([a-f0-9]{16})\/(\d+)(?:\.(jpg|png|json))?$/);
  if (!match || request.method !== "GET") return new Response("no", { status: 404 });
  const slug = match[1] ?? "";
  const id = Number(match[2]);
  return readArt(url, slug, id, match[3] === "json");
}

async function saveArt(request: Request): Promise<Response> {
  let body: { slug?: unknown; secret?: unknown; title?: unknown; symbol?: unknown; images?: unknown };
  try {
    body = await request.json() as typeof body;
  } catch {
    return json({ ok: false }, 400);
  }
  const slug = cleanText(body.slug, 16);
  const secret = cleanText(body.secret, 32);
  const title = cleanText(body.title, 64);
  const symbol = cleanText(body.symbol, 32);
  if (!SLUG.test(slug) || !SECRET.test(secret)) return json({ ok: false }, 400);
  if (!Array.isArray(body.images) || body.images.length < 1 || body.images.length > MAX_IMAGES) {
    return json({ ok: false }, 400);
  }
  const images: { id: number; b64: string }[] = [];
  const seen = new Set<number>();
  for (const row of body.images) {
    const item = row as { id?: unknown; b64?: unknown };
    const id = Number(item.id);
    const b64 = String(item.b64 ?? "");
    if (!Number.isInteger(id) || id < 1 || id > 100_000 || seen.has(id)) return json({ ok: false }, 400);
    if (b64.length < 32 || b64.length > MAX_B64 || !/^[a-zA-Z0-9+/]+={0,2}$/.test(b64)) return json({ ok: false }, 400);
    seen.add(id);
    images.push({ id, b64 });
  }
  const sql = await getSql();
  const existing = await sql<{ secret: string }>`select secret from drop_art where slug = ${slug} limit 1`;
  const prior = existing[0]?.secret;
  if (prior && prior !== secret) return json({ ok: false }, 403);
  await sql`delete from drop_art where slug = ${slug}`;
  for (const image of images) {
    await sql`insert into drop_art (slug, token_id, mime, b64, secret, title, symbol)
      values (${slug}, ${image.id}, ${"image/jpeg"}, ${image.b64}, ${secret}, ${title}, ${symbol})`;
  }
  return json({ ok: true, count: images.length });
}

async function readArt(url: URL, slug: string, id: number, wantsJson: boolean): Promise<Response> {
  if (!Number.isInteger(id) || id < 1) return new Response("no", { status: 404 });
  const sql = await getSql();
  const all = await sql<Saved>`select token_id, mime, b64, title, symbol from drop_art where slug = ${slug} order by token_id`;
  if (!all.length) return new Response("no", { status: 404 });
  const row = all.find((item) => item.token_id === id) ?? all[(id - 1) % all.length];
  if (!row) return new Response("no", { status: 404 });
  const bytes = Uint8Array.from(atob(row.b64), (ch) => ch.charCodeAt(0));
  if (!wantsJson) {
    return new Response(bytes, {
      headers: {
        "content-type": row.mime || "image/jpeg",
        "cache-control": "public, max-age=86400",
      },
    });
  }
  const image = `${url.origin}/api/a/${slug}/${id}`;
  const label = row.title ? `${row.title} #${id}` : `#${id}`;
  return json({
    name: label,
    symbol: row.symbol,
    image,
  });
}
