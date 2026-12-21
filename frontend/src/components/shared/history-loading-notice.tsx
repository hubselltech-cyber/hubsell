"use client";

import { useQuery } from "@tanstack/react-query";

import { fetchChannels, type ChannelFilterQuery } from "@/lib/api";
import type { DateRange } from "@/lib/date-range";
import { channelsStillLoading, historyDayMonth, isHistoryLoading } from "@/lib/history-loading";
import { qk } from "@/lib/query-keys";

/** Còn gian đang nạp thì hỏi lại danh sách gian mỗi chừng này — nạp xong dòng báo tự mất. */
const POLL_MS = 60_000;

/**
 * MỘT dòng báo trên báo cáo khi gian trong bộ lọc còn đang nạp đơn cũ (lát 3.10c,
 * docs/DONG-BO-GIAI-DOAN-3.md mục 10.9 — anh Trung chốt câu chữ 21/12/2026): khách
 * mới nối gian mở báo cáo thấy ngày trống thì biết là đang tải, không phải lỗi.
 * Không chặn, không popup; nạp xong tự mất. Dùng chung bộ nhớ đệm /api/channels
 * với <ChannelFilter> — chỉ hỏi lại định kỳ khi thật sự còn gian đang nạp.
 */
export function HistoryLoadingNotice({ range, channel }: { range: DateRange; channel?: ChannelFilterQuery }) {
  const { data } = useQuery({
    queryKey: qk.channels(),
    queryFn: () => fetchChannels(),
    staleTime: 5 * 60_000,
    retry: false,
    refetchInterval: (q) => ((q.state.data ?? []).some((c) => isHistoryLoading(c.history)) ? POLL_MS : false),
  });
  const { orders, fees } = channelsStillLoading(data ?? [], range, channel);
  if (orders.length === 0 && fees.length === 0) return null;

  let text: string;
  if (orders.length === 1) {
    text = `Đang tải đơn cũ của gian ${orders[0].shopName} — đã có từ ngày ${historyDayMonth(orders[0].history!.coveredFromAt!)}.`;
  } else if (orders.length > 1) {
    // Nhiều gian: nêu gian nạp CHẬM nhất (mốc mới nhất) — từ ngày đó trở đi mọi gian đều đã có đơn.
    const latest = orders.reduce((a, b) =>
      new Date(a.history!.coveredFromAt!).getTime() >= new Date(b.history!.coveredFromAt!).getTime() ? a : b
    );
    text = `Đang tải đơn cũ của ${orders.length} gian — mọi gian đã có từ ngày ${historyDayMonth(latest.history!.coveredFromAt!)}.`;
  } else if (fees.length === 1) {
    text = `Đơn cũ của gian ${fees[0].shopName} đã tải xong, đang cập nhật phí thật của sàn — phí và lợi nhuận các ngày cũ có thể còn thay đổi.`;
  } else {
    text = `Đơn cũ của ${fees.length} gian đã tải xong, đang cập nhật phí thật của sàn — phí và lợi nhuận các ngày cũ có thể còn thay đổi.`;
  }
  return (
    <p
      role="status"
      className="rounded-md border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-sm text-sky-700"
    >
      {text}
    </p>
  );
}
