"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { formatNumber } from "@/lib/format";
import { TABLE_PAGE_SIZE_DEFAULT, TABLE_PAGE_SIZES, normalizePageSize, pagerNeeded } from "@/lib/paging";

/**
 * Nhớ số dòng mỗi trang theo trình duyệt (cùng cách bảng Tổng kho). Đọc SAU khi gắn trang để bản dựng sẵn trên máy
 * chủ và bản trên trình duyệt không lệch nhau.
 */
export function useStoredPageSize(storageKey: string): [number, (n: number) => void] {
  const [pageSize, setPageSize] = React.useState<number>(TABLE_PAGE_SIZE_DEFAULT);
  React.useEffect(() => {
    try {
      setPageSize(normalizePageSize(localStorage.getItem(storageKey)));
    } catch {
      // Trình duyệt chặn localStorage → dùng mức mặc định.
    }
  }, [storageKey]);
  const change = React.useCallback(
    (n: number) => {
      setPageSize(n);
      try {
        localStorage.setItem(storageKey, String(n));
      } catch {
        // Không lưu được cũng không sao: lần sau về mức mặc định.
      }
    },
    [storageKey]
  );
  return [pageSize, change];
}

/**
 * CHÂN BẢNG PHÂN TRANG — cùng dáng với Lãi/Lỗ thực hiện, Nhật ký kho: trái "Hiển thị [20] dòng/trang · N … · trang
 * x/y", phải "Trang trước / Trang sau". `unit` là tên thứ đang đếm ("khách", "dòng", "nhà cung cấp").
 * `totalCapped` = máy chủ chỉ lật tới trần → hiện "N+" và nói rõ cách xem phần còn lại.
 * Bảng ngắn (không quá 20 dòng — mức trang nhỏ nhất) thì không bày chân bảng: không có gì để lật hay để chọn.
 */
export function TablePager({
  page,
  pageCount,
  pageSize,
  total,
  totalCapped = false,
  unit,
  busy = false,
  onPage,
  onPageSize,
}: {
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  totalCapped?: boolean;
  unit: string;
  busy?: boolean;
  onPage: (page: number) => void;
  onPageSize: (pageSize: number) => void;
}) {
  const lastPage = Math.max(1, pageCount);
  if (!pagerNeeded(total, totalCapped)) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3" data-testid="table-pager">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted-foreground">Hiển thị</span>
        <NativeSelect className="w-20" aria-label="Số dòng mỗi trang" value={String(pageSize)} onChange={(e) => onPageSize(Number(e.target.value))}>
          {TABLE_PAGE_SIZES.map((n) => (
            <option key={n} value={n}>
              {n}
            </option>
          ))}
        </NativeSelect>
        <span className="text-sm tabular-nums text-muted-foreground">
          dòng/trang ·{" "}
          {totalCapped ? (
            <span title={`Bảng lật tới ${formatNumber(total)} ${unit} đầu. Muốn xem phần còn lại, dùng ô tìm.`}>
              {formatNumber(total)}+ {unit}
            </span>
          ) : (
            <>
              {formatNumber(total)} {unit}
            </>
          )}{" "}
          · trang {formatNumber(Math.min(page, lastPage))}/{formatNumber(lastPage)}
        </span>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1 || busy} onClick={() => onPage(page - 1)}>
          <ChevronLeft className="size-4" />
          Trang trước
        </Button>
        <Button variant="outline" size="sm" disabled={page >= lastPage || busy} onClick={() => onPage(page + 1)}>
          Trang sau
          <ChevronRight className="size-4" />
        </Button>
      </div>
    </div>
  );
}
