import { serveDropArt } from "../../src/lib/drop-art-http.ts";

type ArtEvent = {
  url: URL;
  req: Request;
};

export default async function dropArt(event: ArtEvent, next: () => unknown): Promise<unknown> {
  if (event.url.pathname !== "/api/a" && !event.url.pathname.startsWith("/api/a/")) return next();
  const request = typeof event.req?.text === "function" ? event.req : new Request(event.url, { method: "GET" });
  return (await serveDropArt(request)) ?? next();
}
