/** "Shopee - Gian Áo Dài Hà Nội" → "Shopee-Gian-Ao-Dai-Ha-Noi": phần tên tệp không dấu, không ký tự lạ. */
export function asciiFilePart(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^0-9a-zA-Z]+/g, "-")
    .replace(/^-|-$/g, "");
}
