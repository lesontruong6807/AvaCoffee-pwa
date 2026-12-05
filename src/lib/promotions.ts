// =========================================================================
// CHƯƠNG TRÌNH ƯU ĐÃI (bảng chuongtrinhuudai + chuongtrinhuudai_mon - file supabase/nang_cap_v3_bao_mat_uu_dai.sql)
// - Mỗi chương trình: khoảng ngày, khung giờ (tùy chọn), áp dụng cho mang về / ngồi lại / cả hai.
// - Món thuộc nhiều chương trình đang chạy -> lấy GIÁ THẤP NHẤT.
// - Giờ luôn tính theo giờ Việt Nam (UTC+7), máy POS đặt sai múi giờ vẫn đúng.
// =========================================================================

export type PromoKind = 'dong_gia' | 'giam_phan_tram' | 'giam_tien';
export type PromoScope = 'tat_ca' | 'mang_ve' | 'ngoi_lai';
export type PromoStatus = 'dang_chay' | 'ngoai_khung_gio' | 'sap_dien_ra' | 'da_ket_thuc' | 'tam_tat';

export interface PromotionItem {
  id?: string;
  product_id: string;
  kind: PromoKind;
  value: number;
  // Chỉ dùng trong màn hình Admin: mức giảm riêng cho khách MANG VỀ (để trống = giống ngồi lại)
  takeaway_kind?: PromoKind | null;
  takeaway_value?: number | null;
}

// Chương trình "Mang về & ngồi lại" có giá mang về riêng được lưu thành 2 dòng:
//   <id>     : áp dụng cho ngồi lại (mức giảm ngồi lại)
//   <id>_mv  : áp dụng cho mang về (mức giảm mang về)
// Nhờ vậy POS exe đang cài vẫn tính đúng giá, không cần build lại. Admin luôn thấy như 1 chương trình.
export const TAKEAWAY_COMPANION_SUFFIX = '_mv';

/** Món có mức giảm mang về khác ngồi lại không */
export function itemHasTakeawayOverride(i: PromotionItem): boolean {
  return !!i.takeaway_kind && (i.takeaway_kind !== i.kind || Number(i.takeaway_value ?? 0) !== Number(i.value));
}

/** Mức giảm áp dụng cho 1 món theo hình thức mang về / ngồi lại */
export function getItemRule(i: PromotionItem, isTakeaway: boolean): { kind: PromoKind; value: number } {
  if (isTakeaway && i.takeaway_kind) return { kind: i.takeaway_kind, value: Number(i.takeaway_value ?? 0) };
  return { kind: i.kind, value: Number(i.value) };
}

/** Gộp cặp (ngồi lại + bản mang về riêng) thành 1 chương trình để Admin xem / sửa */
export function groupPromotionsForAdmin(list: Promotion[]): Promotion[] {
  const byId = new Map(list.map(p => [p.id, p]));
  const result: Promotion[] = [];
  for (const p of list) {
    if (p.id.endsWith(TAKEAWAY_COMPANION_SUFFIX) && byId.has(p.id.slice(0, -TAKEAWAY_COMPANION_SUFFIX.length))) continue;
    const companion = byId.get(p.id + TAKEAWAY_COMPANION_SUFFIX);
    if (!companion) {
      result.push(p);
      continue;
    }
    result.push({
      ...p,
      scope: 'tat_ca',
      items: p.items.map(i => {
        const t = companion.items.find(c => c.product_id === i.product_id);
        return t ? { ...i, takeaway_kind: t.kind, takeaway_value: t.value } : i;
      })
    });
  }
  return result;
}

export interface Promotion {
  id: string;
  name: string;
  start_date: string;          // YYYY-MM-DD
  end_date: string;            // YYYY-MM-DD
  start_time?: string | null;  // HH:MM (để trống = cả ngày)
  end_time?: string | null;
  scope: PromoScope;
  enabled: boolean;
  notes?: string;
  created_at?: string;
  items: PromotionItem[];
}

export interface AppliedPromotion {
  price: number;
  original_price: number;
  promo_id: string;
  promo_name: string;
}

export const PROMO_KIND_LABELS: Record<PromoKind, string> = {
  dong_gia: 'Đồng giá',
  giam_phan_tram: 'Giảm %',
  giam_tien: 'Giảm tiền'
};

export const PROMO_SCOPE_LABELS: Record<PromoScope, string> = {
  tat_ca: 'Mang về & ngồi lại',
  mang_ve: 'Chỉ mang về',
  ngoi_lai: 'Chỉ ngồi lại'
};

export const PROMO_STATUS_LABELS: Record<PromoStatus, string> = {
  dang_chay: 'Đang chạy',
  ngoai_khung_gio: 'Ngoài khung giờ',
  sap_dien_ra: 'Sắp diễn ra',
  da_ket_thuc: 'Đã kết thúc',
  tam_tat: 'Đang tắt'
};

/** Ngày (YYYY-MM-DD) và số phút trong ngày theo giờ Việt Nam */
export function getVnNowParts(now: Date = new Date()): { date: string; minutes: number } {
  const vn = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  const date = vn.toISOString().slice(0, 10);
  return { date, minutes: vn.getUTCHours() * 60 + vn.getUTCMinutes() };
}

function timeToMinutes(t?: string | null): number | null {
  if (!t) return null;
  const m = String(t).match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** Chương trình có khung giờ hay chạy cả ngày */
export function hasTimeWindow(p: Pick<Promotion, 'start_time' | 'end_time'>): boolean {
  const start = timeToMinutes(p.start_time);
  const end = timeToMinutes(p.end_time);
  return start !== null && end !== null && start !== end;
}

function isInTimeWindow(p: Promotion, minutes: number): boolean {
  if (!hasTimeWindow(p)) return true;
  const start = timeToMinutes(p.start_time)!;
  const end = timeToMinutes(p.end_time)!;
  // Khung giờ qua đêm (ví dụ 20:00 -> 02:00)
  return start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end;
}

export function getPromotionStatus(p: Promotion, now: Date = new Date()): PromoStatus {
  if (!p.enabled) return 'tam_tat';
  const { date, minutes } = getVnNowParts(now);
  if (date > p.end_date) return 'da_ket_thuc';
  if (date < p.start_date) return 'sap_dien_ra';
  return isInTimeWindow(p, minutes) ? 'dang_chay' : 'ngoai_khung_gio';
}

/** Giá sau ưu đãi của 1 món (làm tròn tới 1.000đ, không âm, không cao hơn giá gốc) */
export function computePromoPrice(basePrice: number, kind: PromoKind, value: number): number {
  const base = Math.max(0, Number(basePrice) || 0);
  const v = Math.max(0, Number(value) || 0);
  let price = base;
  if (kind === 'dong_gia') price = v;
  else if (kind === 'giam_phan_tram') price = base * (1 - Math.min(v, 100) / 100);
  else if (kind === 'giam_tien') price = base - v;
  price = Math.round(price / 1000) * 1000;
  return Math.min(base, Math.max(0, price));
}

function scopeMatches(scope: PromoScope, isTakeaway: boolean): boolean {
  if (scope === 'mang_ve') return isTakeaway;
  if (scope === 'ngoi_lai') return !isTakeaway;
  return true;
}

/**
 * Giá ưu đãi tốt nhất cho 1 món tại thời điểm hiện tại.
 * Trả về null nếu món không thuộc chương trình nào đang chạy (hoặc không rẻ hơn giá gốc).
 */
export function findBestPromotion(
  productId: string,
  basePrice: number,
  isTakeaway: boolean,
  promotions: Promotion[] | null | undefined,
  now: Date = new Date()
): AppliedPromotion | null {
  if (!productId || !promotions || promotions.length === 0) return null;
  let best: AppliedPromotion | null = null;
  for (const p of promotions) {
    if (!scopeMatches(p.scope, isTakeaway)) continue;
    const item = p.items.find(i => i.product_id === productId);
    if (!item) continue;
    if (getPromotionStatus(p, now) !== 'dang_chay') continue;
    const rule = getItemRule(item, isTakeaway);
    const price = computePromoPrice(basePrice, rule.kind, rule.value);
    if (price >= basePrice) continue;
    if (!best || price < best.price) {
      best = { price, original_price: basePrice, promo_id: p.id, promo_name: p.name };
    }
  }
  return best;
}

/** Số tiền khách được giảm nhờ chương trình ưu đãi của danh sách món */
export function getPromoSavings(items: Array<{ price?: number; unit_price?: number; quantity?: number; original_price?: number | null }>): number {
  return (items || []).reduce((sum, i) => {
    const price = Number(i.price ?? i.unit_price ?? 0);
    const orig = Number(i.original_price || 0);
    const qty = Number(i.quantity || 0);
    return orig > price ? sum + (orig - price) * qty : sum;
  }, 0);
}

export const mapPromotionToClient = (p: any): Promotion => ({
  id: p.id,
  name: p.ten || '',
  start_date: String(p.ngay_bat_dau || '').slice(0, 10),
  end_date: String(p.ngay_ket_thuc || '').slice(0, 10),
  start_time: p.gio_bat_dau ? String(p.gio_bat_dau).slice(0, 5) : null,
  end_time: p.gio_ket_thuc ? String(p.gio_ket_thuc).slice(0, 5) : null,
  scope: (p.ap_dung_cho || 'tat_ca') as PromoScope,
  enabled: p.dang_bat !== false,
  notes: p.ghi_chu || '',
  created_at: p.ngay_tao,
  items: (p.chuongtrinhuudai_mon || p.items || []).map((m: any) => ({
    id: m.id,
    product_id: m.id_san_pham || m.product_id,
    kind: (m.kieu_giam || m.kind) as PromoKind,
    value: Number(m.gia_tri ?? m.value ?? 0)
  }))
});

// =========================================================================
// HIỂN THỊ CHO NHÂN VIÊN (trang tổng quan + dải thông báo trên POS)
// =========================================================================

/** Số ngày từ hôm nay (giờ VN) tới ngày `date` (YYYY-MM-DD). Âm = đã qua. */
export function daysFromToday(date: string, now: Date = new Date()): number {
  const today = getVnNowParts(now).date;
  return Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86400000);
}

/** "14:00 – 17:00 mỗi ngày" hoặc "Cả ngày" */
export function describeTimeWindow(p: Promotion): string {
  return hasTimeWindow(p) ? `${p.start_time} – ${p.end_time} mỗi ngày` : 'Cả ngày';
}

/** "20/12" */
export function formatShortDate(date: string): string {
  const [, m, d] = date.split('-');
  return d && m ? `${d}/${m}` : date;
}

/** "Chủ nhật, 20/12" */
export function formatWeekdayDate(date: string): string {
  const weekdays = ['Chủ nhật', 'Thứ 2', 'Thứ 3', 'Thứ 4', 'Thứ 5', 'Thứ 6', 'Thứ 7'];
  const d = new Date(`${date}T00:00:00Z`);
  return `${weekdays[d.getUTCDay()]}, ${formatShortDate(date)}`;
}

export interface PromotionHighlights {
  live: Promotion[];       // đang giảm giá ngay lúc này
  todayLater: Promotion[]; // trong đợt nhưng ngoài khung giờ (ví dụ giờ vàng 14:00 - 17:00)
  upcoming: Promotion[];   // sắp diễn ra trong `horizonDays` ngày tới
}

/** Phân loại chương trình để thông báo cho nhân viên (đã gộp cặp ngồi lại / mang về) */
export function getPromotionHighlights(list: Promotion[], horizonDays = 30, now: Date = new Date()): PromotionHighlights {
  const grouped = groupPromotionsForAdmin(list || []).filter(p => p.items.length > 0);
  const live: Promotion[] = [];
  const todayLater: Promotion[] = [];
  const upcoming: Promotion[] = [];
  for (const p of grouped) {
    const status = getPromotionStatus(p, now);
    if (status === 'dang_chay') live.push(p);
    else if (status === 'ngoai_khung_gio') {
      // Còn khung giờ sau trong hôm nay, hoặc ngày mai vẫn còn chương trình
      if (isNextWindowToday(p, now) || daysFromToday(p.end_date, now) > 0) todayLater.push(p);
    }
    else if (status === 'sap_dien_ra' && daysFromToday(p.start_date, now) <= horizonDays) upcoming.push(p);
  }
  live.sort((a, b) => a.end_date.localeCompare(b.end_date));
  todayLater.sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)));
  upcoming.sort((a, b) => a.start_date.localeCompare(b.start_date));
  return { live, todayLater, upcoming };
}

/** Câu đếm ngược ngắn: "Còn 3 ngày", "Ngày cuối", "Đến 17:00 hôm nay" */
export function describeRemaining(p: Promotion, now: Date = new Date()): string {
  const left = daysFromToday(p.end_date, now);
  if (hasTimeWindow(p) && getPromotionStatus(p, now) === 'dang_chay') {
    return left <= 0 ? `Đến ${p.end_time} hôm nay (ngày cuối)` : `Đến ${p.end_time} hôm nay • còn ${left} ngày`;
  }
  if (left <= 0) return 'Ngày cuối cùng';
  return `Còn ${left + 1} ngày`;
}

/** Chương trình giờ vàng đang ngoài khung giờ: khung giờ kế tiếp còn trong hôm nay không */
export function isNextWindowToday(p: Promotion, now: Date = new Date()): boolean {
  const start = timeToMinutes(p.start_time);
  const end = timeToMinutes(p.end_time);
  if (start === null || end === null) return false;
  const { minutes } = getVnNowParts(now);
  return start < end ? minutes < start : minutes >= end && minutes < start;
}

/** "Bắt đầu lúc 14:00 hôm nay" / "Tiếp tục lúc 14:00 ngày mai" */
export function describeNextWindow(p: Promotion, now: Date = new Date()): string {
  return isNextWindowToday(p, now) ? `Bắt đầu lúc ${p.start_time} hôm nay` : `Tiếp tục lúc ${p.start_time} ngày mai`;
}

/** Câu bắt đầu: "Bắt đầu ngày mai", "Còn 3 ngày nữa" */
export function describeStartsIn(p: Promotion, now: Date = new Date()): string {
  const days = daysFromToday(p.start_date, now);
  if (days <= 0) return hasTimeWindow(p) ? `Bắt đầu lúc ${p.start_time} hôm nay` : 'Bắt đầu hôm nay';
  if (days === 1) return 'Bắt đầu ngày mai';
  return `Còn ${days} ngày nữa`;
}
