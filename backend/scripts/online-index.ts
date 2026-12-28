// Dựng tay các chỉ mục trực tuyến còn thiếu (services/online-index.ts):
//   npx tsx scripts/online-index.ts          — chỉ chạy trong khung giờ vắng, như worker
//   npx tsx scripts/online-index.ts --now    — bỏ qua khung giờ (máy dev, hoặc production khi đã chắc là lúc vắng)
// Mỗi lần gọi dựng nhiều nhất MỘT chỉ mục; gọi lại tới khi in "không còn chỉ mục nào thiếu".
import "dotenv/config";
import { ONLINE_INDEXES, onlineIndexLogLine, runOnlineIndexBuild } from "../src/services/online-index";

async function main(): Promise<void> {
  const force = process.argv.includes("--now");
  const r = await runOnlineIndexBuild({ force });
  const line = onlineIndexLogLine(r);
  if (line) console.log(line);
  else if (r.kind === "nothing") console.log(`[Chỉ mục] không còn chỉ mục nào thiếu (${ONLINE_INDEXES.map((d) => d.name).join(", ")})`);
  else if (r.kind === "outside-window") console.log("[Chỉ mục] ngoài khung giờ vắng — thêm --now nếu muốn dựng ngay");
  else console.log(`[Chỉ mục] ${r.kind}`);
  if (r.kind === "failed") process.exit(1);
}

main().catch((e) => {
  console.error("[Chỉ mục] lỗi:", (e as Error).message);
  process.exit(1);
});
