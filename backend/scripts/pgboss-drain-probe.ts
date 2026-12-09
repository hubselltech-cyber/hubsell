// ============================================================
// ĐO TỐC ĐỘ RÚT VIỆC DỒN CỦA HÀNG ĐỢI "1 VIỆC MỘT LÚC" (09/12/2026)
//
// Sự cố 09/12: một khách sửa tồn 659 SKU → stock.verify rút đúng 20 việc / 10 phút
// (1 việc mỗi nhịp lưới đỡ 30 giây) dù mỗi việc chỉ chạy 0,16 giây. Sửa ở
// workerLoopOptions (src/lib/queue-config.ts): còn từ 2 việc sẵn sàng thì lấy tiếp
// ngay. Mức đó dựa trên SỐ ĐẾM SẴN của hàng đợi (phần giám sát cập nhật ~1 phút một
// lần) nên phải đo bằng thư viện thật, không suy từ cấu hình.
//
// Script khởi động hàng đợi đúng như worker prod (startQueue vai worker, có
// LISTEN/NOTIFY), xếp N việc giả vào stock.verify TRƯỚC khi đăng ký worker (để không
// việc nào được NOTIFY đánh thức), việc rỗng, rồi in số việc xong mỗi 10 giây.
//   · Trước khi sửa: ~1 việc / 30 giây suốt lượt đo.
//   · Sau khi sửa:   vài việc đầu theo nhịp 30 giây, số đếm cập nhật xong (≤ ~2 phút)
//     thì phần còn lại xong trong vài giây.
//
// CHỈ chạy trên database local (script từ chối máy chủ ở xa): worker của script nhận
// mọi việc stock.verify đang chờ và coi là việc rỗng.
//
// Chạy: npx tsx scripts/pgboss-drain-probe.ts [số việc, mặc định 40] [số giây, mặc định 200]
// ============================================================
import "dotenv/config";
import { prisma } from "../src/lib/prisma";
import { enqueue, QUEUES, registerWorker, startQueue, stopQueue } from "../src/lib/queue";
import { POLL_SLOW_SECONDS, workerLoopOptions } from "../src/lib/queue-config";

const JOBS = Number(process.argv[2] ?? 40);
const SECONDS = Number(process.argv[3] ?? 200);
const MARK = `drain-probe-${Date.now()}`;

(async () => {
  const host = new URL(process.env.DATABASE_URL ?? "").hostname;
  if (!["localhost", "127.0.0.1", "::1"].includes(host)) {
    console.error(`Từ chối: DATABASE_URL trỏ ${host}, script chỉ chạy trên database local.`);
    process.exit(1);
  }
  if (!(await startQueue("worker"))) process.exit(1);
  const [{ n: leftover }] = await prisma.$queryRaw<{ n: bigint }[]>`
    SELECT count(*) AS n FROM pgboss.job WHERE name = 'stock.verify' AND state IN ('created', 'retry')`;
  console.log(`Việc stock.verify có sẵn trước khi đo: ${leftover} · cấu hình vòng lấy việc:`, workerLoopOptions(1));

  for (let i = 0; i < JOBS; i++) await enqueue(QUEUES.stockVerify, { probe: MARK, i });
  let done = 0;
  const startedAt = Date.now();
  await registerWorker<{ probe?: string }>(QUEUES.stockVerify, { concurrency: 1, pollSeconds: POLL_SLOW_SECONDS }, async (job) => {
    if (job.data.probe === MARK) done++;
  });

  let last = 0;
  for (let t = 10; t <= SECONDS && done < JOBS; t += 10) {
    await new Promise((r) => setTimeout(r, startedAt + t * 1000 - Date.now()));
    console.log(`  ${String(t).padStart(3)} giây: xong ${done}/${JOBS} (+${done - last})`);
    last = done;
  }
  console.log(done >= JOBS ? `XONG ${JOBS} việc sau ${Math.round((Date.now() - startedAt) / 1000)} giây` : `HẾT GIỜ: mới xong ${done}/${JOBS}`);

  await stopQueue(5000);
  const removed = await prisma.$executeRaw`DELETE FROM pgboss.job WHERE name = 'stock.verify' AND data->>'probe' = ${MARK}`;
  console.log(`Đã dọn ${removed} việc giả.`);
  await prisma.$disconnect();
  process.exit(0);
})();
