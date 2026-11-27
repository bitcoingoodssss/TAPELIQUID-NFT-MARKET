import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createPublicClient, decodeEventLog, http, parseAbiItem } from "viem";
import type { AwardBook, AwardId, AwardSale, AwardSeat } from "./award-book";

const FILE = "/workspace/data/award-book.json";
const BEM = "0x5ce033b2bfca3af30b3e8c8457deaf776a8b695a";
const MIN = 1_000_000n;
const transferEvent = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const bsc = createPublicClient({ transport: http("https://bsc.publicnode.com", { timeout: 12_000 }) });
let chain: Promise<void> = Promise.resolve();

function empty(): AwardBook {
  return { seats: [], sales: [] };
}

function read(): AwardBook {
  try {
    const raw = JSON.parse(readFileSync(FILE, "utf8")) as AwardBook;
    return { seats: raw.seats ?? [], sales: raw.sales ?? [] };
  } catch {
    return empty();
  }
}

function write(book: AwardBook) {
  mkdirSync("/workspace/data", { recursive: true });
  writeFileSync(FILE, JSON.stringify(book));
}

function run(change: (book: AwardBook) => Promise<AwardBook> | AwardBook): Promise<AwardBook> {
  const job = chain.then(async () => {
    const next = await change(read());
    write(next);
    return next;
  });
  chain = job.then(() => undefined, () => undefined);
  return job;
}

function seatOf(book: AwardBook, series: AwardId, id: number): AwardSeat {
  return book.seats.find((row) => row.series === series && row.id === id) ?? { series, id, owner: "", price: "0" };
}

function put(book: AwardBook, seat: AwardSeat): AwardBook {
  return {
    seats: [...book.seats.filter((row) => !(row.series === seat.series && row.id === seat.id)), seat],
    sales: book.sales.slice(-200),
  };
}

export function readAward(): Promise<AwardBook> {
  return run((book) => book);
}

export function placeAward(input: { series: AwardId; id: number; seller: string; price: string }) {
  return run((book) => {
    const price = BigInt(input.price);
    if (price < MIN || price > 10n ** 18n) throw new Error("px");
    const seat = seatOf(book, input.series, input.id);
    const seller = input.seller.toLowerCase();
    if (seat.owner && seat.owner !== seller) throw new Error("owner");
    return put(book, { series: input.series, id: input.id, owner: seller, price: price.toString() });
  });
}

export function cancelAwardSeat(input: { series: AwardId; id: number; seller: string }) {
  return run((book) => {
    const seat = seatOf(book, input.series, input.id);
    if (!seat.owner || seat.owner !== input.seller.toLowerCase()) throw new Error("owner");
    return put(book, { ...seat, price: "0" });
  });
}

export function moveAwardSeat(input: { series: AwardId; id: number; from: string; to: string }) {
  return run((book) => {
    const seat = seatOf(book, input.series, input.id);
    if (!seat.owner || seat.owner !== input.from.toLowerCase()) throw new Error("owner");
    return put(book, { series: input.series, id: input.id, owner: input.to.toLowerCase(), price: "0" });
  });
}

export function takeAward(input: { series: AwardId; id: number; buyer: string; hash: string }) {
  return run(async (book) => {
    const hash = input.hash.toLowerCase();
    if (book.sales.some((row) => row.hash === hash)) return book;
    const seat = seatOf(book, input.series, input.id);
    const price = BigInt(seat.price || "0");
    if (!seat.owner || price <= 0n) throw new Error("gone");
    const buyer = input.buyer.toLowerCase();
    if (buyer === seat.owner) throw new Error("self");
    const receipt = await bsc.getTransactionReceipt({ hash: input.hash as `0x${string}` });
    if (receipt.status !== "success") throw new Error("revert");
    if (receipt.from.toLowerCase() !== buyer) throw new Error("from");
    let paid = 0n;
    for (const log of receipt.logs) {
      if (log.address.toLowerCase() !== BEM) continue;
      try {
        const decoded = decodeEventLog({ abi: [transferEvent], data: log.data, topics: log.topics });
        if (decoded.eventName !== "Transfer") continue;
        if (decoded.args.from.toLowerCase() !== buyer || decoded.args.to.toLowerCase() !== seat.owner) continue;
        paid += decoded.args.value;
      } catch {
        /* not this transfer */
      }
    }
    if (paid < price) throw new Error("pay");
    const sale: AwardSale = {
      series: input.series,
      id: input.id,
      buyer,
      seller: seat.owner,
      price: price.toString(),
      hash,
      at: Date.now(),
    };
    const next = put(book, { series: input.series, id: input.id, owner: buyer, price: "0" });
    next.sales = [...book.sales, sale].slice(-200);
    return next;
  });
}
