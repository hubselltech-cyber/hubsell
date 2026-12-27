// CẦU TCP cho scripts/product-load-test.ts (lát S0, 27/12/2026): đứng giữa máy chủ và Postgres ở máy,
// làm trễ mỗi chiều một số mili giây và đếm số lượt đi về (thông điệp Sync / Query của giao thức Postgres).
// Chạy tiến trình RIÊNG và hẹn giờ bằng vòng setImmediate: setTimeout trên Windows thô ~15 ms, đặt 2 ms ra 15 ms.
//   node scripts/product-load-proxy.mjs <cổng nghe> <máy database> <cổng database> <trễ mỗi chiều, ms> <cổng số đếm>
import http from "http";
import net from "net";

const [listenPort, dbHost, dbPort, delayMs, statsPort] = process.argv.slice(2);
const DELAY = Number(delayMs);
const stats = { roundTrips: 0, connections: 0 };

const queue = [];
let pumping = false;
function pump() {
  const now = performance.now();
  while (queue.length && queue[0].at <= now) {
    const job = queue.shift();
    if (!job.sock.destroyed) job.sock.write(job.chunk);
  }
  if (queue.length) setImmediate(pump);
  else pumping = false;
}
/** Mọi khối trễ đúng DELAY nên hàng chung theo thứ tự tới là đủ giữ thứ tự của từng kết nối. */
function later(sock, chunk) {
  if (DELAY <= 0) return void sock.write(chunk);
  queue.push({ at: performance.now() + DELAY, sock, chunk });
  if (!pumping) {
    pumping = true;
    setImmediate(pump);
  }
}

net
  .createServer((client) => {
    stats.connections += 1;
    const upstream = net.connect(Number(dbPort), dbHost);
    client.setNoDelay(true);
    upstream.setNoDelay(true);
    let buf = Buffer.alloc(0);
    let started = false;
    client.on("data", (chunk) => {
      later(upstream, chunk);
      // Sau gói mở đầu (không có byte loại), mỗi thông điệp của máy khách = 1 byte loại + 4 byte độ dài.
      buf = Buffer.concat([buf, chunk]);
      for (;;) {
        if (!started) {
          if (buf.length < 8) break;
          const len = buf.readUInt32BE(0);
          if (buf.length < len) break;
          if (buf.readUInt32BE(4) === 196608) started = true; // giao thức 3.0; gói SSLRequest trước đó bỏ qua
          buf = buf.subarray(len);
          continue;
        }
        if (buf.length < 5) break;
        const len = buf.readUInt32BE(1);
        if (buf.length < 1 + len) break;
        if (buf[0] === 0x53 || buf[0] === 0x51) stats.roundTrips += 1; // 'S' Sync · 'Q' câu đơn
        buf = buf.subarray(1 + len);
      }
    });
    upstream.on("data", (chunk) => later(client, chunk));
    const close = () => {
      client.destroy();
      upstream.destroy();
    };
    client.on("error", close).on("close", close);
    upstream.on("error", close).on("close", close);
  })
  .listen(Number(listenPort), "127.0.0.1");

http
  .createServer((_req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify(stats));
  })
  .listen(Number(statsPort), "127.0.0.1");
