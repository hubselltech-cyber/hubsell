"use client";

import * as React from "react";

import { Textarea } from "@/components/ui/textarea";
import type { PrintTemplate } from "@/lib/api";
import { BLOCK_OPTIONS, ITEM_SKU_NOTE, TABLE_COLUMNS } from "@/lib/print-template";
import { TEXT_SUB } from "@/lib/typography";
import { cn } from "@/lib/utils";

/**
 * "IN NHỮNG GÌ" — danh sách ô tích của mẫu chú thích (docs/CHU-THICH-VAN-DON-KHAO-SAT.md mục
 * 10.14). Mỗi ô một dòng chú nói LUÔN khi nào in; bảng sản phẩm có bốn ô cột con; cuối cùng là
 * dòng nhắn của shop. Không có ô "in ở đâu": chỗ in do Hubsell đo theo tem từng sàn.
 */

function CheckRow({
  checked,
  disabled,
  title,
  hint,
  onChange,
  children,
}: {
  checked: boolean;
  disabled: boolean;
  title: string;
  hint: string;
  onChange: (next: boolean) => void;
  children?: React.ReactNode;
}) {
  return (
    <div className="py-3 first:pt-0 last:pb-0">
      <label className={cn("flex cursor-pointer items-start gap-3", disabled && "cursor-not-allowed opacity-60")}>
        <input
          type="checkbox"
          className="mt-0.5 size-4 shrink-0 accent-primary"
          checked={checked}
          disabled={disabled}
          onChange={(e) => onChange(e.target.checked)}
        />
        <span className="grid min-w-0 gap-0.5 text-sm">
          <span>{title}</span>
          <span className={TEXT_SUB}>{hint}</span>
        </span>
      </label>
      {children}
    </div>
  );
}

export function BlockList({
  value,
  onChange,
  disabled,
  messageMax,
}: {
  value: PrintTemplate;
  onChange: (next: PrintTemplate) => void;
  disabled: boolean;
  messageMax: number;
}) {
  const table = value.pickTable;
  const messageLength = [...value.shopMessage].length;
  return (
    <div className="divide-y">
      <CheckRow
        checked={table.on}
        disabled={disabled}
        title="Bảng sản phẩm cần nhặt"
        hint="In tên sản phẩm, phân loại rồi tới SKU; dài thì tự xuống dòng, SKU luôn in đủ. Đơn nhiều sản phẩm tự co chữ; vẫn không vừa thì in thêm tờ kèm"
        onChange={(on) => onChange({ ...value, pickTable: { ...table, on } })}
      >
        {table.on && (
          <div className="mt-2.5 flex flex-wrap gap-x-5 gap-y-2 pl-7">
            {TABLE_COLUMNS.map((col) => (
              <label
                key={col.key}
                className={cn("flex cursor-pointer items-center gap-2 text-sm", disabled && "cursor-not-allowed opacity-60")}
              >
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={Boolean(table[col.key])}
                  disabled={disabled}
                  onChange={(e) => onChange({ ...value, pickTable: { ...table, [col.key]: e.target.checked } })}
                />
                {col.title}
              </label>
            ))}
            {table.itemSku && <p className={cn(TEXT_SUB, "basis-full")}>{ITEM_SKU_NOTE}</p>}
            {table.location && (
              <p className={cn(TEXT_SUB, "basis-full")}>Vị trí kệ chỉ có chữ khi shop dùng Vị trí chứa hàng ở Tổng kho.</p>
            )}
          </div>
        )}
      </CheckRow>

      {BLOCK_OPTIONS.map((opt) => (
        <CheckRow
          key={opt.key}
          checked={value[opt.key]}
          disabled={disabled}
          title={opt.title}
          hint={opt.hint}
          onChange={(next) => onChange({ ...value, [opt.key]: next })}
        />
      ))}

      <div className="pt-3">
        <label htmlFor="print-template-message" className="text-sm">
          Dòng nhắn in trên mọi đơn
        </label>
        <Textarea
          id="print-template-message"
          className="mt-1.5"
          rows={3}
          maxLength={messageMax * 2}
          value={value.shopMessage}
          disabled={disabled}
          placeholder="Ví dụ: Quay video khi mở hàng để được hỗ trợ đổi trả"
          aria-invalid={messageLength > messageMax}
          onChange={(e) => onChange({ ...value, shopMessage: e.target.value })}
        />
        <div className="mt-1 flex items-start justify-between gap-3">
          <p className={TEXT_SUB}>
            In ở đuôi tờ phiếu, dài thì tự xuống dòng; bấm Enter để tự ngắt dòng (tối đa 3 dòng). Để trống thì không in.
            Đường liên kết sẽ bị bỏ khi lưu.
          </p>
          <p className={cn(TEXT_SUB, "shrink-0 tabular-nums", messageLength > messageMax && "text-red-500")}>
            {messageLength}/{messageMax}
          </p>
        </div>
      </div>
    </div>
  );
}
