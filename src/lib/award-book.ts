import { createServerFn } from "@tanstack/react-start";

export const AWARD_SERIES = [
  { id: "003", name: "Octape", place: "冠军", artist: "@MostQin", image: "/tape-launch/award/003.jpg" },
  { id: "056", name: "NODI", place: "亚军", artist: "@Miloxx23", image: "/tape-launch/award/056.jpg" },
  { id: "006", name: "括号之间", place: "季军", artist: "@wu21592964", image: "/tape-launch/award/006.jpg" },
] as const;

export type AwardId = (typeof AWARD_SERIES)[number]["id"];

export type AwardSeat = {
  series: AwardId;
  id: number;
  owner: string;
  price: string;
};

export type AwardSale = {
  series: AwardId;
  id: number;
  buyer: string;
  seller: string;
  price: string;
  hash: string;
  at: number;
};

export type AwardBook = { seats: AwardSeat[]; sales: AwardSale[] };

const seriesOf = (value: unknown): AwardId | "" =>
  value === "003" || value === "056" || value === "006" ? value : "";
const address = (value: unknown) => (typeof value === "string" && /^0x[a-fA-F0-9]{40}$/.test(value) ? value : "");
const hashOf = (value: unknown) => (typeof value === "string" && /^0x[a-fA-F0-9]{64}$/.test(value) ? value : "");
const idOf = (value: unknown) => {
  const id = Number(value);
  return Number.isInteger(id) && id >= 1 && id <= 24 ? id : 0;
};

export const getAwardBook = createServerFn({ method: "POST" }).handler(async (): Promise<AwardBook> => {
  const { readAward } = await import("./award-book.server");
  return readAward();
});

export const listAward = createServerFn({ method: "POST" })
  .validator((input: { series?: string; id?: number; seller?: string; price?: string }) => {
    const series = seriesOf(input?.series);
    const id = idOf(input?.id);
    const seller = address(input?.seller);
    const price = typeof input?.price === "string" && /^\d+$/.test(input.price) ? input.price : "";
    if (!series || !id || !seller || !price) throw new Error("order");
    return { series, id, seller, price };
  })
  .handler(async ({ data }): Promise<AwardBook> => {
    const { placeAward } = await import("./award-book.server");
    return placeAward(data);
  });

export const cancelAward = createServerFn({ method: "POST" })
  .validator((input: { series?: string; id?: number; seller?: string }) => {
    const series = seriesOf(input?.series);
    const id = idOf(input?.id);
    const seller = address(input?.seller);
    if (!series || !id || !seller) throw new Error("cancel");
    return { series, id, seller };
  })
  .handler(async ({ data }): Promise<AwardBook> => {
    const { cancelAwardSeat } = await import("./award-book.server");
    return cancelAwardSeat(data);
  });

export const buyAward = createServerFn({ method: "POST" })
  .validator((input: { series?: string; id?: number; buyer?: string; hash?: string }) => {
    const series = seriesOf(input?.series);
    const id = idOf(input?.id);
    const buyer = address(input?.buyer);
    const hash = hashOf(input?.hash);
    if (!series || !id || !buyer || !hash) throw new Error("buy");
    return { series, id, buyer, hash };
  })
  .handler(async ({ data }): Promise<AwardBook> => {
    const { takeAward } = await import("./award-book.server");
    return takeAward(data);
  });

export const moveAward = createServerFn({ method: "POST" })
  .validator((input: { series?: string; id?: number; from?: string; to?: string }) => {
    const series = seriesOf(input?.series);
    const id = idOf(input?.id);
    const from = address(input?.from);
    const to = address(input?.to);
    if (!series || !id || !from || !to || from.toLowerCase() === to.toLowerCase()) throw new Error("move");
    return { series, id, from, to };
  })
  .handler(async ({ data }): Promise<AwardBook> => {
    const { moveAwardSeat } = await import("./award-book.server");
    return moveAwardSeat(data);
  });
