"use client";

import { useQuery } from "@tanstack/react-query";

import { NativeSelect } from "@/components/ui/native-select";
import { cn } from "@/lib/utils";
import { CHANNEL_META } from "@/lib/channel-meta";
import { fetchChannels, type Channel, type ChannelName } from "@/lib/api";
import { qk } from "@/lib/query-keys";

const PLATFORM_ORDER: ChannelName[] = ["SHOPEE", "LAZADA", "TIKTOK", "OFFLINE"];

/**
 * Giá trị của bộ lọc phân tầng. Hai ô rỗng dần theo mức độ cụ thể:
 *   { channelName: "", channelId: "" }          → tất cả sàn
 *   { channelName: "SHOPEE", channelId: "" }    → mọi gian trên Shopee
 *   { channelName: "SHOPEE", channelId: "abc" } → đúng gian "abc"
 */
export interface ChannelFilterValue {
  channelName: ChannelName | "";
  channelId: string;
}

export const ALL_CHANNELS: ChannelFilterValue = { channelName: "", channelId: "" };

/**
 * BỘ LỌC GIAN HÀNG PHÂN TẦNG — dùng chung cho mọi trang báo cáo.
 *
 * Ô thứ nhất chọn SÀN, ô thứ hai chọn GIAN trong sàn đó. Gộp cả hai cấp vào một
 * ô duy nhất thì danh sách dài và lẫn lộn hai loại lựa chọn khác cấp; tách ra
 * thì ô thứ hai chỉ hiện khi thật sự có việc để chọn.
 *
 * Ô thứ hai được ẨN khi đang xem tất cả sàn, và cũng ẩn khi sàn đang chọn chỉ có
 * đúng một gian — lúc đó ô chỉ có mỗi một lựa chọn nên chẳng để làm gì.
 *
 * Danh sách gian lấy từ /api/channels vốn đã lọc theo quyền, nên tài khoản SALES
 * chỉ nhìn thấy sàn và gian mình được phân công.
 */
export function ChannelFilter({
  value,
  onChange,
  className = "w-44",
}: {
  value: ChannelFilterValue;
  onChange: (value: ChannelFilterValue) => void;
  className?: string;
}) {
  // Danh sách gian hàng đổi rất hiếm — cache 5 phút để bộ lọc trên trang nào
  // cũng hiện tức thì, không bắn lại /api/channels mỗi lần chuyển trang.
  // Bộ lọc hỏng thì trang vẫn phải xem được toàn bộ số liệu, nên nuốt lỗi ở
  // đây (channels rỗng) thay vì bắn toast — người dùng chỉ mất khả năng lọc,
  // không mất báo cáo.
  const { data } = useQuery({
    queryKey: qk.channels(),
    queryFn: () => fetchChannels(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  const channels: Channel[] = data ?? [];

  // Chỉ liệt kê sàn thật sự có gian hàng, giữ thứ tự cố định để vị trí các lựa
  // chọn không nhảy giữa các lần tải.
  const platforms = PLATFORM_ORDER.filter((p) =>
    channels.some((c) => c.channelName === p)
  );
  const shops = value.channelName
    ? channels.filter((c) => c.channelName === value.channelName)
    : [];

  return (
    <div className="flex flex-wrap items-center gap-2">
      <NativeSelect
        className={className}
        aria-label="Lọc theo sàn thương mại"
        value={value.channelName}
        onChange={(e) =>
          // Đổi sàn thì bỏ luôn gian đã chọn: gian cũ không thuộc sàn mới, giữ
          // lại sẽ ra bộ lọc mâu thuẫn và bảng trống trơn không rõ vì sao.
          onChange({
            channelName: e.target.value as ChannelName | "",
            channelId: "",
          })
        }
      >
        <option value="">Tất cả sàn</option>
        {platforms.map((p) => (
          <option key={p} value={p}>
            {CHANNEL_META[p].label}
          </option>
        ))}
      </NativeSelect>

      {shops.length > 1 && (
        <NativeSelect
          // Ô gian hàng dài hơn ô sàn ("Tất cả gian Shopee", tên shop) — w-44
          // mặc định cắt thành "Tất cả gian Shope" ở chữ 16px (anh Trung soi
          // prod 07/09). Local chỉ 1 gian/sàn nên ô này không hiện, script quét
          // không bắt được — đặt sàn dưới 224px cho mọi nơi gọi.
          className={cn(className, "w-auto min-w-44 max-w-80 shrink-0")}
          aria-label="Lọc theo gian hàng"
          value={value.channelId}
          onChange={(e) =>
            onChange({ ...value, channelId: e.target.value })
          }
        >
          <option value="">
            Tất cả gian {CHANNEL_META[value.channelName as ChannelName].label}
          </option>
          {shops.map((c) => (
            <option key={c.id} value={c.id}>
              {c.shopName}
            </option>
          ))}
        </NativeSelect>
      )}
    </div>
  );
}

/**
 * Tên phạm vi đang lọc để GHI VÀO TỆP XUẤT (Excel, tờ in) — tờ giấy không có thanh
 * lọc nên phải tự nói nó là số của cả shop hay của một gian. Chưa lọc → "Tất cả sàn".
 * Dùng chung bộ nhớ đệm /api/channels với <ChannelFilter>, không gọi thêm.
 */
export function useChannelFilterLabel(value: {
  channelName?: ChannelName | "";
  channelId?: string;
}): string {
  const { data } = useQuery({
    queryKey: qk.channels(),
    queryFn: () => fetchChannels(),
    staleTime: 5 * 60_000,
    retry: false,
  });
  if (!value.channelName) return "Tất cả sàn";
  const platform = CHANNEL_META[value.channelName].label;
  const shop = value.channelId ? data?.find((c) => c.id === value.channelId)?.shopName : undefined;
  return shop ? `${platform} - ${shop}` : `Tất cả gian ${platform}`;
}

/**
 * Gian hàng có mang tên riêng hay chỉ đang lấy tên sàn làm tên mặc định?
 * So sánh bỏ qua hoa thường vì tên mặc định sinh ra ở nhiều thời điểm khác nhau
 * ("Tiktok" và "TikTok" là một) — nếu so khớp cứng sẽ hiện thành "TikTok · Tiktok".
 */
function hasOwnName(channelName: ChannelName, shopName: string): boolean {
  return (
    shopName.trim().toLowerCase() !==
    CHANNEL_META[channelName].label.toLowerCase()
  );
}

/** Nhãn đầy đủ của một gian hàng: "Shopee · Shop Phụ Kiện B" */
export function shopLabel(channelName: ChannelName, shopName: string): string {
  const platform = CHANNEL_META[channelName].label;
  return hasOwnName(channelName, shopName)
    ? `${platform} · ${shopName}`
    : platform;
}

/**
 * Tên gian hàng để hiện KÈM huy hiệu sàn (huy hiệu đã nói lên sàn rồi).
 * Trả về null khi gian chưa có tên riêng — lúc đó huy hiệu là đủ, thêm chữ chỉ thừa.
 */
export function shopOnlyName(
  channelName: ChannelName,
  shopName: string
): string | null {
  return hasOwnName(channelName, shopName) ? shopName : null;
}
