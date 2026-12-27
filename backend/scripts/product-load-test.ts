// THỬ TẢI CHẶN LÂY GIỮA CÁC SẢN PHẨM — lát S0 của docs/NHIEU-SAN-PHAM-CHAN-LAY-THIET-KE.md (27/12/2026).
//
// Trả lời hai câu bằng số đo ở máy:
//   1. Một video của Hubsell Packing tốn bao nhiêu lượt đi về database?
//   2. Khi Packing bị dội N video mỗi giây thì các màn của Hubsell chậm đi bao nhiêu?
// Bài này phải ĐỎ trước lát S2 (Packing dùng chung bể kết nối với Hubsell) và XANH sau S2 (làn riêng).
//
// Tự dựng mọi thứ, không cần chạy gì trước:
//   · một cầu TCP (scripts/product-load-proxy.mjs, tiến trình riêng) đứng giữa máy chủ và Postgres: làm trễ mỗi chiều
//     `--delay` mili giây (database thật nằm ở máy khác, còn database ở máy trả lời tức thì) và ĐẾM số lượt đi về;
//   · một máy chủ web riêng (cổng 4020, HUBSELL_ROLE=web, không worker) trỏ database qua cầu đó;
//   · `--shops` tài khoản Hubsell Packing giả (email s0-load-NN@test.local) tạo qua đúng đường đăng ký;
//   · một tài khoản Hubsell có sẵn ở máy (chủ gian nhiều đơn nhất) để đo các màn của Hubsell.
// Xong thì xóa tài khoản giả + video giả, tắt máy chủ và cầu.
//
// KHÔNG gọi bước "xong video" (/complete): bước đó hỏi R2 thật qua mạng. Theo mã, nó tốn 1 lượt đọc + 1 lượt ghi.
//
// ⛔ CHỈ chạy với database ở máy: script tự dừng nếu DATABASE_URL không trỏ localhost / 127.0.0.1.
//
// Chạy (từ thư mục backend):
//   npx tsx scripts/product-load-test.ts                      # mặc định: trễ 2 ms mỗi chiều, 0 / 1 / 10 / 50 / 100 video / giây
//   npx tsx scripts/product-load-test.ts --delay=0 --rates=0,50 --secs=10 --shops=20
import "../src/integrations/__tests__/load-env";
import { spawn, execSync, type ChildProcess } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";

/** Giá trị của `--tên=…`: lấy MỌI THỨ sau dấu "=" đầu tiên (giá trị của --env tự nó có dấu "="). */
const arg = (name: string, def: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3) ?? def;
const DELAY_MS = Number(arg("delay", "2"));
const RATES = arg("rates", "0,1,10,50,100").split(",").map(Number);
const SECS = Number(arg("secs", "20"));
const SHOPS = Number(arg("shops", "20"));
const OUT = arg("out", "");
const LABEL = arg("label", "truoc-S2");
/** Biến môi trường thêm cho máy chủ thử, dạng A=1,B=2 (ví dụ bật làn riêng ở lát S2). */
const EXTRA_ENV = Object.fromEntries(
  arg("env", "")
    .split(",")
    .filter(Boolean)
    .map((kv) => [kv.slice(0, kv.indexOf("=")), kv.slice(kv.indexOf("=") + 1)] as [string, string])
);

/** Log của máy chủ thử nằm ở thư mục tạm của hệ điều hành, không rơi vào cây mã. */
const SERVER_LOG = path.join(os.tmpdir(), "hubsell-product-load-test.server.log");
const PROXY_PORT = 55432;
const API_PORT = 4020;
const API = `http://127.0.0.1:${API_PORT}`;
const EMAIL_PREFIX = "s0-load-";
const EMAIL_DOMAIN = "@test.local";

const dbUrl = new URL(process.env.DATABASE_URL ?? "");
if (!["localhost", "127.0.0.1", "::1"].includes(dbUrl.hostname)) {
  console.error(`⛔ DATABASE_URL trỏ ${dbUrl.hostname}, không phải database ở máy. Dừng.`);
  process.exit(1);
}

// ───────── Cầu TCP (tiến trình riêng: scripts/product-load-proxy.mjs) ─────────

const STATS_PORT = 55433;
let proxyChild: ChildProcess | null = null;

async function proxyStats(): Promise<{ roundTrips: number; connections: number }> {
  return (await fetch(`http://127.0.0.1:${STATS_PORT}`)).json() as Promise<{ roundTrips: number; connections: number }>;
}
const roundTrips = async () => (await proxyStats()).roundTrips;

async function startProxy(): Promise<void> {
  proxyChild = spawn(
    process.execPath,
    [path.join("scripts", "product-load-proxy.mjs"), String(PROXY_PORT), dbUrl.hostname, dbUrl.port || "5432", String(DELAY_MS), String(STATS_PORT)],
    { cwd: process.cwd(), stdio: "ignore" }
  );
  for (let i = 0; i < 40; i++) {
    await sleep(100);
    try {
      await proxyStats();
      return;
    } catch {
      /* chưa lên */
    }
  }
  throw new Error("cầu TCP không lên");
}

// ───────── Máy chủ thử ─────────

let child: ChildProcess | null = null;

async function startBackend(): Promise<void> {
  const proxied = new URL(dbUrl.toString());
  proxied.hostname = "127.0.0.1";
  proxied.port = String(PROXY_PORT);
  proxied.searchParams.set("sslmode", "disable");
  const logFile = fs.openSync(SERVER_LOG, "w");
  child = spawn("npx", ["tsx", "src/index.ts"], {
    cwd: process.cwd(),
    shell: true,
    stdio: ["ignore", logFile, logFile],
    env: {
      ...process.env,
      PORT: String(API_PORT),
      HUBSELL_ROLE: "web",
      SSL_KEY_FILE: "",
      SSL_CERT_FILE: "",
      DATABASE_URL: proxied.toString(),
      DIRECT_URL: proxied.toString(),
      // Bài này đo bể kết nối: tắt mọi van khác để không lẫn. Lát S2 bật lại từng cái qua --env.
      PACK_RATE_LIMIT: "off",
      // Bài này tạo vài chục tài khoản Packing giả từ 127.0.0.1: tắt hạn tốc đăng ký theo địa chỉ mạng (lát S5).
      PACKING_SIGNUPS_PER_IP_HOUR: "0",
      REQUEST_GATE_MODE: "",
      INGEST_DB_POOL: "",
      ...EXTRA_ENV,
    },
  });
  for (let i = 0; i < 120; i++) {
    await sleep(500);
    try {
      if ((await fetch(`${API}/health`)).ok) return;
    } catch {
      /* chưa lên */
    }
  }
  throw new Error(`máy chủ thử không lên sau 60 giây — xem ${SERVER_LOG}`);
}

function stopBackend() {
  if (!child?.pid) return;
  try {
    if (process.platform === "win32") execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
    else child.kill("SIGTERM");
  } catch {
    /* đã tắt */
  }
  child = null;
}

// ───────── Tiện ích đo ─────────

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

interface Sample {
  ms: number;
  status: number;
}
async function call(method: string, url: string, headers: Record<string, string>, body?: unknown): Promise<Sample & { json?: any }> {
  const t = performance.now();
  try {
    const res = await fetch(url, {
      method,
      headers: { ...(body ? { "content-type": "application/json" } : {}), ...headers },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    let json: any;
    try {
      json = JSON.parse(text);
    } catch {
      /* không phải JSON */
    }
    return { ms: performance.now() - t, status: res.status, json };
  } catch {
    return { ms: performance.now() - t, status: 0 };
  }
}

function summarize(samples: Sample[]) {
  const ok = samples.filter((s) => s.status >= 200 && s.status < 400);
  const ms = samples.map((s) => s.ms).sort((a, b) => a - b);
  const pick = (q: number) => (ms.length ? Math.round(ms[Math.min(ms.length - 1, Math.floor(q * ms.length))]) : 0);
  return {
    n: samples.length,
    loi: samples.length - ok.length,
    busy: samples.filter((s) => s.status === 503 || s.status === 429).length,
    p50: pick(0.5),
    p95: pick(0.95),
    max: pick(1),
  };
}

// ───────── Chuẩn bị tài khoản ─────────

interface Shop {
  token: string;
  ticket: string | null;
  n: number;
}

async function wipeShops() {
  const { prisma } = await import("../src/lib/prisma");
  const users = await prisma.user.findMany({
    where: { email: { startsWith: EMAIL_PREFIX, endsWith: EMAIL_DOMAIN } },
    select: { id: true },
  });
  const ids = users.map((u) => u.id);
  if (!ids.length) return 0;
  await prisma.packVideo.deleteMany({ where: { ownerId: { in: ids } } });
  await prisma.packHourGrant.deleteMany({ where: { ownerId: { in: ids } } });
  await prisma.packUsageDaily.deleteMany({ where: { ownerId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: { in: ids } } });
  return ids.length;
}

async function setupShops(): Promise<Shop[]> {
  const shops: Shop[] = [];
  for (let n = 0; n < SHOPS; n++) {
    const reg = await call("POST", `${API}/api/auth/register`, {}, {
      email: `${EMAIL_PREFIX}${String(n).padStart(3, "0")}${EMAIL_DOMAIN}`,
      password: `s0-${Math.random().toString(36).slice(2)}-${Date.now()}`,
      fullName: `Shop thử tải ${n}`,
      acceptTerms: true,
      product: "packing",
    });
    if (!reg.json?.token) throw new Error(`đăng ký tài khoản thử ${n} hỏng: ${reg.status} ${JSON.stringify(reg.json).slice(0, 200)}`);
    const token = reg.json.token as string;
    const ses = await call("POST", `${API}/api/pack-videos/session`, { authorization: `Bearer ${token}` }, {});
    shops.push({ token, ticket: ses.json?.ticket ?? null, n });
  }
  return shops;
}

async function hubsellToken(): Promise<{ token: string; orders: number }> {
  const { prisma } = await import("../src/lib/prisma");
  const { signToken } = await import("../src/middleware/auth");
  const top = await prisma.order.groupBy({ by: ["channelId"], _count: { _all: true }, orderBy: { _count: { channelId: "desc" } }, take: 1 });
  if (!top.length) throw new Error("database ở máy không có đơn nào — không có tài khoản Hubsell để đo");
  const channel = await prisma.channel.findUnique({ where: { id: top[0].channelId }, select: { userId: true } });
  return { token: signToken(channel!.userId), orders: top[0]._count._all };
}

// ───────── Một video của Packing ─────────

const shopHeaders = (s: Shop) => ({ authorization: `Bearer ${s.token}`, ...(s.ticket ? { "x-pack-session": s.ticket } : {}) });
let clipSeq = 0;

async function oneClip(s: Shop, sink: { match: Sample[]; begin: Sample[] }) {
  clipSeq += 1;
  const code = `S0LOAD${Date.now().toString(36).toUpperCase()}${clipSeq}`;
  sink.match.push(await call("GET", `${API}/api/pack-videos/match?code=${code}&kind=PACK`, shopHeaders(s)));
  sink.begin.push(
    await call("POST", `${API}/api/pack-videos`, shopHeaders(s), {
      clientId: `s0load-${s.n}-${clipSeq}-${Date.now().toString(36)}`,
      trackingCode: code,
      kind: "PACK",
      recordedAt: new Date().toISOString(),
      durationSec: 36,
      sizeBytes: 3_500_000,
      width: 1280,
      height: 720,
      deviceName: "Thử tải S0",
    })
  );
}

// ───────── Phần 1: đếm lượt database ─────────

async function countRoundTrips(shops: Shop[], hub: string) {
  const rows: { viec: string; luotDau: number; luotSau: number }[] = [];
  const measure = async (viec: string, fn: () => Promise<unknown>, times = 10) => {
    await sleep(80); // cho các lượt ghi ngầm của lượt trước xong
    let before = await roundTrips();
    await fn();
    await sleep(80);
    const first = (await roundTrips()) - before;
    before = await roundTrips();
    for (let i = 0; i < times; i++) await fn();
    await sleep(80);
    rows.push({ viec, luotDau: first, luotSau: Math.round((((await roundTrips()) - before) / times) * 10) / 10 });
  };
  const s = shops[0];
  const auth = { authorization: `Bearer ${s.token}` };
  const sink = { match: [] as Sample[], begin: [] as Sample[] };
  await measure("Packing: khớp tem (có vé phiên)", () => call("GET", `${API}/api/pack-videos/match?code=S0COUNT${Date.now()}&kind=PACK`, shopHeaders(s)));
  await measure("Packing: khớp tem + mở video (có vé phiên)", () => oneClip(s, sink));
  await measure("Packing: khớp tem + mở video (KHÔNG vé phiên)", () => oneClip({ ...s, ticket: null }, sink));
  await measure("Packing: hỏi số giờ còn", () => call("GET", `${API}/api/pack-videos/hours`, auth));
  await measure("Packing: xin vé phiên", () => call("POST", `${API}/api/pack-videos/session`, auth, {}));
  await measure("Packing: /auth/me", () => call("GET", `${API}/api/auth/me`, auth));
  await measure("Packing: /subscription/me", () => call("GET", `${API}/api/subscription/me`, auth));
  await measure("Packing: danh sách video", () => call("GET", `${API}/api/pack-videos?limit=20`, auth));
  const h = { authorization: `Bearer ${hub}` };
  for (const p of HUBSELL_PROBES) await measure(`Hubsell: ${p}`, () => call("GET", `${API}${p}`, h), 5);
  return rows;
}

// ───────── Phần 2: dội ─────────

/** Các màn của Hubsell dùng làm thước. `/health` không chạm database: tách "chờ kết nối" khỏi "máy chủ bận". */
const HUBSELL_PROBES = ["/api/auth/me", "/api/subscription/me", "/api/channels", "/api/orders?page=1&limit=20", "/api/notifications/unread-count"];

async function runPhase(rate: number, shops: Shop[], hub: string) {
  const pack = { match: [] as Sample[], begin: [] as Sample[] };
  const hubsell: Record<string, Sample[]> = Object.fromEntries([...HUBSELL_PROBES, "/health"].map((p) => [p, []]));
  const startTrips = await roundTrips();
  const startedAt = Date.now();
  const end = startedAt + SECS * 1000;
  const pending: Promise<unknown>[] = [];
  let fired = 0;
  let inFlight = 0;
  let peakInFlight = 0;

  // Packing: dội theo nhịp cố định (không chờ lượt trước xong — khách thật cũng không chờ nhau).
  const tick = setInterval(() => {
    const due = Math.floor(((Date.now() - startedAt) / 1000) * rate) - fired;
    for (let i = 0; i < due; i++) {
      const s = shops[fired % shops.length];
      fired += 1;
      inFlight += 1;
      peakInFlight = Math.max(peakInFlight, inFlight);
      pending.push(oneClip(s, pack).finally(() => (inFlight -= 1)));
    }
  }, 10);

  // Hubsell: một khách bấm đều, mỗi 250 ms một request, xoay vòng các màn.
  let k = 0;
  const h = { authorization: `Bearer ${hub}` };
  const probes = [...HUBSELL_PROBES, "/health"];
  const probeTick = setInterval(() => {
    const p = probes[k++ % probes.length];
    pending.push(call("GET", `${API}${p}`, p === "/health" ? {} : h).then((s) => hubsell[p].push(s)));
  }, 250);

  await sleep(end - Date.now());
  clearInterval(tick);
  clearInterval(probeTick);
  await Promise.all(pending);
  const secs = (Date.now() - startedAt) / 1000;
  return {
    rate,
    videoDaBan: fired,
    dangChoDinh: peakInFlight,
    luotDatabaseMoiGiay: Math.round(((await roundTrips()) - startTrips) / secs),
    packingKhopTem: summarize(pack.match),
    packingMoVideo: summarize(pack.begin),
    hubsell: Object.fromEntries(Object.entries(hubsell).map(([p, s]) => [p, summarize(s)])),
    hubsellGop: summarize(HUBSELL_PROBES.flatMap((p) => hubsell[p])),
  };
}

// ───────── Chạy ─────────

async function main() {
  console.log(`Thử tải [${LABEL}] · trễ database ${DELAY_MS} ms mỗi chiều · ${SHOPS} tài khoản Packing · ${SECS} giây mỗi mức · mức ${RATES.join(" / ")} video mỗi giây`);
  await startProxy();
  let result: any = null;
  try {
    const old = await wipeShops();
    if (old) console.log(`(dọn ${old} tài khoản thử còn sót từ lượt trước)`);
    await startBackend();
    // In lại biến đã truyền + dòng máy chủ tự báo, để một công tắc không tới nơi thì thấy ngay (27/12: --env từng bị cắt nhầm).
    if (Object.keys(EXTRA_ENV).length) console.log("Biến thêm cho máy chủ thử:", JSON.stringify(EXTRA_ENV));
    const boot = fs.readFileSync(SERVER_LOG, "utf8").split(/\r?\n/).filter((l) => l.startsWith("[DB] Làn"));
    for (const l of boot) console.log("  máy chủ thử:", l);
    const hub = await hubsellToken();
    console.log(`Tài khoản Hubsell làm thước: gian nhiều đơn nhất ở máy (${hub.orders} đơn)`);
    // Bỏ màn nào không trả 200 ở máy này, để thước không lẫn lỗi có sẵn.
    for (const p of [...HUBSELL_PROBES]) {
      const r = await call("GET", `${API}${p}`, { authorization: `Bearer ${hub.token}` });
      if (r.status !== 200) {
        console.log(`(bỏ thước ${p}: trả ${r.status} ngay cả khi máy rảnh)`);
        HUBSELL_PROBES.splice(HUBSELL_PROBES.indexOf(p), 1);
      }
    }
    const shops = await setupShops();
    console.log(`Đã tạo ${shops.length} tài khoản Packing thử; vé phiên: ${shops[0].ticket ? "có" : "KHÔNG"}`);

    // Độ trễ THẬT của một lượt đi về qua cầu (đồng hồ hẹn giờ của hệ điều hành thô hơn số --delay): xin vé phiên = đúng 1 lượt.
    const cal: number[] = [];
    for (let i = 0; i < 30; i++) cal.push((await call("POST", `${API}/api/pack-videos/session`, { authorization: `Bearer ${shops[0].token}` }, {})).ms);
    cal.sort((a, b) => a - b);
    const roundTripMs = Math.round(cal[15] * 10) / 10;
    console.log(`Một request 1 lượt database mất ${roundTripMs} ms (giữa 30 lượt) — đây là độ trễ thật mỗi lượt đi về qua cầu, kể cả phần của máy chủ.`);

    const trips = await countRoundTrips(shops, hub.token);
    console.log("\n== Số lượt đi về database của từng việc (lượt đầu = đệm nguội · các lượt sau = trung bình) ==");
    console.table(trips);

    const phases = [];
    for (const rate of RATES) {
      await sleep(1500);
      const r = await runPhase(rate, shops, hub.token);
      phases.push(r);
      console.log(
        `mức ${String(rate).padStart(3)} video/s · bắn ${r.videoDaBan} · đỉnh đang chờ ${r.dangChoDinh} · database ${r.luotDatabaseMoiGiay} lượt/s · ` +
          `Hubsell p50 ${r.hubsellGop.p50} ms p95 ${r.hubsellGop.p95} ms tệ nhất ${r.hubsellGop.max} ms lỗi ${r.hubsellGop.loi}/${r.hubsellGop.n} · ` +
          `/health p95 ${r.hubsell["/health"].p95} ms · Packing mở video p50 ${r.packingMoVideo.p50} p95 ${r.packingMoVideo.p95} ms lỗi ${r.packingMoVideo.loi}/${r.packingMoVideo.n}`
      );
    }
    result = { label: LABEL, delayMs: DELAY_MS, roundTripMs, shops: SHOPS, secs: SECS, extraEnv: EXTRA_ENV, hubsellOrders: hub.orders, connections: (await proxyStats()).connections, trips, phases };
    if (OUT) fs.writeFileSync(OUT, JSON.stringify(result, null, 1));
  } finally {
    stopBackend();
    await sleep(800);
    const n = await wipeShops().catch((e) => (console.error("dọn hỏng:", e?.message), -1));
    console.log(`\nĐã tắt máy chủ thử, xóa ${n} tài khoản thử và video của chúng.`);
    proxyChild?.kill();
    const { prisma } = await import("../src/lib/prisma");
    await prisma.$disconnect();
  }
  // Mã thoát: 1 nếu ở mức dội cao nhất Hubsell chậm hơn gấp 3 lần lúc rảnh (p95) hoặc có lỗi — "đỏ".
  const base = result.phases[0].hubsellGop;
  const top = result.phases[result.phases.length - 1].hubsellGop;
  const red = top.loi > 0 || top.p95 > Math.max(200, base.p95 * 3);
  console.log(red ? "KẾT QUẢ: ĐỎ — Packing bị dội thì Hubsell chậm / lỗi." : "KẾT QUẢ: XANH — Packing bị dội, Hubsell không đổi.");
  process.exit(red ? 1 : 0);
}

main().catch((e) => {
  console.error("LỖI:", e?.message ?? e);
  stopBackend();
  proxyChild?.kill();
  process.exit(2);
});
