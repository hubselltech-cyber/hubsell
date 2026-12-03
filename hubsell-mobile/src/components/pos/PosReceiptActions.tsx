import React, { useState } from "react";
import { View } from "react-native";
import { Notice } from "@/components/ArrangeSheet";
import { SheetButton } from "@/components/Sheet";
import { hapticTap } from "@/lib/haptics";
import { posReceiptFileName, posReceiptHtml, posReceiptPage } from "@/lib/pos-receipt";
import { htmlPrintSupport, printHtml, shareHtmlAsPdf } from "@/lib/print-html";
import type { PosSale, PosStore } from "@/types/pos";

/**
 * HAI NÚT ĐƯA PHIẾU RA NGOÀI của một hóa đơn quầy — GỬI (tệp PDF qua bảng chia sẻ: Zalo, Messenger…) và IN (hộp
 * in của máy). Dùng chung cho hộp chi tiết hóa đơn (lát A) và màn "Đã lập hóa đơn" ngay sau khi bán (lát B1,
 * 03/12/2026) để hai nơi ra CÙNG một tờ phiếu. `sale` null = chi tiết chưa tải xong, nút mờ.
 */
export function PosReceiptActions({ sale, store }: { sale: PosSale | null; store: PosStore }) {
  const [busy, setBusy] = useState<"share" | "print" | null>(null);
  const [error, setError] = useState("");
  const support = htmlPrintSupport();

  const run = async (via: "share" | "print") => {
    if (!sale || busy) return;
    hapticTap();
    setBusy(via);
    setError("");
    try {
      const html = posReceiptHtml(sale, store);
      if (via === "share") await shareHtmlAsPdf(html, posReceiptFileName(sale.code), posReceiptPage(sale, store));
      else await printHtml(html);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : via === "share"
            ? "Chưa tạo được tệp phiếu — thử lại"
            : "Chưa mở được hộp in — thử lại"
      );
    } finally {
      setBusy(null);
    }
  };

  if (!support.print && !support.share) {
    return <Notice tone="info" text="Bản app này chưa gửi / in được phiếu — hãy cập nhật app." />;
  }
  return (
    <>
      {error ? <Notice tone="danger" text={error} /> : null}
      <View className="flex-row gap-2">
        {support.print ? (
          <SheetButton
            label={busy === "print" ? "Đang mở…" : "In phiếu"}
            icon="print-outline"
            tone={support.share ? "plain" : "primary"}
            disabled={!sale || busy !== null}
            onPress={() => void run("print")}
          />
        ) : null}
        {support.share ? (
          <SheetButton
            label={busy === "share" ? "Đang tạo tệp…" : "Gửi phiếu"}
            icon="share-outline"
            grow={1.5}
            disabled={!sale || busy !== null}
            onPress={() => void run("share")}
          />
        ) : null}
      </View>
    </>
  );
}
