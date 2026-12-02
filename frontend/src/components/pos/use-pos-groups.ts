"use client";

import * as React from "react";
import { keepPreviousData, useInfiniteQuery } from "@tanstack/react-query";

import { ApiError, fetchPosGroups, type PosGroup } from "@/lib/api";
import { qk } from "@/lib/query-keys";

/** Gõ ít hơn ngần này ký tự thì chưa tìm (1 ký tự khớp gần hết danh mục — tốn database mà không giúp gì). */
export const POS_SEARCH_MIN_CHARS = 2;
/** Chờ ngần này sau phím cuối mới gọi máy chủ — gõ liền một từ chỉ tốn một lượt tìm. Mức tự chọn. */
export const POS_SEARCH_DEBOUNCE_MS = 250;

/** Ô tìm (gõ từng phím) → từ khóa thật sự gửi máy chủ: đã chờ ngừng gõ, đủ dài; chưa đủ thì là "" (lưới mặc định). */
export function usePosSearchTerm(text: string): string {
  const wanted = text.trim().length >= POS_SEARCH_MIN_CHARS ? text.trim() : "";
  const [term, setTerm] = React.useState(wanted);
  React.useEffect(() => {
    // Xóa ô tìm thì về lưới mặc định NGAY, không chờ.
    if (wanted === "") {
      setTerm("");
      return;
    }
    const t = window.setTimeout(() => setTerm(wanted), POS_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(t);
  }, [wanted]);
  return term;
}

/**
 * Các thẻ hàng của lưới, mỗi lượt 20 thẻ (thu ngân bấm "Xem thêm" mới tải lượt kế). Đổi từ khóa thì lượt gọi cũ bị HỦY (React Query truyền
 * `signal` xuống fetch) và thẻ cũ ở lại trên màn cho tới khi có kết quả mới — lưới không nháy trắng giữa hai phím.
 */
export function usePosGroups(term: string, enabled: boolean) {
  const query = useInfiniteQuery({
    queryKey: qk.posGroups(term),
    queryFn: ({ pageParam, signal }) => fetchPosGroups({ q: term, offset: pageParam }, signal),
    initialPageParam: 0,
    getNextPageParam: (last) => last.nextOffset ?? undefined,
    enabled,
    staleTime: 15_000,
    placeholderData: keepPreviousData,
    // Lỗi quyền / phiên thì thử lại vô ích; lỗi mạng thử lại một lần.
    retry: (count, err) => !(err instanceof ApiError && err.status >= 400 && err.status < 500) && count < 1,
  });

  const groups = React.useMemo(() => {
    // Trang sau có thể lặp một thẻ của trang trước khi danh mục vừa đổi giữa hai lượt kéo → bỏ trùng theo khóa.
    const seen = new Set<string>();
    const out: PosGroup[] = [];
    for (const page of query.data?.pages ?? []) {
      for (const g of page.groups) {
        if (seen.has(g.key)) continue;
        seen.add(g.key);
        out.push(g);
      }
    }
    return out;
  }, [query.data]);

  const pages = query.data?.pages;
  return {
    groups,
    /** Tải lần đầu, chưa có gì để hiện. */
    loading: query.isPending && enabled,
    /** Đang hiện kết quả của từ khóa TRƯỚC trong lúc chờ từ khóa mới. */
    stale: query.isPlaceholderData,
    fetchingMore: query.isFetchingNextPage,
    hasMore: query.hasNextPage,
    /** Còn hàng nhưng đã chạm trần cuộn — phải gõ tìm. */
    capped: pages ? pages[pages.length - 1].capped : false,
    error: query.error,
    loadMore: query.fetchNextPage,
    refetch: query.refetch,
  };
}

export type PosGroupsView = ReturnType<typeof usePosGroups>;
