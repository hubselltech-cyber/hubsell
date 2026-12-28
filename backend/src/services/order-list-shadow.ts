// ============================================================
// CHẠY BÓNG NHÓM ĐƠN GHIM (28/12/2026, lát L1 của docs/GIAM-TAI-DOC-DATABASE-THIET-KE.md)
//
// Khi ORDER_LIST_PINNED_MODE = shadow, màn Đơn hàng vẫn trả theo đường Prisma cũ; ở MỘT PHẦN lượt, sau khi đã trả
// lời khách, tệp này chạy thêm đường mới (pinnedOrderCount + pinnedOrderIdsPage) với đúng bộ lọc đó và so:
//   · số đơn ghim                         · id của trang ghim, đúng thứ tự
// Lệch thì ghi một dòng `[Đơn ghim bóng] LỆCH …`; mười phút một lần ghi dòng tổng. Không bao giờ ném lỗi ra ngoài,
// không đổi gì trong câu trả lời.
//
// Hai đường chạy cách nhau vài chục mili giây nên một đơn vừa đổi trạng thái giữa hai câu có thể làm lệch một lượt;
// đọc số phải xem dòng LỆCH có lặp lại với cùng bộ lọc không.
//
// Hai chốt an toàn (lượt rà 28/12):
//   · Đường mới CẦN chỉ mục "Order_list_cells_idx". Chưa có chỉ mục mà chạy đường mới thì nó đi hết đơn của shop như
//     đường cũ (đo ở máy: 31.000 trang), chạy bóng là tốn gấp đôi. Nên công tắc chỉ có hiệu lực khi chỉ mục đã hợp lệ
//     (effectivePinnedMode) — bật sớm cũng vẫn chạy đường cũ. Hỏi pg_index mỗi 10 phút, chưa có thì mỗi phút.
//   · Mỗi lúc chỉ MỘT lượt so đang chạy. Lượt so chạy sau khi đã trả lời khách nên cổng theo shop không thấy nó; lúc
//     bể kết nối đang căng thì bỏ lượt so, không xếp hàng thêm.
//
// Bộ đếm và các cờ nằm trong RAM của tiến trình web: chỉ là số để ghi log / bộ đệm một câu hỏi tới danh mục hệ thống,
// mất khi khởi động lại là vô hại.
// ============================================================

import type { ChannelScope } from "../lib/channel-filter";
import { prisma } from "../lib/prisma";
import { type OrderListFilters, type OrderListSort, type PinnedMode, orderListPinnedMode, pinnedOrderCount, pinnedOrderIdsPage } from "./order-list";

/** So ở 1 / 5 số lượt (số tự chọn: vài nghìn lượt so mỗi ngày, tải thêm không đáng kể). */
export const PINNED_SHADOW_SAMPLE = 0.2;
const SUMMARY_EVERY_MS = 10 * 60 * 1000;
/** Trần dòng LỆCH chi tiết mỗi kỳ tổng — đủ để tra, không ngập log. */
const MISMATCH_LINES_PER_WINDOW = 20;

/** Số lượt so được chạy cùng lúc. */
const MAX_SHADOW_INFLIGHT = 1;
/** Chỉ mục mà đường mới của nhóm ghim cần (định nghĩa ở services/online-index.ts). */
const PINNED_INDEX = "Order_list_cells_idx";
const INDEX_RECHECK_READY_MS = 10 * 60 * 1000;
const INDEX_RECHECK_MISSING_MS = 60 * 1000;

const tally = { compared: 0, matched: 0, mismatched: 0, errors: 0, detailLines: 0 };
let summaryTimer: NodeJS.Timeout | null = null;
let shadowInflight = 0;
const indexCheck = { ready: false, at: 0, running: false };

/** Hỏi database: chỉ mục của đường mới đã có và hợp lệ chưa. Lỗi thì giữ kết quả cũ. */
export async function refreshPinnedIndexReady(): Promise<boolean> {
  if (indexCheck.running) return indexCheck.ready;
  indexCheck.running = true;
  try {
    const rows = await prisma.$queryRaw<{ ok: boolean }[]>`
      SELECT (i.indisvalid AND i.indisready) AS ok
      FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relname = ${PINNED_INDEX} AND n.nspname = current_schema()`;
    const ready = rows[0]?.ok === true;
    if (ready !== indexCheck.ready) console.log(`[Đơn ghim] chỉ mục "${PINNED_INDEX}" ${ready ? "ĐÃ CÓ — công tắc ORDER_LIST_PINNED_MODE có hiệu lực" : "KHÔNG còn hợp lệ — về đường cũ"}`);
    indexCheck.ready = ready;
    indexCheck.at = Date.now();
  } catch {
    indexCheck.at = Date.now();
  } finally {
    indexCheck.running = false;
  }
  return indexCheck.ready;
}

/** Chỉ mục đã sẵn sàng chưa (đọc bộ đệm; tới hạn thì hỏi lại ở nền, không chặn request). */
export function pinnedIndexReady(now: number = Date.now()): boolean {
  const maxAge = indexCheck.ready ? INDEX_RECHECK_READY_MS : INDEX_RECHECK_MISSING_MS;
  if (!indexCheck.running && now - indexCheck.at > maxAge) void refreshPinnedIndexReady();
  return indexCheck.ready;
}

/**
 * Mức THẬT SỰ chạy của nhóm ghim: công tắc ORDER_LIST_PINNED_MODE, nhưng `shadow` / `sql` chỉ có hiệu lực khi chỉ mục
 * đã hợp lệ. `ready` để test truyền thẳng.
 */
export function effectivePinnedMode(env: NodeJS.ProcessEnv = process.env, ready?: boolean): PinnedMode {
  const mode = orderListPinnedMode(env);
  if (mode === "legacy") return mode;
  return (ready ?? pinnedIndexReady()) ? mode : "legacy";
}

function ensureSummaryTimer(): void {
  if (summaryTimer) return;
  summaryTimer = setInterval(() => {
    if (tally.compared > 0 || tally.errors > 0) {
      console.log(
        `[Đơn ghim bóng] 10 phút: ${tally.compared} lượt so · KHỚP ${tally.matched} · LỆCH ${tally.mismatched} · lỗi ${tally.errors}`
      );
    }
    tally.compared = tally.matched = tally.mismatched = tally.errors = tally.detailLines = 0;
  }, SUMMARY_EVERY_MS);
  summaryTimer.unref();
}

export interface PinnedShadowInput {
  scope: ChannelScope;
  filters: OrderListFilters;
  offset: number;
  pageSize: number;
  sort: OrderListSort;
  /** Kết quả của đường cũ trong chính lượt này. */
  legacyTotal: number;
  legacyIds: string[];
}

export type PinnedShadowVerdict = { ok: true } | { ok: false; why: string };

/** So kết quả hai đường — hàm thuần để test. */
export function comparePinned(legacy: { total: number; ids: string[] }, next: { total: number; ids: string[] }): PinnedShadowVerdict {
  if (legacy.total !== next.total) return { ok: false, why: `số đơn ghim cũ ${legacy.total} / mới ${next.total}` };
  if (legacy.ids.length !== next.ids.length) return { ok: false, why: `số dòng trang cũ ${legacy.ids.length} / mới ${next.ids.length}` };
  const at = legacy.ids.findIndex((id, i) => id !== next.ids[i]);
  return at === -1 ? { ok: true } : { ok: false, why: `khác id ở vị trí ${at}: cũ ${legacy.ids[at]} / mới ${next.ids[at]}` };
}

/** Lượt này có so không: theo tỉ lệ mẫu, và chỉ khi chưa có lượt so nào đang chạy. `inflight` để test truyền thẳng. */
export function shouldShadowPinned(random: number = Math.random(), inflight: number = shadowInflight): boolean {
  return inflight < MAX_SHADOW_INFLIGHT && random < PINNED_SHADOW_SAMPLE;
}

/** Chạy đường mới và so. Gọi KHÔNG await sau khi đã trả lời khách. Không ném. */
export async function shadowComparePinned(input: PinnedShadowInput): Promise<PinnedShadowVerdict | null> {
  ensureSummaryTimer();
  shadowInflight++;
  try {
    const total = await pinnedOrderCount(input.scope, input.filters);
    const ids =
      input.offset >= total ? [] : await pinnedOrderIdsPage(input.scope, input.filters, input.offset, input.pageSize, input.sort);
    const verdict = comparePinned({ total: input.legacyTotal, ids: input.legacyIds }, { total, ids });
    tally.compared++;
    if (verdict.ok) {
      tally.matched++;
    } else {
      tally.mismatched++;
      if (tally.detailLines < MISMATCH_LINES_PER_WINDOW) {
        tally.detailLines++;
        const f = input.filters;
        console.warn(
          `[Đơn ghim bóng] LỆCH chủ shop …${input.scope.userId.slice(-6)}: ${verdict.why} · trạng thái ${f.shippingStatus ?? "-"} · hãng ${f.carrier ?? "-"} · ` +
            `in ${f.printed ?? "-"} · loại ${f.orderType ?? "-"} · đặt trước ${f.preOrder ?? "-"} · hoàn ${f.returnStatus ?? "-"} · xin hủy ${f.cancelRequested ? 1 : 0} · ` +
            `tìm ${f.search ? "có" : "-"} · xếp ${input.sort} · từ ${input.offset} lấy ${input.pageSize}`
        );
      }
    }
    return verdict;
  } catch (err) {
    tally.errors++;
    if (tally.detailLines < MISMATCH_LINES_PER_WINDOW) {
      tally.detailLines++;
      console.warn(`[Đơn ghim bóng] LỖI đường mới: ${String((err as Error)?.message ?? err).slice(0, 300)}`);
    }
    return null;
  } finally {
    shadowInflight--;
  }
}
