// =========================================================================
// BILL DẠNG ẢNH (RASTER) CHO MÁY IN NHIỆT 80mm (Zywell ZY908, 203 dpi, 512 điểm / dòng)
// - Vẽ cả bill lên canvas (tiếng Việt có dấu, logo, thuế GTGT) rồi in bằng lệnh ảnh GS v 0.
// - Bố cục giống bill mẫu AVA Coffee K300 nhưng KHÔNG in mã QR chuyển khoản (theo yêu cầu quán Hóc Môn).
// - Chưa nạp xong ảnh / môi trường không có canvas -> printerService tự in bill chữ cũ (không bao giờ mất bill).
// =========================================================================

export interface ReceiptLine {
  name: string;
  quantity: number;
  subtotal: number;
  price?: number;
  original_price?: number | null;
  promo_name?: string | null;
  notes?: string;
}

export interface ReceiptRenderInput {
  tableName: string;
  items: ReceiptLine[];
  discount: number;
  totalAmount: number;
  isPaid: boolean;
  paymentMethod?: 'Tiền mặt' | 'Chuyển khoản';
  notes?: string;
  footer?: string;
  vatRate?: number;
  printedAt?: Date;
}

// ---- Kích thước (điểm in, khổ 512) ----
const W = 512;
const LEFT = 14;
const RIGHT = 497;
const CENTER = W / 2;
const QTY_X = 318;
const NAME_MAX_W = 270;
const FONT = 'Arial, "Helvetica Neue", Roboto, sans-serif';
const LOGO_W = 172;

export const DEFAULT_RECEIPT_FOOTER = 'Cảm ơn quý khách và hẹn gặp lại!';
export const DEFAULT_VAT_RATE = 0.08;

// ---- Ảnh dùng chung (nạp sẵn 1 lần) ----
let logoImg: HTMLImageElement | null = null;
let assetsPromise: Promise<boolean> | null = null;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Không nạp được ${src}`));
    img.src = src;
  });
}

/** Nạp sẵn logo cho bill (gọi sớm lúc mở app; gọi nhiều lần vẫn chỉ nạp 1 lần) */
export function preloadReceiptAssets(): Promise<boolean> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return Promise.resolve(false);
  if (!assetsPromise) {
    assetsPromise = loadImage('/logo-bill.png')
      .then(logo => {
        logoImg = logo;
        return true;
      })
      .catch(err => {
        console.warn('[Bill ảnh] Lỗi nạp ảnh, sẽ in bill chữ:', err);
        assetsPromise = null; // lần in sau thử nạp lại
        return false;
      });
  }
  return assetsPromise;
}

/** Ảnh đã sẵn sàng chưa (chờ tối đa `waitMs`) */
export async function receiptAssetsReady(waitMs = 1500): Promise<boolean> {
  if (logoImg) return true;
  const loading = preloadReceiptAssets();
  const timeout = new Promise<boolean>(resolve => setTimeout(() => resolve(false), waitMs));
  return Promise.race([loading, timeout]);
}

// ---- Tiện ích định dạng ----
export function formatMoney(n: number): string {
  const v = Math.round(Number(n) || 0);
  const s = Math.abs(v).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${v < 0 ? '-' : ''}${s} đ`;
}

function formatVnDateTime(d: Date): string {
  const vn = new Date(d.getTime() + 7 * 3600 * 1000);
  const p = (x: number) => String(x).padStart(2, '0');
  return `${p(vn.getUTCDate())}/${p(vn.getUTCMonth() + 1)}/${vn.getUTCFullYear()} ${p(vn.getUTCHours())}:${p(vn.getUTCMinutes())}:${p(vn.getUTCSeconds())}`;
}

export function displayTableName(name: string): string {
  const n = (name || '').trim();
  if (!n || n === 'Khách mang về' || n === 'tb_mangve') return 'Mang về';
  return n.replace(/^Khách mang về/, 'Mang về');
}

/** Bỏ các nhãn kỹ thuật khỏi ghi chú đơn */
export function cleanOrderNote(notes?: string): string {
  return (notes || '')
    .replace(/\(?ĐÃ THANH TOÁN\)?/gi, '')
    .replace(/\(?LƯU ĐƠN\)?/gi, '')
    .replace(/\(?GỌI THÊM MÓN\)?/gi, '')
    .replace(/\(?HÓA ĐƠN TẠM TÍNH\)?/gi, '')
    .replace(/\[?Đã pha chế\]?/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/**
 * Thuế GTGT theo cách Odoo: giá bán ĐÃ GỒM thuế, tách thuế theo từng dòng món (sau ưu đãi) rồi cộng lại.
 * Giảm giá cả đơn coi như 1 dòng âm. Thuế = Tổng khách trả − Thành tiền trước thuế.
 */
export function computeVat(items: Array<{ subtotal: number }>, discount: number, totalAmount: number, vatRate = DEFAULT_VAT_RATE) {
  const r = 1 + vatRate;
  let preTax = items.reduce((s, i) => s + Math.round((Number(i.subtotal) || 0) / r), 0);
  if (discount > 0) preTax += Math.round(-discount / r);
  const total = Math.round(Number(totalAmount) || 0);
  return { preTax, vat: total - preTax, total };
}

// ---- Vẽ ----
function font(size: number, weight: 'normal' | 'bold' = 'normal', style: 'normal' | 'italic' = 'normal') {
  return `${style === 'italic' ? 'italic ' : ''}${weight} ${size}px ${FONT}`;
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const words = (text || '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const next = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(next).width <= maxW || !cur) cur = next;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  // Từ quá dài (không có khoảng trắng): cắt theo ký tự
  return lines.flatMap(line => {
    if (ctx.measureText(line).width <= maxW) return [line];
    const parts: string[] = [];
    let buf = '';
    for (const ch of line) {
      if (ctx.measureText(buf + ch).width > maxW && buf) { parts.push(buf); buf = ch; } else buf += ch;
    }
    if (buf) parts.push(buf);
    return parts;
  });
}

function text(ctx: CanvasRenderingContext2D, s: string, x: number, y: number, align: CanvasTextAlign, f: string) {
  ctx.font = f;
  ctx.textAlign = align;
  ctx.fillText(s, x, y);
}

/**
 * Vẽ bill lên canvas rộng 512 điểm. Trả về canvas đã cắt đúng chiều cao nội dung.
 * Cần gọi preloadReceiptAssets() trước (thiếu ảnh -> báo lỗi để in bill chữ).
 */
export function renderReceiptCanvas(input: ReceiptRenderInput): HTMLCanvasElement {
  if (!logoImg) throw new Error('Chưa nạp ảnh bill');
  const vatRate = input.vatRate ?? DEFAULT_VAT_RATE;

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = 3000 + input.items.length * 120;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Không có canvas 2D');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#000';
  ctx.textBaseline = 'alphabetic';

  // 1. Logo
  const logoH = Math.round(LOGO_W * logoImg.naturalHeight / logoImg.naturalWidth);
  ctx.imageSmoothingEnabled = true;
  ctx.drawImage(logoImg, Math.round((W - LOGO_W) / 2), 4, LOGO_W, logoH);
  let base = 4 + logoH + 36; // chân dòng "Bàn / giờ"

  // 2. Bàn + giờ
  text(ctx, displayTableName(input.tableName), LEFT, base, 'left', font(26, 'bold'));
  text(ctx, formatVnDateTime(input.printedAt || new Date()), RIGHT, base, 'right', font(17));

  // 3. Ô trạng thái (viền 2 điểm)
  const boxTop = base + 14;
  const boxH = 31;
  const boxL = 11;
  const boxR = 501;
  ctx.fillRect(boxL, boxTop, boxR - boxL, 2);
  ctx.fillRect(boxL, boxTop + boxH - 2, boxR - boxL, 2);
  ctx.fillRect(boxL, boxTop, 2, boxH);
  ctx.fillRect(boxR - 2, boxTop, 2, boxH);
  text(ctx, input.isPaid ? 'ĐÃ THANH TOÁN' : 'TẠM TÍNH · CHƯA THANH TOÁN', CENTER, boxTop + 21, 'center', font(20, 'bold'));
  let bottom = boxTop + boxH - 1;

  // Ghi chú chung của đơn
  const orderNote = cleanOrderNote(input.notes);
  if (orderNote) {
    ctx.font = font(17, 'normal', 'italic');
    for (const line of wrapText(ctx, `Ghi chú: ${orderNote}`, RIGHT - LEFT)) {
      bottom += 22;
      text(ctx, line, LEFT, bottom, 'left', font(17, 'normal', 'italic'));
    }
    bottom += 4;
  }

  // 4. Danh sách món
  base = bottom + 28;
  let lastBase = base - 36;
  input.items.forEach((item, idx) => {
    if (idx > 0) base = lastBase + 36;
    ctx.font = font(23);
    const nameLines = wrapText(ctx, item.name || 'Món', NAME_MAX_W);
    text(ctx, nameLines[0], LEFT, base, 'left', font(23));
    text(ctx, String(item.quantity), QTY_X, base, 'center', font(23));
    text(ctx, formatMoney(item.subtotal), RIGHT, base, 'right', font(23));
    let y = base;
    for (const line of nameLines.slice(1)) {
      y += 27;
      text(ctx, line, LEFT, y, 'left', font(23));
    }
    const subLines: string[] = [];
    const orig = Number(item.original_price || 0);
    const price = Number(item.price ?? (item.quantity ? item.subtotal / item.quantity : 0));
    if (orig > price) subLines.push(`Giá gốc ${formatMoney(orig)}${item.promo_name ? ` · ${item.promo_name}` : ''}`);
    const note = (item.notes || '').trim();
    if (note) subLines.push(`Ghi chú: ${note}`);
    for (const s of subLines) {
      const isNote = s.startsWith('Ghi chú');
      const f = font(17, 'normal', isNote ? 'italic' : 'normal');
      ctx.font = f;
      for (const line of wrapText(ctx, s, RIGHT - LEFT - 16)) {
        y += 22;
        text(ctx, line, LEFT + 16, y, 'left', f);
      }
    }
    lastBase = y;
  });

  // 5. Các dòng tổng
  const { preTax, vat, total } = computeVat(input.items, input.discount, input.totalAmount, vatRate);
  const totals: Array<{ label: string; value: string; bold?: boolean }> = [];
  if (input.discount > 0) {
    const itemsSum = input.items.reduce((s, i) => s + (Number(i.subtotal) || 0), 0);
    totals.push({ label: 'Tiền món:', value: formatMoney(itemsSum) });
    totals.push({ label: 'Giảm giá:', value: `-${formatMoney(input.discount)}` });
  }
  totals.push({ label: 'Thành tiền:', value: formatMoney(preTax) });
  totals.push({ label: `Thuế GTGT ${Math.round(vatRate * 100)}%`, value: formatMoney(vat) });
  totals.push({ label: 'Tổng:', value: formatMoney(total), bold: true });
  if (input.isPaid && input.paymentMethod) {
    totals.push({
      label: input.paymentMethod === 'Chuyển khoản' ? 'Chuyển khoản' : 'Tiền mặt',
      value: formatMoney(total)
    });
  }
  base = lastBase + 36;
  totals.forEach((t, i) => {
    const b = base + i * 30;
    // Cỡ 23px (đo theo bill mẫu: bằng cỡ chữ dòng món)
    const f = font(23, t.bold ? 'bold' : 'normal');
    text(ctx, t.label, LEFT, b, 'left', f);
    text(ctx, t.value, RIGHT, b, 'right', f);
  });
  const lastTotal = base + (totals.length - 1) * 30;

  // 6. Chân bill (1 câu) - Hóc Môn không in mã QR chuyển khoản
  const footerBase = lastTotal + 31;
  text(ctx, input.footer || DEFAULT_RECEIPT_FOOTER, CENTER, footerBase, 'center', font(20));
  const height = footerBase + 15;

  // Cắt đúng chiều cao
  const out = document.createElement('canvas');
  out.width = W;
  out.height = height;
  const octx = out.getContext('2d')!;
  octx.drawImage(canvas, 0, 0);
  return out;
}

/**
 * Canvas -> lệnh ESC/POS in ảnh (GS v 0), chia dải tối đa 128 dòng để không tràn bộ đệm máy in.
 * Điểm đen: alpha > 127 và độ sáng < 160 (chữ khử răng cưa vẫn đậm, rõ). Cuối bill đẩy giấy 4 dòng rồi cắt.
 */
export function canvasToEscPos(canvas: HTMLCanvasElement): Uint8Array {
  const w = canvas.width;
  const h = canvas.height;
  const px = canvas.getContext('2d')!.getImageData(0, 0, w, h).data;
  const rowBytes = Math.ceil(w / 8);
  const BAND = 128;
  const bands = Math.ceil(h / BAND);
  const out = new Uint8Array(5 + bands * 8 + rowBytes * h + 10);
  let o = 0;
  out.set([0x1b, 0x40, 0x1b, 0x61, 0x01], o); o += 5;
  for (let y0 = 0; y0 < h; y0 += BAND) {
    const bh = Math.min(BAND, h - y0);
    out.set([0x1d, 0x76, 0x30, 0x00, rowBytes & 0xff, rowBytes >> 8, bh & 0xff, bh >> 8], o); o += 8;
    for (let y = y0; y < y0 + bh; y++) {
      const rowStart = y * w * 4;
      for (let xb = 0; xb < rowBytes; xb++) {
        let byte = 0;
        for (let bit = 0; bit < 8; bit++) {
          const x = xb * 8 + bit;
          if (x < w) {
            const i = rowStart + x * 4;
            if (px[i + 3] > 127 && 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2] < 160) byte |= 0x80 >> bit;
          }
        }
        out[o++] = byte;
      }
    }
  }
  out.set([0x1b, 0x61, 0x00, 0x1b, 0x64, 0x04, 0x1d, 0x56, 0x42, 0x00], o); o += 10;
  return out.subarray(0, o);
}
