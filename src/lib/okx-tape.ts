import { createServerFn } from "@tanstack/react-start";
import { decodeFunctionResult, encodeFunctionData, parseAbi } from "viem";

const CONTRACT = "0x0e91460d6823c711643e650a9a4c0cc21de41614";
const CPUNK = "0xB5ac1dddc158a639D4499aad2d8F393989D4bD34";
const PROJECT = 20687112;
const CPUNK_PROJECT = 20699704;
const PAGE = "https://web3.okx.com/nft/collection/xlayer/tapecode-test1";
const MARKET = "https://web3.okx.com/priapi/v1/nft/secondary/market";
const RPC = "https://rpc.xlayer.tech";
const LOGO = "https://web3.okx.com/cdn/nft/0085a0bb-6bec-42f8-b180-6c67fbba49b5.png";
const PAGE_SIZE = 20;

export function tapeImage(value: string): string {
  const raw = value && /^https:\/\/(web3\.okx\.com|static\.okx\.com|static\.coinall\.ltd)\//.test(value.split("?")[0]) ? value : LOGO;
  return `/api/okx-img?u=${encodeURIComponent(raw)}`;
}

export type TapeTrait = {
  name: string;
  value: string;
  numeric: boolean;
};

export type TapeCard = {
  tokenId: string;
  name: string;
  price: string;
  usd: string;
  last: string;
  offer: string;
  owner: string;
  href: string;
  image: string;
  thumb: string;
  rank: string;
  traits: TapeTrait[];
};

export type TapeCode = {
  ok: boolean;
  error: string | null;
  name: string;
  contract: string;
  desc: string;
  supply: number | null;
  floor: string;
  offer: string;
  volume: string;
  owners: string;
  listed: string;
  indexed: string;
  change: string;
  banner: string;
  logo: string;
  cursor: string;
  more: boolean;
  cards: TapeCard[];
};

function empty(error: string | null): TapeCode {
  return {
    ok: false,
    error,
    name: "TapeCode-Test1",
    contract: CONTRACT,
    desc: "",
    supply: null,
    floor: "",
    offer: "",
    volume: "",
    owners: "",
    listed: "",
    indexed: "",
    change: "",
    banner: "",
    logo: "",
    cursor: "",
    more: false,
    cards: [],
  };
}

function okxImage(value: unknown): string {
  if (typeof value !== "string") return "";
  const clean = value.split("?")[0];
  if (!/^https:\/\/(web3\.okx\.com|static\.okx\.com|static\.coinall\.ltd)\//.test(clean)) return "";
  return value;
}

async function chainSupply(): Promise<number | null> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "eth_call",
      params: [{ to: CONTRACT, data: "0x18160ddd" }, "latest"],
    }),
    signal: AbortSignal.timeout(12_000),
  });
  const body = (await res.json()) as { result?: string };
  if (!body.result || body.result === "0x") return null;
  return Number(BigInt(body.result));
}

type Sale = { strPrice?: string; strUsdPrice?: string; price?: number; currency?: string; expiration?: number; timestamp?: number };
type Prop = { name?: string; key?: string | number; type?: number; display_type?: string };
type Item = {
  tokenId?: string;
  name?: string;
  ownerAddress?: string;
  projectUrl?: string;
  sale?: Sale | null;
  lastPrice?: Sale | null;
  bestOffer?: Sale | null;
  resourceUrl?: string;
  coverUrl?: string;
  thumbnailUrl?: string;
  specialProperties?: string | Prop[];
  openRarity?: { rank?: number | null }[] | null;
};

async function market(input: string | { cursor?: string; owner?: string; name?: string; size?: number; project?: number } = ""): Promise<{ list: Item[]; cursor: string; total: number | null }> {
  const query = typeof input === "string" ? { cursor: input } : input;
  const owner = query.owner && /^0x[a-fA-F0-9]{40}$/.test(query.owner) ? query.owner : "";
  const name = (query.name ?? "").replace(/[^\d]/g, "").slice(0, 6);
  const project = typeof input === "string" ? PROJECT : input.project ?? PROJECT;
  const res = await fetch(MARKET, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "Mozilla/5.0",
      origin: "https://web3.okx.com",
      referer: PAGE,
    },
    body: JSON.stringify({
      sources: [],
      stateIn: [],
      nameSearch: name,
      sortBy: "makeOrderUsd",
      ownerAddressIn: owner ? [owner] : [],
      contentTypes: [],
      projectIn: [project],
      pageNum: 1,
      pageSize: query.size && query.size > 0 && query.size <= 20 ? query.size : PAGE_SIZE,
      cursor: query.cursor ?? "",
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new Error(`okx ${res.status}`);
  const body = (await res.json()) as { code?: number; data?: { list?: Item[]; cursor?: string; total?: number } };
  if (body.code !== 0 || !body.data) throw new Error("okx market");
  return {
    list: body.data.list ?? [],
    cursor: body.data.cursor || "",
    total: typeof body.data.total === "number" ? body.data.total : null,
  };
}

function readJsString(source: string, quoteAt: number): string {
  let index = quoteAt + 1;
  let out = "";
  while (index < source.length) {
    const ch = source[index];
    if (ch === "\\") {
      const next = source[index + 1];
      if (next === "u" && /^[0-9a-fA-F]{4}$/.test(source.slice(index + 2, index + 6))) {
        out += String.fromCharCode(Number.parseInt(source.slice(index + 2, index + 6), 16));
        index += 6;
        continue;
      }
      const map: Record<string, string> = { n: "\n", r: "\r", t: "\t", '"': '"', "\\": "\\", "/": "/" };
      out += next ? (map[next] ?? next) : "";
      index += 2;
      continue;
    }
    if (ch === '"') return out;
    out += ch;
    index += 1;
  }
  return "";
}

function collectionBlob(html: string): Record<string, unknown> | null {
  let from = 0;
  while (from < html.length) {
    const at = html.indexOf('parseData("', from);
    if (at < 0) break;
    const raw = readJsString(html, at + "parseData(".length);
    from = at + 12;
    if (!raw.includes("collectionProjectStats")) continue;
    try {
      const data = JSON.parse(raw) as {
        appContext?: { initialProps?: { collectionInfo?: Record<string, unknown> } };
      };
      return data.appContext?.initialProps?.collectionInfo ?? null;
    } catch {
      return null;
    }
  }
  return null;
}

async function collectionMeta(): Promise<Partial<TapeCode>> {
  const html = await fetch(PAGE, {
    headers: { "user-agent": "Mozilla/5.0", accept: "text/html" },
    signal: AbortSignal.timeout(15_000),
  }).then((res) => {
    if (!res.ok) throw new Error(`okx ${res.status}`);
    return res.text();
  });
  const info = collectionBlob(html);
  if (!info) return {};
  const collection = (info.collectionInfo ?? {}) as {
    desc?: string;
    collectionBackgroundImage?: string;
    collectionImage?: string;
    contractAddress?: string;
  };
  const stats = (info.collectionProjectStats ?? {}) as {
    numOwners?: string;
    totalListed?: string;
    totalItems?: number;
    bestProjectOffer?: { strPrice?: string };
    platformFloorPrice?: {
      specifyFloorPrice?: { floorPrice?: { strPrice?: string } };
      sourceFloorPrices?: { floorPrice?: { strPrice?: string } }[];
    };
    totalVolume?: { strPrice?: string };
  };
  const faqs = (info.faqs ?? {}) as { floorPriceGains?: string };
  const gain = Number(faqs.floorPriceGains);
  const floor =
    stats.platformFloorPrice?.specifyFloorPrice?.floorPrice?.strPrice ||
    stats.platformFloorPrice?.sourceFloorPrices?.[0]?.floorPrice?.strPrice ||
    "";
  return {
    contract: (collection.contractAddress || CONTRACT).toLowerCase(),
    desc: collection.desc || "",
    floor,
    offer: stats.bestProjectOffer?.strPrice || "",
    volume: stats.totalVolume?.strPrice || "",
    owners: stats.numOwners || "",
    listed: stats.totalListed || "",
    indexed: stats.totalItems == null ? "" : String(stats.totalItems),
    change: Number.isFinite(gain) ? `${gain >= 0 ? "+" : ""}${(gain * 100).toFixed(1)}%` : "",
    banner: okxImage(collection.collectionBackgroundImage),
    logo: okxImage(collection.collectionImage),
  };
}

function nftImage(value: unknown, full: boolean): string {
  if (typeof value !== "string" || !value) return "";
  const next = full ? value.replace(/\/type=list(?=$|\?)/, "") : value;
  return okxImage(next) || okxImage(value);
}

function traitsOf(raw: string | Prop[] | undefined): TapeTrait[] {
  let rows: unknown = raw;
  if (typeof raw === "string") {
    try {
      rows = JSON.parse(raw) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(rows)) return [];
  const out: TapeTrait[] = [];
  for (const row of rows) {
    if (!row || typeof row !== "object") continue;
    const prop = row as Prop;
    const name = typeof prop.name === "string" ? prop.name.trim() : "";
    const value = prop.key == null ? "" : String(prop.key).trim();
    if (!name || !value) continue;
    out.push({ name, value, numeric: prop.display_type === "number" || prop.type === 2 });
    if (out.length >= 24) break;
  }
  return out;
}

function cardsOf(list: Item[]): TapeCard[] {
  return list
    .filter((row) => row.tokenId)
    .map((row) => {
      const image = nftImage(row.resourceUrl, true) || nftImage(row.coverUrl, true) || nftImage(row.thumbnailUrl, true);
      const thumb = nftImage(row.thumbnailUrl, false) || nftImage(row.resourceUrl, false) || image;
      const rank = row.openRarity?.find((item) => item?.rank)?.rank;
      return {
        tokenId: String(row.tokenId),
        name: row.name || `#${row.tokenId}`,
        price: row.sale?.strPrice || (row.sale?.price != null ? String(row.sale.price) : ""),
        usd: row.sale?.strUsdPrice || "",
        last: row.lastPrice?.strPrice || "",
        offer: row.bestOffer?.strPrice || "",
        owner: row.ownerAddress || "",
        href: `https://web3.okx.com/nft/asset/xlayer/${CONTRACT}/${row.tokenId}`,
        image,
        thumb,
        rank: rank == null ? "" : String(rank),
        traits: traitsOf(row.specialProperties),
      };
    });
}

export const getTapeCode = createServerFn({ method: "POST" })
  .validator((input: { cursor?: string } | undefined) => {
    const cursor = typeof input?.cursor === "string" ? input.cursor.trim() : "";
    if (cursor.length > 180 || /[\r\n<>]/.test(cursor)) return { cursor: "" };
    return { cursor };
  })
  .handler(async ({ data }): Promise<TapeCode> => {
    try {
      const first = data.cursor === "";
      const [page, meta, supply] = await Promise.all([
        market(data.cursor),
        first ? collectionMeta().catch(() => ({} as Partial<TapeCode>)) : Promise.resolve({} as Partial<TapeCode>),
        first ? chainSupply().catch(() => null) : Promise.resolve(null),
      ]);
      const cards = cardsOf(page.list);
      const fromList = okxImage(page.list.find((row) => row.projectUrl)?.projectUrl);
      return {
        ...empty(null),
        ok: true,
        error: null,
        ...meta,
        name: "TapeCode-Test1",
        contract: (meta.contract || CONTRACT).toLowerCase(),
        supply: first ? supply : null,
        logo: meta.logo || fromList || LOGO,
        banner: meta.banner || fromList || LOGO,
        cursor: page.cursor,
        more: cards.length === PAGE_SIZE && Boolean(page.cursor),
        cards,
      };
    } catch (error) {
      return empty(error instanceof Error ? error.message.slice(0, 80) : "okx");
    }
  });

export type NftMove = {
  kind: string;
  detail: string;
  when: string;
  lane: "trade" | "transfer";
  tx: string;
};

export type TapeHeld = {
  ok: boolean;
  error: string;
  chain: number | null;
  cards: TapeCard[];
};

export type TapeLook = {
  ok: boolean;
  error: string;
  minted: boolean;
  owner: string;
  card: TapeCard | null;
  moves: NftMove[];
  logged: boolean;
};

export type PunkLook = {
  ok: boolean;
  error: string;
  id: number;
  minted: boolean;
  owner: string;
  tier: string;
  rank: number;
  traits: TapeTrait[];
  moves: NftMove[];
  logged: boolean;
};

const readAbi = parseAbi([
  "function ownerOf(uint256) view returns (address)",
  "function listings(uint256) view returns (address seller, uint256 quote, uint64 at)",
]);

async function ethCall(to: string, data: string): Promise<string | null> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
    signal: AbortSignal.timeout(12_000),
  });
  const body = (await res.json()) as { result?: string };
  if (!body.result || body.result === "0x") return null;
  return body.result;
}

async function balanceOf(owner: string): Promise<number | null> {
  const data = `0x70a08231${owner.toLowerCase().slice(2).padStart(64, "0")}`;
  const raw = await ethCall(CONTRACT, data);
  if (!raw) return null;
  const count = Number(BigInt(raw));
  return Number.isFinite(count) ? count : null;
}

function clock(ms: number): string {
  if (!Number.isFinite(ms) || ms < 1_000_000_000_000) return "";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Singapore",
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(ms));
}

function assetBlob(html: string): Record<string, unknown> | null {
  let from = 0;
  while (from < html.length) {
    const at = html.indexOf('parseData("', from);
    if (at < 0) break;
    const raw = readJsString(html, at + "parseData(".length);
    from = at + 12;
    if (!raw.includes("nftInfo")) continue;
    try {
      const data = JSON.parse(raw) as { appContext?: { initialProps?: { nftInfo?: Record<string, unknown> } } };
      return data.appContext?.initialProps?.nftInfo ?? null;
    } catch {
      return null;
    }
  }
  return null;
}

function cardFromInfo(info: Record<string, unknown>, id: string): TapeCard {
  const tokenId = String(info.tokenId || id);
  const image = nftImage(info.resourceUrl, true) || nftImage(info.coverUrl, true) || nftImage(info.thumbnailUrl, true);
  const thumb = nftImage(info.thumbnailUrl, false) || nftImage(info.resourceUrl, false) || image;
  const ranks = info.openRarity as { rank?: number | null }[] | null | undefined;
  const rank = Array.isArray(ranks) ? ranks.find((item) => item?.rank)?.rank : undefined;
  const lastSold = info.lastSold as Sale | null | undefined;
  const offer = info.bestOfferInfo as Sale | null | undefined;
  const ask = typeof info.price === "number" || typeof info.price === "string" ? String(info.price) : "";
  return {
    tokenId,
    name: typeof info.name === "string" && info.name.trim() ? info.name : `#${tokenId}`,
    price: ask === "null" ? "" : ask,
    usd: "",
    last: lastSold?.price == null ? "" : String(lastSold.price),
    offer: offer?.price == null ? "" : String(offer.price),
    owner: typeof info.ownerAddress === "string" ? info.ownerAddress : "",
    href: `https://web3.okx.com/nft/asset/xlayer/${CONTRACT}/${tokenId}`,
    image,
    thumb,
    rank: rank == null ? "" : String(rank),
    traits: traitsOf(info.specialProperties as string | Prop[] | undefined),
  };
}

function shortAddr(value: string): string {
  const addr = value.toLowerCase();
  if (!addr || addr === "0x0000000000000000000000000000000000000000") return "0x0000…0000";
  if (!/^0x[a-f0-9]{40}$/.test(addr)) return "";
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

function snapshotMoves(card: TapeCard | null): NftMove[] {
  if (!card) return [];
  const rows: NftMove[] = [];
  if (card.price) rows.push({ kind: "挂单", lane: "trade", detail: `${card.price} OKB`, when: "now", tx: "" });
  if (card.offer) rows.push({ kind: "出价", lane: "trade", detail: `${card.offer} OKB`, when: "now", tx: "" });
  if (card.last) rows.push({ kind: "成交", lane: "trade", detail: `${card.last} OKB`, when: "last", tx: "" });
  return rows;
}

function actKind(type: number, expired: boolean): { kind: string; lane: "trade" | "transfer" } {
  if (type === 1 || type === 11) return { kind: "铸造", lane: "transfer" };
  if (type === 2) return { kind: expired ? "出价过期" : "出价", lane: "trade" };
  if (type === 3) return { kind: "降价", lane: "trade" };
  if (type === 5 || type === 52 || type === 53 || type === 54) return { kind: "成交", lane: "trade" };
  if (type === 6 || type === 32 || type === 61 || type === 62) return { kind: "转账", lane: "transfer" };
  if (type === 12) return { kind: "空投", lane: "transfer" };
  if (type === 21) return { kind: "挂单", lane: "trade" };
  if (type === 22) return { kind: "撤单", lane: "trade" };
  if (type === 23 || type === 26) return { kind: "取消出价", lane: "trade" };
  if (type === 24) return { kind: "销毁", lane: "transfer" };
  if (type === 25 || type === 41) return { kind: "出价", lane: "trade" };
  if (type === 31) return { kind: "改价", lane: "trade" };
  if (type === 51) return { kind: "拍卖", lane: "trade" };
  return { kind: "记录", lane: "trade" };
}

type ActRow = {
  type?: number;
  price?: number;
  currency?: string;
  from?: string;
  to?: string;
  createOn?: number;
  expired?: boolean;
  txId?: string;
};

async function historyPages(contract: string, tokenId: string, project: number | undefined, pages: number): Promise<ActRow[] | null> {
  const rows: ActRow[] = [];
  let cursor = "";
  try {
    for (let page = 0; page < pages; page += 1) {
      const url = new URL("https://web3.okx.com/priapi/v1/nft/trading/v2/history");
      url.searchParams.set("chain", "196");
      url.searchParams.set("contractAddress", contract);
      url.searchParams.set("tokenId", tokenId);
      url.searchParams.set("pageSize", "20");
      url.searchParams.set("showCollOrder", "true");
      if (project) url.searchParams.set("projectId", String(project));
      if (cursor) url.searchParams.set("cursor", cursor);
      const res = await fetch(url, {
        headers: {
          accept: "application/json",
          "user-agent": "Mozilla/5.0",
          origin: "https://web3.okx.com",
          referer: `https://web3.okx.com/nft/asset/xlayer/${contract}/${tokenId}`,
        },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) return rows.length ? rows : null;
      const body = (await res.json()) as { code?: number; data?: { data?: ActRow[]; cursor?: string; next?: boolean } };
      if (body.code !== 0 || !body.data) return rows.length ? rows : null;
      rows.push(...(body.data.data ?? []));
      if (!body.data.next || !body.data.cursor || body.data.cursor === cursor) break;
      cursor = body.data.cursor;
    }
    return rows;
  } catch {
    return rows.length ? rows : null;
  }
}

async function activityOf(contract: string, tokenId: string, project?: number): Promise<NftMove[] | null> {
  const rows = await historyPages(contract, tokenId, project, 3);
  return rows ? rows.flatMap(actMove) : null;
}

export type HeldMove = {
  symbol: "TapeCode" | "Circuit Punk";
  tokenId: string;
  kind: string;
  from: string;
  to: string;
  ms: number;
  tx: string;
};

function cleanHeld(input: { owner?: string; tape?: string[]; punk?: string[] } | undefined) {
  const owner = typeof input?.owner === "string" && /^0x[a-fA-F0-9]{40}$/.test(input.owner.trim()) ? input.owner.trim().toLowerCase() : "";
  const ids = (list: string[] | undefined) => [...new Set((list ?? []).map((id) => String(Math.floor(Number(id)))).filter((id) => /^[1-9]\d*$/.test(id) && Number(id) <= 10_000))].slice(0, 4);
  return { owner, tape: ids(input?.tape), punk: ids(input?.punk) };
}

export const heldTransfers = createServerFn({ method: "POST" })
  .validator(cleanHeld)
  .handler(async ({ data }): Promise<HeldMove[]> => {
    if (!data.owner) return [];
    const jobs = [
      ...data.tape.map((id) => ({ symbol: "TapeCode" as const, id, project: PROJECT })),
      ...data.punk.map((id) => ({ symbol: "Circuit Punk" as const, id, project: id ? CPUNK_PROJECT : undefined })),
    ];
    const packs = await Promise.all(jobs.map(async (job) => {
      const contract = job.symbol === "TapeCode" ? CONTRACT : CPUNK;
      const rows = await historyPages(contract, job.id, job.project, 1);
      return (rows ?? []).flatMap((row) => {
        const tagged = actKind(Number(row.type), Boolean(row.expired));
        if (tagged.lane !== "transfer") return [];
        const from = (row.from || "").toLowerCase();
        const to = (row.to || "").toLowerCase();
        if (from !== data.owner && to !== data.owner) return [];
        const tx = typeof row.txId === "string" && /^0x[a-fA-F0-9]{64}$/.test(row.txId) ? row.txId : "";
        return [{ symbol: job.symbol, tokenId: job.id, kind: tagged.kind, from, to, ms: Number(row.createOn) || 0, tx }];
      });
    }));
    const seen = new Set<string>();
    return packs.flat().filter((row) => {
      const key = `${row.tx}:${row.tokenId}:${row.kind}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
  });

function actMove(row: ActRow): NftMove[] {
  const type = Number(row.type);
  if (!Number.isFinite(type)) return [];
  const tagged = actKind(type, Boolean(row.expired));
  const price = typeof row.price === "number" && row.price > 0 ? `${row.price} ${row.currency || "OKB"}` : "";
  const from = shortAddr(row.from || "");
  const to = shortAddr(row.to || "");
  const path = [from, to].filter(Boolean).join(" → ");
  const detail = tagged.lane === "transfer" ? (path || price) : [price, from].filter(Boolean).join(" · ");
  const tx = typeof row.txId === "string" && /^0x[a-fA-F0-9]{64}$/.test(row.txId) ? row.txId : "";
  return [{
    kind: tagged.kind,
    lane: tagged.lane,
    detail: detail || "—",
    when: clock(row.createOn || 0),
    tx,
  }];
}

function mergeMoves(live: NftMove[], log: NftMove[]): NftMove[] {
  const kept = live.filter((row) => {
    const price = row.detail.split(" ")[0];
    return !price || !log.some((item) => item.kind === row.kind && item.detail.startsWith(price));
  });
  return [...kept, ...log];
}

async function ownerOf(contract: string, id: number): Promise<string> {
  const data = encodeFunctionData({ abi: readAbi, functionName: "ownerOf", args: [BigInt(id)] });
  const raw = await ethCall(contract, data);
  if (!raw || raw.length < 66) return "";
  return `0x${raw.slice(-40)}`.toLowerCase();
}

function cleanId(input: { id?: number } | undefined): { id: number } {
  const id = Math.floor(Number(input?.id));
  if (!Number.isInteger(id) || id < 1 || id > 10_000) return { id: 0 };
  return { id };
}

export type WalletLook = {
  ok: boolean;
  error: string;
  tapeChain: number | null;
  punkChain: number | null;
  tape: TapeCard[];
  punkIds: number[];
  punkComplete: boolean;
};

function cleanOwner(input: { owner?: string } | undefined): { owner: string } {
  const owner = typeof input?.owner === "string" ? input.owner.trim() : "";
  return { owner: /^0x[a-fA-F0-9]{40}$/.test(owner) ? owner : "" };
}

async function ownedItems(owner: string, project: number): Promise<Item[]> {
  const items: Item[] = [];
  const seen = new Set<string>();
  let cursor = "";
  for (let page = 0; page < 4; page += 1) {
    const next = await market({ cursor, owner, project, size: 20 });
    for (const row of next.list) {
      if (!row.tokenId || seen.has(String(row.tokenId))) continue;
      seen.add(String(row.tokenId));
      items.push(row);
    }
    if (!next.cursor || next.cursor === cursor || next.list.length < 20) break;
    cursor = next.cursor;
  }
  return items;
}

export const lookupWallet = createServerFn({ method: "POST" })
  .validator(cleanOwner)
  .handler(async ({ data }): Promise<WalletLook> => {
    if (!data.owner) {
      return { ok: false, error: "地址要是 0x 开头的 42 位。", tapeChain: null, punkChain: null, tape: [], punkIds: [], punkComplete: false };
    }
    const owner = data.owner;
    const [tapeChain, punkChain, tapeItems, punkHeld, punkListed] = await Promise.all([
      balanceOf(owner).catch(() => null),
      ethCall(CPUNK, `0x70a08231${owner.toLowerCase().slice(2).padStart(64, "0")}`)
        .then((raw) => {
          if (!raw) return null;
          const count = Number(BigInt(raw));
          return Number.isFinite(count) ? count : null;
        })
        .catch(() => null),
      ownedItems(owner, PROJECT).catch(() => [] as Item[]),
      import("@/lib/cpunk-held").then((mod) => mod.readHeldPunks(owner as `0x${string}`, 20_000)).catch(() => null),
      ownedItems(owner, CPUNK_PROJECT).catch(() => [] as Item[]),
    ]);
    const punkIds = new Set<number>(punkHeld?.ids ?? []);
    for (const row of punkListed) {
      const n = Math.floor(Number(row.tokenId));
      if (n >= 1 && n <= 10_000) punkIds.add(n);
    }
    const shown = [...punkIds].sort((a, b) => a - b).slice(0, 80);
    return {
      ok: true,
      error: "",
      tapeChain,
      punkChain,
      tape: cardsOf(tapeItems).sort((a, b) => Number(a.tokenId) - Number(b.tokenId)).slice(0, 80),
      punkIds: shown,
      punkComplete: punkHeld != null && punkHeld.complete && punkIds.size <= 80,
    };
  });

export const getTapeHeld = createServerFn({ method: "POST" })
  .validator((input: { owner?: string } | undefined) => {
    const owner = typeof input?.owner === "string" ? input.owner.trim() : "";
    return { owner: /^0x[a-fA-F0-9]{40}$/.test(owner) ? owner : "" };
  })
  .handler(async ({ data }): Promise<TapeHeld> => {
    if (!data.owner) return { ok: false, error: "先连接钱包。", chain: null, cards: [] };
    const chainPromise = balanceOf(data.owner).catch(() => null);
    try {
      const seen = new Set<string>();
      const items: Item[] = [];
      let cursor = "";
      for (let page = 0; page < 5; page += 1) {
        const next = await market({ cursor, owner: data.owner, size: 20 });
        for (const row of next.list) {
          if (!row.tokenId || seen.has(String(row.tokenId))) continue;
          seen.add(String(row.tokenId));
          items.push(row);
        }
        if (!next.cursor || next.cursor === cursor || next.list.length < 20) break;
        cursor = next.cursor;
      }
      return { ok: true, error: "", chain: await chainPromise, cards: cardsOf(items) };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message.slice(0, 80) : "okx",
        chain: await chainPromise,
        cards: [],
      };
    }
  });

export const lookupTape = createServerFn({ method: "POST" })
  .validator(cleanId)
  .handler(async ({ data }): Promise<TapeLook> => {
    if (!data.id) return { ok: false, error: "编号要在 1 到 10000。", minted: false, owner: "", card: null, moves: [], logged: false };
    const id = String(data.id);
    const [found, html, owner, logged] = await Promise.all([
      market({ name: id, size: 8 }).catch(() => ({ list: [] as Item[], cursor: "", total: null })),
      fetch(`https://web3.okx.com/nft/asset/xlayer/${CONTRACT}/${id}`, {
        headers: { "user-agent": "Mozilla/5.0", accept: "text/html" },
        signal: AbortSignal.timeout(15_000),
      }).then((res) => (res.ok ? res.text() : "")).catch(() => ""),
      ownerOf(CONTRACT, data.id).catch(() => ""),
      activityOf(CONTRACT, id, PROJECT),
    ]);
    const info = html ? assetBlob(html) : null;
    const listed = cardsOf(found.list).find((row) => row.tokenId === id) ?? null;
    const fromPage = info ? cardFromInfo(info, id) : null;
    const card = listed && listed.traits.length ? { ...listed, owner: owner || listed.owner } : fromPage ? { ...fromPage, owner: owner || fromPage.owner, price: fromPage.price || listed?.price || "" } : listed ? { ...listed, owner: owner || listed.owner } : null;
    if (card && owner) card.owner = owner;
    return {
      ok: Boolean(card || owner),
      error: card || owner ? "" : "这张没在欧易索引里，链上也没有持有人。",
      minted: Boolean(owner),
      owner,
      card,
      moves: mergeMoves(snapshotMoves(card), logged ?? []),
      logged: logged != null,
    };
  });

function bemText(raw: bigint): string {
  const whole = raw / 100_000_000n;
  const frac = (raw % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "");
  return frac ? `${whole}.${frac}` : whole.toString();
}

export const lookupPunk = createServerFn({ method: "POST" })
  .validator(cleanId)
  .handler(async ({ data }): Promise<PunkLook> => {
    if (!data.id) return { ok: false, error: "编号要在 1 到 10000。", id: 0, minted: false, owner: "", tier: "", rank: 0, traits: [], moves: [], logged: false };
    const { punkSheet } = await import("@/lib/circuit-punk");
    const info = punkSheet(data.id);
    const [owner, listed, logged] = await Promise.all([
      ownerOf(CPUNK, data.id).catch(() => ""),
      ethCall(CPUNK, encodeFunctionData({ abi: readAbi, functionName: "listings", args: [BigInt(data.id)] })).catch(() => null),
      activityOf(CPUNK, String(data.id)),
    ]);
    const moves: NftMove[] = [];
    if (listed) {
      try {
        const [seller, quote, at] = decodeFunctionResult({ abi: readAbi, functionName: "listings", data: listed as `0x${string}` });
        if (seller && seller !== "0x0000000000000000000000000000000000000000" && quote > 0n) {
          const bem = bemText(quote);
          moves.push({
            kind: "挂单",
            lane: "trade",
            detail: `${bem} BEM + ${bemText(quote * 1000n)} TAPE · ${seller}`,
            when: clock(Number(at) * 1000) || "now",
            tx: "",
          });
        }
      } catch {
        /* listing bytes were not a quote */
      }
    }
    return {
      ok: true,
      error: "",
      id: data.id,
      minted: Boolean(owner),
      owner,
      tier: info.tier,
      rank: info.rank,
      traits: info.traits.map((cell) => ({ name: cell.key, value: `${cell.value} · ${cell.n}`, numeric: false })),
      moves: mergeMoves(moves, logged ?? []),
      logged: logged != null,
    };
  });

