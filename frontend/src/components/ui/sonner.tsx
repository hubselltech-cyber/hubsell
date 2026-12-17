"use client"

import { useTheme } from "next-themes"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon, XIcon } from "lucide-react"

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
        close: (
          <XIcon className="size-4" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
          // Mặc định 356px; cộng thêm phần nút X chiếm để chữ không phải xuống dòng nhiều hơn.
          "--width": "386px",
        } as React.CSSProperties
      }
      // Mọi thông báo nổi có nút X góc trên phải để khách tắt ngay, khỏi chờ tự ẩn (17/12/2026).
      // sonner tự ẩn nút này ở thông báo "đang chạy" (loading). Mặc định nút nằm đè góc ngoài bên trái;
      // ở đây cho nó thành một ô cuối hàng nên không bao giờ đè chữ hay nút "Xem".
      closeButton
      toastOptions={{
        closeButtonAriaLabel: "Tắt thông báo",
        classNames: {
          toast: "cn-toast",
          content: "min-w-0 flex-1",
          closeButton:
            "relative! order-last -mt-1.5 -mr-1.5 size-6! shrink-0 self-start transform-none! rounded-md! border-0! bg-transparent! text-current! opacity-60 after:absolute after:-inset-1 hover:bg-current/10! hover:opacity-100 focus-visible:opacity-100",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
