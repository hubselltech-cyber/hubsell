"use client";

import { parsePercent } from "@/lib/pricing/price-calc";
import { cn } from "@/lib/utils";

/**
 * Ô nhập % nhỏ đặt cùng dòng với nhãn (mức gói, hoa hồng, quảng cáo, mức lãi). Giữ nguyên văn khách gõ
 * ("5,6" hay "5.6" đều nhận); gõ sai thì viền đỏ, không tự sửa chữ trong ô.
 */
export function PercentField({
  value,
  onChange,
  ariaLabel,
  disabled,
  placeholder = "0",
  className,
}: {
  value: string;
  onChange: (text: string) => void;
  ariaLabel: string;
  disabled?: boolean;
  placeholder?: string;
  className?: string;
}) {
  const invalid = value.trim() !== "" && parsePercent(value) === null;
  return (
    <span
      className={cn(
        "inline-flex h-9 w-20 shrink-0 items-center rounded-lg border border-input bg-transparent transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
        invalid && "border-destructive ring-3 ring-destructive/20",
        disabled && "opacity-50",
        className
      )}
    >
      <input
        type="text"
        inputMode="decimal"
        autoComplete="off"
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        onChange={(e) => onChange(e.target.value)}
        className="h-full w-full min-w-0 bg-transparent pl-2.5 text-right text-base tabular-nums outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed md:text-sm"
      />
      <span className="px-2 text-sm text-slate-500" aria-hidden>
        %
      </span>
    </span>
  );
}
