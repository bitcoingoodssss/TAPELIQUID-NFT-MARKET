import { createServerFn } from "@tanstack/react-start";
import {
  encodeFunctionData,
  parseAbi,
  parseEther,
  verifyTypedData,
  type Hex,
} from "viem";
import { connectXLayer, txUrl } from "@/lib/xlayer";
import { getProvider } from "@/lib/wallet";

export const SEAPORT = "0x0000000000000068F116a894984e2DB1123eB395" as const;
export const TAPECODE = "0x0e91460d6823c711643e650a9a4c0cc21de41614" as const;
const WOKB = "0xe538905cf8410324e03A5A23C1c177a474D59b2b" as const;
const RPC = "https://rpc.xlayer.tech";
const ZERO = "0x0000000000000000000000000000000000000000000000000000000000000000" as Hex;
const FILE = "/workspace/data/tape-book.json";
const MAX = (1n << 256n) - 1n;

const nftAbi = parseAbi([
  "function ownerOf(uint256) view returns (address)",
  "function isApprovedForAll(address owner, address operator) view returns (bool)",
  "function getApproved(uint256) view returns (address)",
  "function approve(address,uint256)",
]);
const ercAbi = parseAbi([
  "function balanceOf(address) view returns (uint256)",
  "function allowance(address owner, address spender) view returns (uint256)",
  "function approve(address spender, uint256 amount) returns (bool)",
  "function deposit() payable",
]);
const seaAbi = parseAbi([
  "function getCounter(address) view returns (uint256)",
  "function fulfillOrder(((address offerer, address zone, (uint8 itemType, address token, uint256 identifierOrCriteria, uint256 startAmount, uint256 endAmount)[] offer, (uint8 itemType, address token, uint256 identifierOrCriteria, uint256 startAmount, uint256 endAmount, address recipient)[] consideration, uint8 orderType, uint256 startTime, uint256 endTime, bytes32 zoneHash, uint256 salt, bytes32 conduitKey, uint256 totalOriginalConsiderationItems) parameters, bytes signature) order, bytes32 fulfillerConduitKey) payable returns (bool)",
]);

const types = {
  OfferItem: [
    { name: "itemType", type: "uint8" },
    { name: "token", type: "address" },
    { name: "identifierOrCriteria", type: "uint256" },
    { name: "startAmount", type: "uint256" },
    { name: "endAmount", type: "uint256" },
  ],
  ConsiderationItem: [
    { name: "itemType", type: "uint8" },
    { name: "token", type: "address" },
    { name: "identifierOrCriteria", type: "uint256" },
    { name: "startAmount", type: "uint256" },
    { name: "endAmount", type: "uint256" },
    { name: "recipient", type: "address" },
  ],
  OrderComponents: [
    { name: "offerer", type: "address" },
    { name: "zone", type: "address" },
    { name: "offer", type: "OfferItem[]" },
    { name: "consideration", type: "ConsiderationItem[]" },
    { name: "orderType", type: "uint8" },
    { name: "startTime", type: "uint256" },
    { name: "endTime", type: "uint256" },
    { name: "zoneHash", type: "bytes32" },
    { name: "salt", type: "uint256" },
    { name: "conduitKey", type: "bytes32" },
    { name: "counter", type: "uint256" },
  ],
} as const;

const domain = {
  name: "Seaport",
  version: "1.6",
  chainId: 196,
  verifyingContract: SEAPORT,
} as const;

export type BookSide = "ask" | "bid";

export type BookOrder = {
  tokenId: string;
  offerer: string;
  price: string;
  salt: string;
  startTime: string;
  endTime: string;
  counter: string;
  signature: Hex;
  side?: BookSide;
};

function sideOf(order: BookOrder): BookSide {
  return order.side === "bid" ? "bid" : "ask";
}

function messageOf(order: BookOrder) {
  const price = BigInt(order.price);
  const tokenId = BigInt(order.tokenId);
  const offerer = order.offerer as Hex;
  const base = {
    offerer,
    zone: "0x0000000000000000000000000000000000000000" as Hex,
    orderType: 0,
    startTime: BigInt(order.startTime),
    endTime: BigInt(order.endTime),
    zoneHash: ZERO,
    salt: BigInt(order.salt),
    conduitKey: ZERO,
    counter: BigInt(order.counter),
  };
  if (sideOf(order) === "bid") {
    return {
      ...base,
      offer: [
        {
          itemType: 1,
          token: WOKB,
          identifierOrCriteria: 0n,
          startAmount: price,
          endAmount: price,
        },
      ],
      consideration: [
        {
          itemType: 2,
          token: TAPECODE,
          identifierOrCriteria: tokenId,
          startAmount: 1n,
          endAmount: 1n,
          recipient: offerer,
        },
      ],
    };
  }
  return {
    ...base,
    offer: [
      {
        itemType: 2,
        token: TAPECODE,
        identifierOrCriteria: tokenId,
        startAmount: 1n,
        endAmount: 1n,
      },
    ],
    consideration: [
      {
        itemType: 0,
        token: "0x0000000000000000000000000000000000000000" as Hex,
        identifierOrCriteria: 0n,
        startAmount: price,
        endAmount: price,
        recipient: offerer,
      },
    ],
  };
}

async function rpc(to: string, data: string): Promise<string> {
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_call", params: [{ to, data }, "latest"] }),
    signal: AbortSignal.timeout(12_000),
  });
  const body = (await res.json()) as { result?: string };
  if (!body.result || body.result === "0x") throw new Error("rpc");
  return body.result;
}

async function ownerOf(tokenId: string): Promise<string> {
  const data = encodeFunctionData({ abi: nftAbi, functionName: "ownerOf", args: [BigInt(tokenId)] });
  const raw = await rpc(TAPECODE, data);
  return `0x${raw.slice(-40)}`.toLowerCase();
}

async function counterOf(account: string): Promise<string> {
  const data = encodeFunctionData({ abi: seaAbi, functionName: "getCounter", args: [account as Hex] });
  const raw = await rpc(SEAPORT, data);
  return BigInt(raw).toString();
}

function clean(order: BookOrder): BookOrder | null {
  if (!/^\d{1,12}$/.test(order.tokenId)) return null;
  if (!/^0x[a-fA-F0-9]{40}$/.test(order.offerer)) return null;
  if (!/^\d+$/.test(order.price) || !/^\d+$/.test(order.salt)) return null;
  if (!/^\d+$/.test(order.startTime) || !/^\d+$/.test(order.endTime) || !/^\d+$/.test(order.counter)) return null;
  if (!/^0x[a-fA-F0-9]+$/.test(order.signature)) return null;
  const price = BigInt(order.price);
  if (price <= 0n || price > parseEther("1000")) return null;
  return { ...order, offerer: order.offerer.toLowerCase(), side: sideOf(order) };
}

async function readFile(): Promise<BookOrder[]> {
  try {
    const { readFile } = await import("node:fs/promises");
    const text = await readFile(FILE, "utf8");
    const parsed = JSON.parse(text) as BookOrder[];
    return Array.isArray(parsed) ? parsed.map(clean).filter((row): row is BookOrder => Boolean(row)) : [];
  } catch {
    return [];
  }
}

async function writeFile(rows: BookOrder[]) {
  const { mkdir, writeFile } = await import("node:fs/promises");
  await mkdir("/workspace/data", { recursive: true });
  await writeFile(FILE, JSON.stringify(rows));
}

async function ercOf(fn: "balanceOf" | "allowance", account: string): Promise<bigint> {
  const data = fn === "balanceOf"
    ? encodeFunctionData({ abi: ercAbi, functionName: "balanceOf", args: [account as Hex] })
    : encodeFunctionData({ abi: ercAbi, functionName: "allowance", args: [account as Hex, SEAPORT] });
  return BigInt(await rpc(WOKB, data));
}

async function bidFunded(order: BookOrder): Promise<boolean> {
  const price = BigInt(order.price);
  const [bal, allow] = await Promise.all([ercOf("balanceOf", order.offerer), ercOf("allowance", order.offerer)]);
  return bal >= price && allow >= price;
}

async function stillGood(order: BookOrder): Promise<boolean> {
  const now = BigInt(Math.floor(Date.now() / 1000));
  if (BigInt(order.endTime) <= now) return false;
  try {
    const [owner, counter] = await Promise.all([ownerOf(order.tokenId), counterOf(order.offerer)]);
    if (counter !== order.counter) return false;
    if (sideOf(order) === "bid") return owner !== order.offerer.toLowerCase() && await bidFunded(order);
    return owner === order.offerer.toLowerCase();
  } catch {
    return false;
  }
}

export const getTapeBook = createServerFn({ method: "POST" }).handler(async (): Promise<BookOrder[]> => {
  const rows = await readFile();
  const kept: BookOrder[] = [];
  for (const row of rows) {
    if (await stillGood(row)) kept.push(row);
  }
  return kept;
});

export const saveTapeOrder = createServerFn({ method: "POST" })
  .validator((input: BookOrder) => {
    const row = clean(input);
    if (!row) throw new Error("order");
    return row;
  })
  .handler(async ({ data }) => {
    const now = BigInt(Math.floor(Date.now() / 1000));
    const start = BigInt(data.startTime);
    const end = BigInt(data.endTime);
    if (start > now + 3600n || end <= now || end - start > 30n * 24n * 60n * 60n) throw new Error("time");
    const [owner, counter] = await Promise.all([ownerOf(data.tokenId), counterOf(data.offerer)]);
    if (counter !== data.counter) throw new Error("counter");
    if (sideOf(data) === "bid") {
      if (owner === data.offerer.toLowerCase()) throw new Error("self");
      if (!(await bidFunded(data))) throw new Error("wokb");
    } else if (owner !== data.offerer.toLowerCase()) throw new Error("owner");
    const ok = await verifyTypedData({
      address: data.offerer as Hex,
      domain,
      types,
      primaryType: "OrderComponents",
      message: messageOf(data),
      signature: data.signature,
    });
    if (!ok) throw new Error("sig");
    const rows = (await readFile()).filter((row) => {
      if (row.tokenId !== data.tokenId) return true;
      if (sideOf(data) === "bid") return !(sideOf(row) === "bid" && row.offerer === data.offerer);
      return sideOf(row) === "bid";
    });
    rows.push(data);
    await writeFile(rows.slice(-80));
    return { ok: true };
  });

async function send(from: string, to: Hex, data: Hex, value = 0n): Promise<Hex> {
  const eth = getProvider();
  if (!eth) throw new Error("nowallet");
  return (await eth.request({
    method: "eth_sendTransaction",
    params: [{ from, to, data, value: `0x${value.toString(16)}`, chainId: "0xc4" }],
  })) as Hex;
}

async function waitMine(hash: Hex) {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const res = await fetch(RPC, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getTransactionReceipt", params: [hash] }),
      signal: AbortSignal.timeout(12_000),
    });
    const body = (await res.json()) as { result?: { status?: string } | null };
    if (body.result?.status === "0x0") throw new Error("revert");
    if (body.result?.status === "0x1") return;
  }
  throw new Error("timeout");
}

async function approveNft(from: string, tokenId: string) {
  const id = BigInt(tokenId);
  const approvedAll = BigInt(await rpc(TAPECODE, encodeFunctionData({ abi: nftAbi, functionName: "isApprovedForAll", args: [from as Hex, SEAPORT] })));
  const approvedOne = (await rpc(TAPECODE, encodeFunctionData({ abi: nftAbi, functionName: "getApproved", args: [id] }))).toLowerCase();
  if (approvedAll !== 0n || approvedOne === SEAPORT.toLowerCase()) return;
  const hash = await send(from, TAPECODE, encodeFunctionData({ abi: nftAbi, functionName: "approve", args: [SEAPORT, id] }));
  await waitMine(hash);
}

function typedPayload(order: BookOrder) {
  const message = messageOf(order);
  return {
    types: {
      EIP712Domain: [
        { name: "name", type: "string" },
        { name: "version", type: "string" },
        { name: "chainId", type: "uint256" },
        { name: "verifyingContract", type: "address" },
      ],
      ...types,
    },
    primaryType: "OrderComponents" as const,
    domain,
    message: {
      ...message,
      offer: message.offer.map((item) => ({
        itemType: item.itemType,
        token: item.token,
        identifierOrCriteria: item.identifierOrCriteria.toString(),
        startAmount: item.startAmount.toString(),
        endAmount: item.endAmount.toString(),
      })),
      consideration: message.consideration.map((item) => ({
        itemType: item.itemType,
        token: item.token,
        identifierOrCriteria: item.identifierOrCriteria.toString(),
        startAmount: item.startAmount.toString(),
        endAmount: item.endAmount.toString(),
        recipient: item.recipient,
      })),
      startTime: message.startTime.toString(),
      endTime: message.endTime.toString(),
      salt: message.salt.toString(),
      counter: message.counter.toString(),
    },
  };
}

async function signOrder(from: string, order: BookOrder): Promise<Hex> {
  const eth = getProvider();
  if (!eth) throw new Error("nowallet");
  return (await eth.request({
    method: "eth_signTypedData_v4",
    params: [from, JSON.stringify(typedPayload(order))],
  })) as Hex;
}

function blankOrder(from: string, tokenId: string, price: bigint, counter: string, side: BookSide): BookOrder {
  const now = Math.floor(Date.now() / 1000);
  return {
    tokenId,
    offerer: from.toLowerCase(),
    price: price.toString(),
    salt: `${now}${tokenId}${side === "bid" ? "1" : "0"}`.slice(0, 20),
    startTime: String(now),
    endTime: String(now + 7 * 24 * 60 * 60),
    counter,
    signature: "0x",
    side,
  };
}

export async function listTapeOnSite(from: string, tokenId: string, priceOkb: string): Promise<void> {
  if (!/^\d{1,12}$/.test(tokenId)) throw new Error("order");
  const price = parseEther(priceOkb.trim());
  if (price <= 0n || price > parseEther("1000")) throw new Error("amount");
  await connectXLayer();
  await approveNft(from, tokenId);
  const order = blankOrder(from, tokenId, price, await counterOf(from), "ask");
  order.signature = await signOrder(from, order);
  await saveTapeOrder({ data: order });
}

async function fulfill(from: string, order: BookOrder, value: bigint): Promise<{ hash: Hex; url: string }> {
  const message = messageOf(order);
  const data = encodeFunctionData({
    abi: seaAbi,
    functionName: "fulfillOrder",
    args: [
      {
        parameters: {
          offerer: message.offerer,
          zone: message.zone,
          offer: message.offer,
          consideration: message.consideration,
          orderType: message.orderType,
          startTime: message.startTime,
          endTime: message.endTime,
          zoneHash: message.zoneHash,
          salt: message.salt,
          conduitKey: message.conduitKey,
          totalOriginalConsiderationItems: BigInt(message.consideration.length),
        },
        signature: order.signature,
      },
      ZERO,
    ],
  });
  const hash = await send(from, SEAPORT, data, value);
  return { hash, url: txUrl(hash) };
}

export async function buyTapeOnSite(from: string, order: BookOrder): Promise<{ hash: Hex; url: string }> {
  if (sideOf(order) === "bid") throw new Error("side");
  await connectXLayer();
  return fulfill(from, order, BigInt(order.price));
}

export async function bidTapeOnSite(from: string, tokenId: string, priceOkb: string): Promise<void> {
  if (!/^\d{1,12}$/.test(tokenId)) throw new Error("order");
  const price = parseEther(priceOkb.trim());
  if (price <= 0n || price > parseEther("1000")) throw new Error("amount");
  await connectXLayer();
  const owner = await ownerOf(tokenId);
  if (owner === from.toLowerCase()) throw new Error("self");
  const held = await ercOf("balanceOf", from);
  if (held < price) {
    const hash = await send(from, WOKB, encodeFunctionData({ abi: ercAbi, functionName: "deposit" }), price - held);
    await waitMine(hash);
  }
  const allow = await ercOf("allowance", from);
  if (allow < price) {
    const hash = await send(from, WOKB, encodeFunctionData({ abi: ercAbi, functionName: "approve", args: [SEAPORT, MAX] }));
    await waitMine(hash);
  }
  const order = blankOrder(from, tokenId, price, await counterOf(from), "bid");
  order.signature = await signOrder(from, order);
  await saveTapeOrder({ data: order });
}

export async function takeTapeBid(from: string, order: BookOrder): Promise<{ hash: Hex; url: string }> {
  if (sideOf(order) !== "bid") throw new Error("side");
  await connectXLayer();
  const owner = await ownerOf(order.tokenId);
  if (owner !== from.toLowerCase()) throw new Error("notowner");
  await approveNft(from, order.tokenId);
  return fulfill(from, order, 0n);
}

export async function cancelTapeBid(from: string): Promise<{ hash: Hex; url: string }> {
  await connectXLayer();
  const hash = await send(from, WOKB, encodeFunctionData({ abi: ercAbi, functionName: "approve", args: [SEAPORT, 0n] }));
  return { hash, url: txUrl(hash) };
}

export function bookError(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error ?? "");
  if (/user rejected|denied|cancel/i.test(text)) return "你在钱包里取消了，没有成交。";
  if (text === "owner") return "这枚不在你的钱包里，不能挂。";
  if (text === "notowner") return "只有持有人能接受这笔出价。";
  if (text === "self") return "这张已经在你的钱包里，直接挂出就行，不用给自己出价。";
  if (text === "wokb") return "WOKB 还没到账或还没授权，出价没有挂上。";
  if (text === "side") return "这一笔类型不对，没有发出去。";
  if (text === "timeout") return "上一笔还在确认，等一会儿再点一次。";
  if (text === "sig" || text === "counter" || text === "order") return "签名对不上，没有挂上去。";
  if (text === "amount") return "价格要写成大于 0、不超过 1000 OKB 的数字。";
  if (text === "nowallet") return "先连接钱包。";
  return text ? `没发出去：${text.slice(0, 140)}` : "没发出去。";
}
