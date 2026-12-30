// ============================================================
// KẾ HOẠCH SỨC CHỨA — NGUỒN DUY NHẤT cho mục "Sức khỏe" của Hubsell HQ
// (docs/HQ-SUC-KHOE.md, anh Trung chốt 12/09/2026)
//
// Gồm: (1) gói hạ tầng ĐANG DÙNG (anh sửa tay khi nâng — Render/Supabase không
// lộ gói qua API), (2) ngưỡng dấu hiệu quá tải, (3) TIMELINE mốc tăng trưởng:
// chạm khi nào, nâng gói gì, việc phải làm gì. Hàm thuần bên dưới để worker và
// trang HQ dùng chung, có test.
// ============================================================

// ---------- 1. Gói đang dùng (SỬA TAY KHI NÂNG GÓI) ----------

export interface InfraPlan {
  /** Tên gói hiển thị. */
  webPlan: string;
  workerPlan: string;
  dbPlan: string;
  /** RAM tiến trình web (MB) theo gói Render. */
  webRamMb: number;
  /** RAM worker (MB); 0 = chưa tách worker (chạy chung web). */
  workerRamMb: number;
  /**
   * Ổ đĩa DB ĐÃ CẤP (MB) — mẫu số thẻ "Dung lượng DB" (đọc ở Supabase → Settings →
   * Infrastructure → Disk). KHÔNG phải 8 GB kèm gói Pro: Spend Cap tắt từ 20/11/2026
   * nên ổ tự nở ×1,5 (12 → 18 GB…) khi dùng tới 90 %. SỬA TAY sau mỗi lần ổ nở.
   */
  dbSizeMb: number;
  /** Trần kết nối DB (Supabase Free: ~60 direct, pooler session 200). */
  dbMaxConnections: number;
  /** Chi phí ước/tháng (USD) của tổ hợp hiện tại. */
  monthlyUsd: number;
}

// 27/09/2026 — M1 HOÀN TẤT: Render web Starter (HUBSELL_ROLE=web) + Background
// Worker Starter riêng hubsell-worker-sg (HUBSELL_ROLE=worker, tách 10:50 27/09)
// + Supabase Pro (nâng sáng 27/09 sau sự cố egress, docs/DEPLOY-RENDER-SUPABASE.md 2d).
// 28/10/2026 08:28 — compute Micro → Small (2GB RAM, 90 kết nối, +5,15 USD) sau
// sự cố cạn Disk IO budget 07:40 (PROGRESS 28/10).
export const CURRENT_INFRA: InfraPlan = {
  webPlan: "Render Starter (512MB, 0.5 CPU, không ngủ, HUBSELL_ROLE=web)",
  workerPlan: "Render Background Worker Standard (2GB, 1 CPU, hubsell-worker-sg — anh nâng 21/10/2026, Render ghi 1c-2g)",
  dbPlan: "Supabase Pro (ổ 18GB, compute Small 2GB)",
  webRamMb: 512,
  workerRamMb: 2048,
  dbSizeMb: 18432, // ổ thật đã cấp. 26/11/2026 anh chốt đổi từ 8.192 (8 GB kèm gói) sang ổ thật 12 GB; 11/12/2026 ~12:40 Supabase tự nở 12 → 18 GB (lần nở kế: 27 GB khi dùng 90 %) — docs/HQ-SUC-KHOE.md mục 26/11 + 11/12. SỬA TAY sau mỗi lần ổ nở.
  dbMaxConnections: 90,
  monthlyUsd: 62, // web 7 + worker Standard 25 + Supabase Pro 25 + compute Small ~5 (08/11/2026)
};

// ---------- 2. Ngưỡng dấu hiệu (WORKER + INFRA) ----------

export const HEALTH_THRESHOLDS = {
  /** Gian trễ hạn quét nhanh quá N phút = "trễ". */
  fastOverdueMin: 15,
  /** Tỷ lệ gian trễ (%) hoặc số gian trễ tuyệt đối → cảnh báo quá tải worker. */
  overdueRatioPct: 5,
  overdueAbs: 20,
  /** Hàng đợi webhook: số job chờ / tuổi job cũ nhất (phút). */
  webhookPending: 200,
  webhookOldestMin: 30,
  /**
   * Đối soát tồn Shopee (hàng đợi stock.verify) xét theo TUỔI việc tới hạn trễ nhất,
   * phút — không xét số việc (09/12/2026: một khách sửa tồn 659 SKU là 659 việc, rút
   * hết trong ~6 phút, không phải sự cố; còn 557 việc trễ 60 phút mới là sự cố).
   * Vàng 10: một chu kỳ đối soát đủ 3 lượt cách nhau 3 phút là 9 phút — việc tới hạn
   * mà chờ lâu hơn thế là lớp đọc lại nhanh đang không kịp. Đỏ 360: bằng nhịp lưới
   * đối soát 6 giờ (workers/stock-reconcile.ts) — trễ tới đó thì lớp này không còn
   * thêm được gì so với lưới. Đơn hàng KHÔNG đi qua hàng đợi này.
   */
  stockVerifyOldestWarnMin: 10,
  stockVerifyOldestCritMin: 360,
  /**
   * % ổ DB đã cấp (database + WAL) / % kết nối → vàng, đỏ. 60/80 là MẶC ĐỊNH TỰ CHỌN từ
   * 12/09; với ổ tự nở ở 90 % thì đỏ 80 % đọc là "ổ sắp nở — chuẩn bị sửa CURRENT_INFRA".
   */
  dbPctWarn: 60,
  dbPctCrit: 80,
  /**
   * RAM xét theo HEAP đang dùng / trần heap V8 (29/09/2026, đo prod: RSS 320–375 MB
   * trong khi heap chỉ 64/368 MB — RSS là mức đỉnh hệ điều hành còn giữ sau một
   * request nặng, không phải mức đang dùng, nên xét vàng theo RSS là báo giả).
   * 70/85 là MẶC ĐỊNH TỰ CHỌN, cùng số với lib/memory-watch.ts (V8 GC dồn dập
   * từ ~90%).
   */
  heapPctWarn: 70,
  heapPctCrit: 85,
  /**
   * RSS / RAM gói chỉ còn mức ĐỎ: sát trần gói thì Render khởi động lại tiến
   * trình bất kể heap. Giữ số 85 có từ 12/09 (mặc định tự chọn).
   */
  ramPctCrit: 85,
  connPctWarn: 60,
  connPctCrit: 80,
  /**
   * Gian MỚI rớt kết nối (disconnectedAt) trong 24h VÌ LÝ DO PHÍA SÀN ≥ N → cảnh báo
   * token/ủy quyền. Đếm theo 24h, KHÔNG đếm tổng: gian rớt lâu ngày chủ shop chưa nối
   * lại (Hi.Bé 27/09…) là việc của khách, không phải dấu hiệu nền tảng — trước 28/09
   * dấu hiệu này vàng mãi vì đếm tổng 4 gian cũ. Từ 07/11/2026 chỉ đếm lý do phía sàn
   * (hết hạn / sàn từ chối / dòng cũ chưa ghi lý do — integrations/channel-disconnect.ts):
   * khách ngắt tay hoặc xóa tài khoản (2 gian cùng lúc 07/11) chỉ liệt kê, không kéo màu.
   */
  disconnectedDelta24h: 3,
  /**
   * Cầu dao Ads đóng LIÊN TIẾP ≥ N lần (bậc hiện tại, trong 24h) → vàng. Mặc định
   * cho admin sửa: sàn thỉnh thoảng trả 429 lẻ là nhiễu (28/09: 7 lần/ngày rải
   * rác trên 7 gian), 1–2 lần chưa nói lên điều gì; ≥3 lần dồn trong 2h (bậc
   * nhân đôi) mới đáng xem lại nhịp gọi.
   */
  breakerTripsWarn24h: 3,
  /**
   * Mốc nước quét đơn (lát 3.2/3.6 giai đoạn 3, 15/10/2026): gian có mốc cũ hơn
   * N phút → vàng / đỏ. MẶC ĐỊNH TỰ CHỌN: nhịp quét nhanh giãn tối đa 60' + jitter
   * ±15% (JITTER_RATIO ở order-auto-sync) + thời gian chạy một lượt → gian im
   * ắng bình thường có mốc tới ~70–75' (prod 15/10 ngay sau deploy đã thấy 57');
   * lấy 90' để không báo vàng oan; 6 giờ = quá nửa ngày không quét được.
   */
  watermarkLagWarnMin: 90,
  watermarkLagCritMin: 360,
  /**
   * Số đơn của gói do worker đếm (lát B3, services/plan-usage.ts): thuê bao tới hạn đếm mà quá chừng này phút chưa
   * được đếm → vàng / đỏ. MẶC ĐỊNH TỰ CHỌN: worker nhặt 5 thuê bao mỗi 15 giây, hàng vài trăm dòng hết trong khoảng
   * 30 phút → 45' là đã chậm bất thường; 180' = worker đếm coi như ngừng (quá 25 giờ thì request tự đếm lại như cũ).
   */
  planUsageOverdueWarnMin: 45,
  planUsageOverdueCritMin: 180,
  /**
   * Nạp lịch sử theo mốc (lát 3.10): gian CÒN việc nạp mà mốc không lùi quá chừng này giờ = đứng
   * mốc. Anh Trung chốt 2 giờ (21/12/2026). Một lượt bình thường khoảng 1 phút và quay lại sau 30
   * giây; lượt lỗi thử lại sau 10 phút — 2 giờ là đã hơn chục lượt liền không tiến.
   */
  historyStallWarnHours: 2,
  /** Dự báo chạm mốc trong ≤ N ngày → nhắc trước. */
  etaWarnDays: 14,
} as const;

// ---------- 3. Timeline mốc ----------

/** Các đại lượng dùng làm điều kiện chạm mốc. */
export interface GrowthMetrics {
  channels: number; // gian ACTIVE (Shopee+Lazada+TikTok, không tính Offline)
  owners: number; // chủ shop
  ordersPerDay: number; // TB 7 ngày
  dbPct: number; // % ổ DB đã cấp (database + WAL)
  ramPct: number; // % RAM gói
  connPct: number; // % kết nối gói
  /** Gian Shopee ACTIVE nối app Hubsell Ads — mẫu số quota Ads API (quota tính theo app). 19/10/2026. */
  shopeeAdsShops: number;
}

export type MetricKey = keyof GrowthMetrics;

export interface MilestoneCondition {
  metric: MetricKey;
  gte: number;
}

export interface MilestoneUpgrade {
  what: string;
  usdPerMonth: number;
}

export interface CapacityMilestone {
  key: string;
  title: string;
  /** Chạm khi BẤT KỲ điều kiện nào đúng. Rỗng = mốc hiện tại (M0). */
  conditions: MilestoneCondition[];
  upgrades: MilestoneUpgrade[];
  checklist: string[];
  note?: string;
}

export const CAPACITY_MILESTONES: CapacityMilestone[] = [
  {
    key: "M0",
    title: "Khởi động (shop nhà + reviewer ISV)",
    conditions: [],
    upgrades: [],
    checklist: [
      "ISV Shopee được duyệt → Go-Live app Hubsell Ads → 3 shop nhà ủy quyền lại",
      "Ticket quota: Shopee trả lời 10/10 không công khai số (ADS_APP_QPS=3 tự chọn, giữ); Lazada #58082 chưa trả lời → ADS_PULSE_LAZADA_MINUTES giữ 60",
      "Gỡ liên kết trùng shop nhà ở nick test (GIỮ admin@hubsell.vn)",
    ],
  },
  {
    key: "M1",
    title: "20 gian / 500 đơn-ngày — tách worker, lên gói trả phí",
    // Anh Trung 12/09: "một khách ngày vài nghìn đơn là cũng chết dở" → mọi mốc
    // đều phải có điều kiện ĐƠN/NGÀY, chạm 1 trong 2 (gian HOẶC đơn) là đủ.
    conditions: [
      { metric: "channels", gte: 20 },
      { metric: "ordersPerDay", gte: 500 },
      { metric: "owners", gte: 50 },
      { metric: "dbPct", gte: 60 },
    ],
    upgrades: [
      { what: "Render web Starter (512MB, không ngủ)", usdPerMonth: 7 },
      { what: "Render Background Worker Starter (HUBSELL_ROLE=worker)", usdPerMonth: 7 },
      { what: "Supabase Pro (8GB DB, backup hàng ngày, pooler)", usdPerMonth: 25 },
    ],
    checklist: [
      "Tạo service hubsell-worker-sg, copy env, HUBSELL_ROLE=worker; web đặt HUBSELL_ROLE=web (docs/DEPLOY-RENDER-SUPABASE.md Bước 2b)",
      "Thêm connection_limit=5&pool_timeout=30 vào DATABASE_URL",
      "Bật backup hàng ngày Supabase; ghi lịch restore thử",
      "Cập nhật CURRENT_INFRA trong config/capacity-plan.ts",
    ],
  },
  {
    key: "M2",
    title: "100 gian / 2.000 đơn-ngày — worker 2GB, cảnh báo ra ngoài",
    conditions: [
      { metric: "channels", gte: 100 },
      { metric: "ordersPerDay", gte: 2000 },
      { metric: "ramPct", gte: 80 },
    ],
    upgrades: [{ what: "Worker Standard (2GB RAM, 1 CPU)", usdPerMonth: 25 }],
    checklist: [
      "AUTO_SYNC_CONCURRENCY=6 trên worker (env Render, anh đặt tay cùng NODE_HEAP_MB=1536 khi nâng Standard 2 GB)",
      "Upsert hiệu suất ads theo lô (createMany/onConflict) thay từng dòng — XONG 21/10 (integrations/ads-perf-batch.ts, 3 sàn)",
      "Webhook Lazada vào hàng đợi bền như Shopee — XONG 01/10 (docs/HANG-DOI-BEN.md)",
      "Rà index Order(channelId, createdAt), OrderItem(orderId) — ĐÃ CÓ trong schema (rà 21/10)",
    ],
  },
  {
    key: "M3",
    title: "500 gian / 10.000 đơn-ngày — DB compute + 2 worker",
    conditions: [
      { metric: "channels", gte: 500 },
      { metric: "ordersPerDay", gte: 10000 },
      { metric: "connPct", gte: 80 },
      { metric: "dbPct", gte: 70 },
    ],
    upgrades: [
      { what: "Supabase compute Small → Medium", usdPerMonth: 60 },
      { what: "Render web Standard", usdPerMonth: 25 },
      { what: "Render Key Value (Redis) cho token bucket + cầu dao toàn cục", usdPerMonth: 10 },
    ],
    checklist: [
      "2 worker instance (claim theo vé đã sẵn) — chia ADS_APP_QPS đều",
      "Retention đơn 1 năm + rollup tháng (hubsell-data-retention)",
      "Log cleanup 7 ngày cho mọi bảng log",
      "Chuyển token bucket/cầu dao sang Redis",
    ],
  },
  {
    key: "M4",
    title: "1.000 gian / 30.000 đơn-ngày — replica đọc, queue riêng, người trực",
    conditions: [
      { metric: "channels", gte: 1000 },
      { metric: "ordersPerDay", gte: 30000 },
    ],
    upgrades: [
      { what: "Supabase Team + read replica", usdPerMonth: 599 },
      { what: "Render worker Pro (4GB) ×2", usdPerMonth: 170 },
    ],
    checklist: [
      "Báo cáo/P&L/Tổng quan đọc từ replica",
      "Thay setInterval bằng queue có ưu tiên (pg-boss) cho mọi worker",
      "SLA nội bộ + lịch trực sự cố; runbook",
      "Lazada ads: tính năng có điều kiện nếu quota không được nâng",
    ],
  },
  {
    key: "M5",
    title: "5.000 gian / 100.000 đơn-ngày — tách worker theo sàn, APM",
    conditions: [
      { metric: "channels", gte: 5000 },
      { metric: "ordersPerDay", gte: 100000 },
    ],
    upgrades: [{ what: "Nhiều instance web + worker theo sàn; APM (Sentry/Datadog)", usdPerMonth: 400 }],
    checklist: [
      "Worker riêng cho Shopee / Lazada / TikTok, rate limit theo tenant",
      "APM + tracing; dashboard SLO",
    ],
  },
  {
    key: "M6",
    title: "10.000 gian / 300.000 đơn-ngày — tách đọc/ghi, partition theo tháng",
    conditions: [
      { metric: "channels", gte: 10000 },
      { metric: "ordersPerDay", gte: 300000 },
    ],
    upgrades: [{ what: "Postgres partition Order/OrderItem theo tháng; DB đọc/ghi tách", usdPerMonth: 1500 }],
    checklist: ["Kiến trúc lại đơn/kho theo shard", "SRE trực 24/7"],
  },
];

// ---------- 3b. Mốc QUOTA ADS Shopee (docs/ADS-NHIP-CANH-BAO.md 13.5, anh Trung chốt 17/10/2026) ----------
//
// Chuỗi RIÊNG, không nằm trong timeline M0–M6: đếm theo gian Shopee nối app Hubsell Ads
// vì quota Ads API tính theo app, không theo tổng gian. ADS_APP_QPS=3 ≈ 260.000 lệnh/ngày
// ≈ ~1.000 gian ở nhịp xung 30' — các mốc là % của sức chứa đó. Đ0/Đ1 đo theo thời gian
// (sổ tay), không theo gian nên không có ở đây. Đ3 phải MỞ TICKET ở nửa đường vì lần trước
// Shopee trả lời sau ~4 tuần (12/09 → 10/10).
export const ADS_QUOTA_MILESTONES: CapacityMilestone[] = [
  {
    key: "D2",
    title: "Đ2 · 200 gian Shopee chạy Ads (~20 % sức chứa quota) — đo AIMD",
    conditions: [{ metric: "shopeeAdsShops", gte: 200 }],
    upgrades: [],
    checklist: [
      "Đọc log 429 7 ngày: tốc độ AIMD có dao động không, độ trễ xung nhóm 1 (gian bật Trợ lý + đang tiêu tiền)",
      "Chỉnh ADS_AIMD_DECREASE / ADS_AIMD_INCREASE_PCT / ADS_AIMD_TRIGGER / ADS_PULSE_DEADLINE_X (bảng 13.4) — chỉ đổi env",
    ],
  },
  {
    key: "D3",
    title: "Đ3 · 500 gian Shopee chạy Ads (~50 %) — MỞ TICKET Shopee xin nâng quota",
    conditions: [{ metric: "shopeeAdsShops", gte: 500 }],
    upgrades: [],
    checklist: [
      "Mở ticket Shopee Open Platform xin nâng quota Ads API cho app 2040029, kèm log 429 có request_id + nhu cầu/quota thật",
      "Ghi số nhu cầu / quota vào docs/ADS-NHIP-CANH-BAO.md 13.5 và memory hubsell-api-quota-san",
    ],
  },
  {
    key: "D4",
    title: "Đ4 · 800 gian Shopee chạy Ads (~80 %) — giãn nhịp tự động phải đang chạy",
    conditions: [{ metric: "shopeeAdsShops", gte: 800 }],
    upgrades: [],
    checklist: [
      "Kiểm giãn nhịp tự động (ADS_DEMAND_STRETCH_PCT) có kích hoạt đúng: nhóm 3 rồi nhóm 2 giãn, nhóm 1 giữ nhịp",
      "Quota chưa được nâng → báo anh Trung quyết (tính năng có điều kiện / nâng ADS_APP_QPS theo trả lời sàn)",
    ],
  },
];

/** Mốc quota Ads kế tiếp chưa chạm (theo thứ tự Đ2 → Đ3 → Đ4); null = đã qua Đ4. */
export function nextAdsQuotaMilestone(g: GrowthMetrics): CapacityMilestone | null {
  return ADS_QUOTA_MILESTONES.find((m) => !isMilestoneReached(m, g)) ?? null;
}

/** Mọi mốc HQ cho phép tick "đã làm" (route admin-health). */
export const ALL_MILESTONES: CapacityMilestone[] = [...CAPACITY_MILESTONES, ...ADS_QUOTA_MILESTONES];

// ---------- 4. Hàm thuần ----------

/** Điều kiện nào của mốc đang thỏa với số hiện tại. */
export function metConditions(m: CapacityMilestone, g: GrowthMetrics): MilestoneCondition[] {
  return m.conditions.filter((c) => g[c.metric] >= c.gte);
}

export function isMilestoneReached(m: CapacityMilestone, g: GrowthMetrics): boolean {
  return m.conditions.length === 0 || metConditions(m, g).length > 0;
}

/**
 * Mốc "đang ở" = mốc CAO NHẤT đã chạm (chạm mốc cao thì các mốc thấp coi như
 * đã chạm — một khách 3.000 đơn/ngày với 5 gian đứng ở M2 dù M1 tính theo gian
 * chưa tới); mốc kế tiếp = mốc ngay sau mốc đang ở.
 */
export function locateOnTimeline(g: GrowthMetrics): { current: CapacityMilestone; next: CapacityMilestone | null } {
  let idx = 0;
  CAPACITY_MILESTONES.forEach((m, i) => {
    if (isMilestoneReached(m, g)) idx = i;
  });
  return { current: CAPACITY_MILESTONES[idx], next: CAPACITY_MILESTONES[idx + 1] ?? null };
}

/** Mốc này coi như đã chạm nếu chính nó HOẶC bất kỳ mốc cao hơn đã chạm. */
export function isMilestoneReachedOrPassed(m: CapacityMilestone, g: GrowthMetrics): boolean {
  const i = CAPACITY_MILESTONES.findIndex((x) => x.key === m.key);
  return CAPACITY_MILESTONES.slice(i).some((x) => isMilestoneReached(x, g));
}

/** Điểm dữ liệu theo ngày cho hồi quy (t = ngày, v = giá trị). */
export interface TrendPoint {
  t: number; // ms epoch
  v: number;
}

/** Tối thiểu số điểm để dự báo. */
export const MIN_TREND_POINTS = 7;

/**
 * Hồi quy tuyến tính đơn giản → tốc độ tăng/ngày. Trả null khi thiếu dữ liệu
 * hoặc không tăng (slope ≤ 0 → không bao giờ chạm theo xu hướng hiện tại).
 */
export function slopePerDay(points: TrendPoint[]): number | null {
  if (points.length < MIN_TREND_POINTS) return null;
  const day = 24 * 60 * 60 * 1000;
  const xs = points.map((p) => p.t / day);
  const ys = points.map((p) => p.v);
  const n = xs.length;
  const mx = xs.reduce((a, b) => a + b, 0) / n;
  const my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i] - mx) * (ys[i] - my);
    den += (xs[i] - mx) ** 2;
  }
  if (den === 0) return null;
  const slope = num / den;
  return slope > 0 ? slope : null;
}

/** Số ngày nữa để giá trị hiện tại chạm `target` theo tốc độ `slope`/ngày. */
export function daysToReach(current: number, target: number, slope: number | null): number | null {
  if (current >= target) return 0;
  if (slope == null || slope <= 0) return null;
  return Math.ceil((target - current) / slope);
}

export interface MilestoneEta {
  milestone: CapacityMilestone;
  /** Ngày sớm nhất chạm bất kỳ điều kiện nào (null = không dự báo được). */
  days: number | null;
  /** Điều kiện sẽ chạm sớm nhất. */
  by: MilestoneCondition | null;
}

/**
 * ETA của mốc kế tiếp: từng điều kiện tính ngày theo xu hướng của đại lượng
 * đó, lấy sớm nhất. `trends` = slope/ngày theo metric (null = không tăng).
 */
export function milestoneEta(
  m: CapacityMilestone,
  g: GrowthMetrics,
  trends: Partial<Record<MetricKey, number | null>>
): MilestoneEta {
  let best: { days: number; by: MilestoneCondition } | null = null;
  for (const c of m.conditions) {
    const d = daysToReach(g[c.metric], c.gte, trends[c.metric] ?? null);
    if (d == null) continue;
    if (!best || d < best.days) best = { days: d, by: c };
  }
  return { milestone: m, days: best?.days ?? null, by: best?.by ?? null };
}

/** Nhãn tiếng Việt của metric (dùng chung worker + FE). */
export const METRIC_LABEL: Record<MetricKey, string> = {
  channels: "gian hoạt động",
  owners: "chủ shop",
  ordersPerDay: "đơn/ngày",
  dbPct: "% dung lượng DB",
  ramPct: "% RAM",
  connPct: "% kết nối DB",
  shopeeAdsShops: "gian Shopee nối Hubsell Ads",
};

export type SignalLevel = "ok" | "warn" | "crit";

/**
 * % ổ DB đã dùng = (database + WAL) / ổ đã cấp — cùng cách Supabase vẽ thẻ Disk (thiếu phần
 * "System" ~0,2 GB không đọc được bằng SQL). WAL null (vai DB không được gọi pg_ls_waldir)
 * → chỉ tính database. Ổ ≤ 0 → null.
 */
export function dbDiskPct(dbMb: number | null, walMb: number | null, diskMb: number): number | null {
  if (dbMb == null || !(diskMb > 0)) return null;
  return Math.round(((dbMb + Math.max(0, walMb ?? 0)) / diskMb) * 100);
}

/** Xếp mức theo 2 ngưỡng vàng/đỏ. */
export function levelFor(value: number, warn: number, crit: number): SignalLevel {
  if (value >= crit) return "crit";
  if (value >= warn) return "warn";
  return "ok";
}

/**
 * Mức của dấu hiệu RAM: vàng/đỏ theo % heap đang dùng; RSS chỉ kéo lên ĐỎ khi
 * sát trần gói. heapPct null (không đọc được trần heap) → chỉ xét RSS.
 */
export function ramLevel(heapPct: number | null, rssPct: number): SignalLevel {
  if (rssPct >= HEALTH_THRESHOLDS.ramPctCrit) return "crit";
  if (heapPct == null) return "ok";
  return levelFor(heapPct, HEALTH_THRESHOLDS.heapPctWarn, HEALTH_THRESHOLDS.heapPctCrit);
}
