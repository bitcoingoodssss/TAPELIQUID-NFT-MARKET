import { encodeFunctionData, parseAbi } from "viem";
import { AWARD_SERIES, buyAward, cancelAward, getAwardBook, listAward, moveAward, type AwardBook, type AwardId } from "@/lib/award-book";
import { deskError } from "@/lib/asset-desk";
import { BSC, bscClient, connectBsc } from "@/lib/bsc";
import { currentAccount, getProvider, onAccount } from "@/lib/wallet";

const bemAbi = parseAbi(["function transfer(address to, uint256 amount) returns (bool)"]);
const MIN = 1_000_000n;
let seriesId: AwardId = "003";
let book: AwardBook = { seats: [], sales: [] };
let painting: (() => void) | null = null;
let sharedBook: AwardBook = { seats: [], sales: [] };
let focus: (id: AwardId) => void = (id) => {
  seriesId = id;
};

export function awardSnapshot(): AwardBook {
  return sharedBook;
}

export function openAwardSeries(id: AwardId) {
  focus(id);
}
let backToPunk: () => void = () => {};

export function resetTradeBook() {
  backToPunk();
}

function bemRaw(text: string): bigint {
  const clean = text.trim();
  if (!/^\d+(\.\d+)?$/.test(clean)) throw new Error("px");
  const [whole, frac = ""] = clean.split(".");
  return BigInt(whole) * 100_000_000n + BigInt((frac + "00000000").slice(0, 8));
}

function bemText(raw: bigint): string {
  const whole = raw / 100_000_000n;
  const frac = (raw % 100_000_000n).toString().padStart(8, "0").replace(/0+$/, "").slice(0, 4);
  return frac ? `${whole.toString()}.${frac}` : whole.toString();
}

function seriesOf(id: string) {
  return AWARD_SERIES.find((row) => row.id === id) ?? AWARD_SERIES[0];
}

export function pinAwards(host: HTMLElement, open: (id: string) => void) {
  const go = (id: AwardId) => {
    seriesId = id;
    open("trade");
    focus(id);
  };
  host.querySelectorAll(".js-award-pin").forEach((node) => node.remove());
  const grid = host.querySelector("#series-grid");
  const rank = host.querySelector("#rank-rows");
  const body = host.querySelector("#market-body");
  for (const series of [...AWARD_SERIES].reverse()) {
    if (grid) {
      const row = document.createElement("div");
      row.className = "mini js-award-pin";
      const img = document.createElement("img");
      img.alt = "";
      img.src = series.image;
      const meta = document.createElement("div");
      meta.className = "meta";
      const title = document.createElement("b");
      title.textContent = series.name;
      const sub = document.createElement("span");
      sub.textContent = `${series.place} · BSC BEM`;
      meta.append(title, sub);
      const deal = document.createElement("button");
      deal.className = "deal";
      deal.type = "button";
      deal.textContent = "交易";
      deal.addEventListener("click", (event) => {
        event.stopPropagation();
        go(series.id);
      });
      row.append(img, meta, deal);
      row.addEventListener("click", () => go(series.id));
      grid.prepend(row);
    }
    if (rank) {
      const row = document.createElement("div");
      row.className = "rank-row js-award-pin";
      row.innerHTML = `<div class="who"><img alt=""><div><div class="nm"></div></div></div><div class="floor">BSC BEM</div>`;
      const img = row.querySelector("img");
      if (img) img.src = series.image;
      const name = row.querySelector(".nm");
      if (name) name.textContent = series.name;
      row.addEventListener("click", () => go(series.id));
      const head = rank.querySelector(".rank-head");
      if (head) head.after(row);
      else rank.prepend(row);
    }
    if (body) {
      const tr = document.createElement("tr");
      tr.className = "js-award-pin";
      tr.innerHTML = `<td></td><td class="right">BSC BEM</td><td class="right">—</td><td class="right">—</td><td></td>`;
      const nameCell = document.createElement("div");
      nameCell.className = "namecell";
      const img = document.createElement("img");
      img.className = "av";
      img.alt = "";
      img.src = series.image;
      const spanName = document.createElement("span");
      spanName.textContent = `${series.name} · ${series.place}`;
      nameCell.append(img, spanName);
      tr.children[0]?.append(nameCell);
      tr.addEventListener("click", () => go(series.id));
      body.prepend(tr);
    }
  }
}

export function bootAward(host: HTMLElement, signal: AbortSignal, open: (id: string) => void): () => void {
  const paint = () => {
    const series = seriesOf(seriesId);
    const cover = host.querySelector<HTMLImageElement>("#award-cover");
    if (cover) {
      cover.src = series.image;
      cover.alt = series.name;
    }
    const place = host.querySelector("#award-place");
    if (place) place.textContent = `${series.place} · 作品 ${series.id}`;
    const name = host.querySelector("#award-name");
    if (name) name.textContent = series.name;
    const by = host.querySelector("#award-by");
    if (by) by.textContent = `${series.artist} · 上面选这个系列就能挂、能买。买家付 BSC 的 BEM，全额进卖家。`;
    const grid = host.querySelector("#award-grid");
    const log = host.querySelector("#award-log");
    if (log) {
      log.replaceChildren();
      const sales = book.sales.filter((row) => row.series === series.id).slice(-12).reverse();
      const lists = book.seats.filter((row) => row.series === series.id && BigInt(row.price || "0") > 0n);
      if (!sales.length && !lists.length) {
        const empty = document.createElement("div");
        empty.className = "feed-row";
        empty.textContent = "这个系列还没有挂单或成交。";
        log.append(empty);
      }
      for (const row of lists) {
        const line = document.createElement("div");
        line.className = "feed-row";
        line.textContent = `挂单 · ${series.name} #${row.id} · ${bemText(BigInt(row.price))} BEM · 在售`;
        log.append(line);
      }
      for (const row of sales) {
        const line = document.createElement("div");
        line.className = "feed-row";
        line.textContent = `成交 · ${series.name} #${row.id} · ${bemText(BigInt(row.price))} BEM · BSC`;
        log.append(line);
      }
    }
    if (!grid) return;
    const seats = new Map(book.seats.filter((row) => row.series === series.id).map((row) => [row.id, row]));
    grid.replaceChildren();
    for (let id = 1; id <= 24; id += 1) {
      const seat = seats.get(id);
      const price = BigInt(seat?.price || "0");
      const listed = price > 0n;
      const card = document.createElement("button");
      card.type = "button";
      card.className = "tape-card";
      const face = document.createElement("div");
      face.className = "face";
      face.style.backgroundImage = `url("${series.image}")`;
      const img = document.createElement("img");
      img.alt = "";
      img.src = series.image;
      const badge = document.createElement("em");
      badge.textContent = `#${id}`;
      face.append(img, badge);
      const meta = document.createElement("div");
      meta.className = "px";
      const title = document.createElement("b");
      title.textContent = listed ? `${bemText(price)} BEM` : "未挂";
      const line = document.createElement("span");
      line.textContent = listed ? "买下" : "挂出";
      meta.append(title, line);
      card.append(face, meta);
      card.addEventListener("click", () => {
        const input = host.querySelector<HTMLInputElement>("#award-id");
        if (input) input.value = String(id);
        if (listed) void buy(id);
        else void listOne(id);
      });
      grid.append(card);
    }
  };
  const paintHold = () => {
    const box = host.querySelector("#award-hold");
    const note = host.querySelector("#award-hold-note");
    if (!box) return;
    const me = currentAccount()?.toLowerCase() ?? "";
    const mine = book.seats.filter((row) => me && row.owner === me);
    if (note) {
      note.textContent = !me
        ? "连接钱包后，这里显示 Octape、NODI、括号之间里属于你的编号。"
        : mine.length
          ? `你有 ${mine.length} 个编号。点「去挂单」进交易页，点「转出」用上面的接收地址转走。挂着的会先撤单。`
          : "这个地址还没有这三个系列的编号。到发现页点进系列，填 1 到 24 挂出后，这里就会出现。";
    }
    box.replaceChildren();
    for (const seat of mine) {
      const series = seriesOf(seat.series);
      const chip = document.createElement("button");
      chip.type = "button";
      const listed = BigInt(seat.price || "0") > 0n;
      chip.textContent = `${series.name} #${seat.id}${listed ? " 挂单中" : ""}`;
      chip.addEventListener("click", () => {
        seriesId = seat.series;
        const input = host.querySelector<HTMLInputElement>("#award-id");
        if (input) input.value = String(seat.id);
        open("trade");
        focus(seat.series);
      }, { signal });
      const send = document.createElement("button");
      send.type = "button";
      send.textContent = "转出";
      send.addEventListener("click", () => void (async () => {
        const typed = host.querySelector<HTMLInputElement>("#xfer-to")?.value.trim() ?? "";
        if (!/^0x[a-fA-F0-9]{40}$/.test(typed)) {
          if (note) note.textContent = "先在上面的转账框填好接收地址，再点转出。";
          host.querySelector("#xfer")?.scrollIntoView({ block: "nearest" });
          return;
        }
        try {
          const from = currentAccount();
          if (!from) throw new Error("nowallet");
          book = await moveAward({ data: { series: seat.series, id: seat.id, from, to: typed } });
          sharedBook = book;
          window.dispatchEvent(new CustomEvent("award-feed"));
          if (note) note.textContent = `${series.name} #${seat.id} 已转到 ${typed.slice(0, 6)}…${typed.slice(-4)}。`;
          paint();
          paintHold();
        } catch (error) {
          if (note) note.textContent = error instanceof Error && error.message === "owner" ? "这张不在当前钱包里。" : deskError(error);
        }
      })(), { signal });
      box.append(chip, send);
    }
  };
  painting = () => {
    paint();
    paintHold();
  };

  const note = (text: string) => {
    const msg = host.querySelector("#award-msg");
    if (msg) msg.textContent = text;
  };

  const keep = (next: AwardBook) => {
    book = next;
    sharedBook = next;
    window.dispatchEvent(new CustomEvent("award-feed"));
    if (signal.aborted) return;
    paint();
    paintHold();
  };
  const wallet = async () => {
    const have = currentAccount();
    if (have) return have;
    return connectBsc();
  };
  const explain = (error: unknown) => {
    const text = `${error instanceof Error ? error.message : String(error ?? "")}`;
    if (/owner/i.test(text)) return "这张在别人手里。换成持有它的钱包再挂。";
    if (text === "id") return "编号是 1 到 24。";
    if (/px|price/i.test(text)) return "价格至少 0.01 BEM。";
    if (text === "pay" || text.includes(" pay")) return "这笔 BEM 数量对不上挂单价。";
    if (/gone/i.test(text)) return "这张已经不在售，刷新后再买。";
    if (/self/i.test(text)) return "这张是你自己挂的，不能买。";
    return deskError(error);
  };

  const refresh = async () => {
    keep(await getAwardBook());
  };

  const buy = async (id: number) => {
    const series = seriesOf(seriesId);
    const seat = book.seats.find((row) => row.series === series.id && row.id === id);
    if (!seat || BigInt(seat.price || "0") <= 0n) {
      note("这张还没有挂单。");
      return;
    }
    try {
      if (!getProvider()) {
        note("先连接钱包，再切到 BSC。");
        return;
      }
      note(`等钱包确认。付给卖家 ${bemText(BigInt(seat.price))} BEM。`);
      const from = await connectBsc();
      const data = encodeFunctionData({
        abi: bemAbi,
        functionName: "transfer",
        args: [seat.owner as `0x${string}`, BigInt(seat.price)],
      });
      const eth = getProvider();
      if (!eth) throw new Error("nowallet");
      const tx: Record<string, string> = { from, to: BSC.bem, data, value: "0x0", chainId: BSC.hex };
      let sent: unknown;
      try {
        sent = await eth.request({ method: "eth_sendTransaction", params: [tx] });
      } catch (error) {
        const code = typeof error === "object" && error && "code" in error ? Number((error as { code?: number }).code) : 0;
        const message = error instanceof Error ? error.message : String(error ?? "");
        if (code === 4001 || /reject|denied|cancel/i.test(message)) throw error;
        const next = { ...tx };
        delete next.chainId;
        if (next.value === "0x0") delete next.value;
        sent = await eth.request({ method: "eth_sendTransaction", params: [next] });
      }
      const hash = (typeof sent === "string" ? sent : "") as `0x${string}`;
      if (!/^0x[0-9a-fA-F]{64}$/.test(hash)) throw new Error("nowallet");
      note("BEM 已提交，正在核对成交。");
      await bscClient.waitForTransactionReceipt({ hash, timeout: 90_000 });
      keep(await buyAward({ data: { series: series.id, id, buyer: from, hash } }));
      note(`#${id} 已买下。BEM 在卖家钱包里。`);
    } catch (error) {
      note(explain(error));
    }
  };

  const listOne = async (id: number) => {
    try {
      const price = bemRaw(host.querySelector<HTMLInputElement>("#award-px")?.value ?? "");
      if (!Number.isInteger(id) || id < 1 || id > 24) throw new Error("id");
      if (price < MIN) throw new Error("px");
      const from = await wallet();
      note("正在挂出。不用切链。");
      keep(await listAward({ data: { series: seriesId, id, seller: from, price: price.toString() } }));
      note(`#${id} 已挂出，价格 ${bemText(price)} BEM。买家点这张就能买。`);
    } catch (error) {
      note(explain(error));
    }
  };

  const markSwitch = (bookId: string) => {
    host.querySelectorAll<HTMLButtonElement>("#trade-switch button").forEach((button) => {
      button.classList.toggle("on", button.dataset.book === bookId);
    });
  };
  const showPunk = () => {
    const punk = host.querySelector<HTMLElement>("#trade-punk");
    const award = host.querySelector<HTMLElement>("#trade-award");
    if (punk) punk.hidden = false;
    if (award) award.hidden = true;
    markSwitch("punk");
  };
  const showSeries = (id: AwardId) => {
    seriesId = id;
    const punk = host.querySelector<HTMLElement>("#trade-punk");
    const award = host.querySelector<HTMLElement>("#trade-award");
    if (punk) punk.hidden = true;
    if (award) award.hidden = false;
    markSwitch(id);
    paint();
    paintHold();
  };
  focus = showSeries;
  backToPunk = showPunk;
  host.querySelector("#trade-switch")?.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest("button");
    const bookId = button?.dataset.book;
    if (!bookId) return;
    if (bookId === "punk") showPunk();
    else if (bookId === "003" || bookId === "056" || bookId === "006") showSeries(bookId);
  }, { signal });
  host.querySelector("#award-back")?.addEventListener("click", () => open("discover"), { signal });
  host.querySelector("#award-list")?.addEventListener("click", () => {
    const id = Number(host.querySelector<HTMLInputElement>("#award-id")?.value ?? "");
    void listOne(id);
  }, { signal });
  host.querySelector("#award-cancel")?.addEventListener("click", () => void (async () => {
    try {
      const id = Number(host.querySelector<HTMLInputElement>("#award-id")?.value ?? "");
      if (!Number.isInteger(id) || id < 1 || id > 24) throw new Error("id");
      const from = await wallet();
      keep(await cancelAward({ data: { series: seriesId, id, seller: from } }));
      note(`#${id} 已撤单。`);
    } catch (error) {
      note(explain(error));
    }
  })(), { signal });

  void refresh().catch(() => note("挂单这次没读到。刷新后再看。"));
  const poll = window.setInterval(() => void refresh().catch(() => undefined), 8000);
  paint();
  paintHold();
  const stopAccount = onAccount(() => {
    paintHold();
  });
  return () => {
    window.clearInterval(poll);
    stopAccount();
    painting = null;
  };
}
