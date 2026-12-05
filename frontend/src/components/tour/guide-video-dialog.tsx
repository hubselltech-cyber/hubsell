"use client";

import { useState } from "react";
import { CircleHelp, CirclePlay } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";

/** Video hướng dẫn anh Trung tự quay (YouTube) — dùng chung cho trang tính năng + /guide. */
export const TIKTOK_ADS_VIDEO_ID = "aw2YXOBquH4";
export const SHOPEE_ADS_VIDEO_ID = "WY4uqur-MXg";
/** "Hướng dẫn quản lý kho Hubsell: đồng bộ tồn kho Shopee, TikTok Shop từ 1 kho tổng" (29/11). */
export const WAREHOUSE_VIDEO_ID = "o2CglAt7WLo";

/** Khung YouTube 16:9 (nocookie, không gợi ý video kênh khác ở cuối). */
export function YoutubeEmbed({ videoId, title, autoplay = false }: { videoId: string; title: string; autoplay?: boolean }) {
  return (
    <div className="aspect-video w-full overflow-hidden rounded-xl border bg-black">
      <iframe
        src={`https://www.youtube-nocookie.com/embed/${videoId}?rel=0${autoplay ? "&autoplay=1" : ""}`}
        title={title}
        className="size-full"
        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
      />
    </div>
  );
}

/**
 * Link "Video hướng dẫn" trên hàng tab trang tính năng: bấm là MỞ VIDEO NGAY trên trang
 * (hộp nổi + nút X), khách không phải rời trang sang /guide (anh Trung 17/10).
 * Đóng hộp = gỡ iframe nên video dừng hẳn.
 */
export function GuideVideoLink({
  videoId,
  title,
  hint,
  asButton = false,
}: {
  videoId: string;
  title: string;
  hint?: string;
  /** Dạng NÚT "Xem video hướng dẫn" cho màn trống của khách lần đầu (anh Trung 05/12/2026) — mặc định là link nhỏ trên hàng tab. */
  asButton?: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      {asButton ? (
        <Button type="button" variant="outline" className="text-foreground" onClick={() => setOpen(true)} title={hint}>
          <CirclePlay className="size-4 text-red-600 dark:text-red-400" />
          Xem video hướng dẫn
        </Button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex items-center gap-1 text-xs font-semibold text-red-600 hover:underline dark:text-red-400"
          title={hint}
        >
          <CircleHelp className="size-3.5" />
          Video hướng dẫn
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="gap-3 sm:max-w-4xl">
          <DialogTitle className="pr-8">{title}</DialogTitle>
          {open && <YoutubeEmbed videoId={videoId} title={title} autoplay />}
        </DialogContent>
      </Dialog>
    </>
  );
}
