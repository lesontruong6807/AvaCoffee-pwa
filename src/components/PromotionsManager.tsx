'use client';

// =========================================================================
// TAB ADMIN: CHƯƠNG TRÌNH ƯU ĐÃI
// - Tạo / sửa / nhân bản / bật tắt / xóa chương trình giảm giá theo món.
// - Khoảng ngày + khung giờ tùy chọn + áp dụng cho mang về / ngồi lại / cả hai.
// - Món thuộc nhiều chương trình cùng lúc -> POS tự lấy giá thấp nhất.
// =========================================================================

import React, { useEffect, useMemo, useState } from 'react';
import { db } from '@/lib/database';
import { toast } from '@/lib/toast';
import {
  computePromoPrice,
  getPromotionStatus,
  getVnNowParts,
  hasTimeWindow,
  groupPromotionsForAdmin,
  getItemRule,
  itemHasTakeawayOverride,
  TAKEAWAY_COMPANION_SUFFIX,
  PROMO_KIND_LABELS,
  PROMO_SCOPE_LABELS,
  PROMO_STATUS_LABELS,
  type Promotion,
  type PromotionItem,
  type PromoKind,
  type PromoScope,
  type PromoStatus
} from '@/lib/promotions';
import { Gift, Plus, Edit, Copy, Trash2, X, Loader2, AlertTriangle, Clock, CalendarDays, Search } from 'lucide-react';

interface Props {
  products: any[];
  categories: any[];
}

type PromoStats = { [promoId: string]: { orders: number; quantity: number; revenue: number; savings: number } };

const STATUS_ORDER: PromoStatus[] = ['dang_chay', 'ngoai_khung_gio', 'sap_dien_ra', 'tam_tat', 'da_ket_thuc'];
const STATUS_STYLES: Record<PromoStatus, string> = {
  dang_chay: 'bg-emerald-100 text-emerald-800 border-emerald-300',
  ngoai_khung_gio: 'bg-amber-50 text-amber-800 border-amber-300',
  sap_dien_ra: 'bg-sky-50 text-sky-800 border-sky-300',
  tam_tat: 'bg-gray-100 text-gray-600 border-gray-300',
  da_ket_thuc: 'bg-gray-50 text-gray-400 border-gray-200'
};

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function formatDate(date: string): string {
  const [y, m, d] = date.split('-');
  return y && m && d ? `${d}/${m}/${y}` : date;
}

function formatMoney(n: number): string {
  return `${Math.round(n).toLocaleString('vi-VN')}đ`;
}

function basePrices(prod: any): { dinein: number; takeaway: number } {
  const price = Number(prod?.price || 0);
  return {
    dinein: Number(prod?.dinein_price ?? price),
    takeaway: Number(prod?.takeaway_price ?? price)
  };
}

function emptyPromotion(): Promotion {
  const today = getVnNowParts().date;
  return {
    id: '',
    name: '',
    start_date: today,
    end_date: addDays(today, 6),
    start_time: null,
    end_time: null,
    scope: 'tat_ca',
    enabled: true,
    notes: '',
    items: []
  };
}

export default function PromotionsManager({ products, categories }: Props) {
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [stats, setStats] = useState<PromoStats>({});
  const [loading, setLoading] = useState(true);
  const [setupMissing, setSetupMissing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Form tạo / sửa
  const [editing, setEditing] = useState<Promotion | null>(null);
  const [useTimeWindow, setUseTimeWindow] = useState(false);
  const [defaultKind, setDefaultKind] = useState<PromoKind>('giam_phan_tram');
  const [defaultValue, setDefaultValue] = useState<number>(10);
  const [productQuery, setProductQuery] = useState('');
  const [saving, setSaving] = useState(false);

  const loadData = async () => {
    try {
      const list = await db.getPromotions(true);
      setPromotions(groupPromotionsForAdmin(list));
      setSetupMissing(db.isPromotionSetupMissing());
      db.getPromotionStats().then(setStats).catch(() => {});
    } catch (err) {
      console.error('Lỗi tải chương trình ưu đãi:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, []);

  const productById = useMemo(() => {
    const map: { [id: string]: any } = {};
    products.forEach(p => { map[p.id] = p; });
    return map;
  }, [products]);

  const sortedPromotions = useMemo(() => {
    return [...promotions].sort((a, b) => {
      const sa = STATUS_ORDER.indexOf(getPromotionStatus(a));
      const sb = STATUS_ORDER.indexOf(getPromotionStatus(b));
      if (sa !== sb) return sa - sb;
      return b.start_date.localeCompare(a.start_date);
    });
  }, [promotions]);

  // ---------- Thao tác danh sách ----------
  const openCreate = () => {
    setEditing(emptyPromotion());
    setUseTimeWindow(false);
    setDefaultKind('giam_phan_tram');
    setDefaultValue(10);
    setProductQuery('');
  };

  const openEdit = (promo: Promotion, asCopy = false) => {
    const today = getVnNowParts().date;
    const copy: Promotion = asCopy
      ? {
          ...promo,
          id: '',
          name: `${promo.name} (bản sao)`,
          start_date: today,
          end_date: addDays(today, Math.max(0, daysBetween(promo.start_date, promo.end_date))),
          enabled: true,
          items: promo.items.map(i => ({
            product_id: i.product_id, kind: i.kind, value: i.value,
            takeaway_kind: i.takeaway_kind ?? null, takeaway_value: i.takeaway_value ?? null
          }))
        }
      : { ...promo, items: promo.items.map(i => ({ ...i })) };
    setEditing(copy);
    setUseTimeWindow(hasTimeWindow(promo));
    const first = promo.items[0];
    setDefaultKind(first?.kind || 'giam_phan_tram');
    setDefaultValue(first?.value ?? 10);
    setProductQuery('');
  };

  const handleToggle = async (promo: Promotion) => {
    setBusyId(promo.id);
    try {
      await db.setPromotionEnabled(promo.id, !promo.enabled);
      toast.success(promo.enabled ? `Đã tắt "${promo.name}"` : `Đã bật "${promo.name}"`);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Không thể cập nhật chương trình.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (promo: Promotion) => {
    if (!window.confirm(`Xóa chương trình "${promo.name}"?\nCác hóa đơn đã bán vẫn giữ nguyên giá ưu đãi đã tính.`)) return;
    setBusyId(promo.id);
    try {
      await db.deletePromotion(promo.id);
      toast.success(`Đã xóa "${promo.name}"`);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Không thể xóa chương trình.');
    } finally {
      setBusyId(null);
    }
  };

  // ---------- Form ----------
  const selectedIds = new Set(editing?.items.map(i => i.product_id) || []);

  const updateEditing = (patch: Partial<Promotion>) => {
    setEditing(prev => prev ? { ...prev, ...patch } : prev);
  };

  const toggleProduct = (productId: string) => {
    if (!editing) return;
    if (selectedIds.has(productId)) {
      updateEditing({ items: editing.items.filter(i => i.product_id !== productId) });
    } else {
      updateEditing({ items: [...editing.items, { product_id: productId, kind: defaultKind, value: defaultValue }] });
    }
  };

  const toggleCategory = (categoryId: string) => {
    if (!editing) return;
    const ids = products.filter(p => p.category_id === categoryId).map(p => p.id);
    const allSelected = ids.length > 0 && ids.every(id => selectedIds.has(id));
    if (allSelected) {
      updateEditing({ items: editing.items.filter(i => !ids.includes(i.product_id)) });
    } else {
      const toAdd = ids.filter(id => !selectedIds.has(id)).map(id => ({ product_id: id, kind: defaultKind, value: defaultValue }));
      updateEditing({ items: [...editing.items, ...toAdd] });
    }
  };

  const applyDefaultToAll = () => {
    if (!editing) return;
    updateEditing({ items: editing.items.map(i => ({ ...i, kind: defaultKind, value: defaultValue, takeaway_kind: null, takeaway_value: null })) });
    toast.info('Đã áp dụng mức giảm cho tất cả món đã chọn (ngồi lại & mang về)');
  };

  const updateItem = (productId: string, patch: Partial<PromotionItem>) => {
    if (!editing) return;
    updateEditing({ items: editing.items.map(i => i.product_id === productId ? { ...i, ...patch } : i) });
  };

  // Sửa mức giảm MANG VỀ của 1 món (lần đầu sửa thì tách khỏi mức ngồi lại)
  const updateTakeaway = (item: PromotionItem, patch: { kind?: PromoKind; value?: number }) => {
    const current = getItemRule(item, true);
    updateItem(item.product_id, { takeaway_kind: patch.kind ?? current.kind, takeaway_value: patch.value ?? current.value });
  };

  // Đổi phạm vi áp dụng: chỉ còn 1 hình thức thì gộp mức giảm về 1 dòng
  const changeScope = (scope: PromoScope) => {
    if (!editing) return;
    const items = editing.items.map(i => {
      if (scope === 'mang_ve') {
        const rule = getItemRule(i, true);
        return { ...i, kind: rule.kind, value: rule.value, takeaway_kind: null, takeaway_value: null };
      }
      if (scope === 'ngoi_lai') return { ...i, takeaway_kind: null, takeaway_value: null };
      return i;
    });
    updateEditing({ scope, items });
  };

  // Cảnh báo trước khi lưu
  const warnings: string[] = [];
  if (editing) {
    if (editing.end_date < editing.start_date) warnings.push('Ngày kết thúc đang trước ngày bắt đầu.');
    if (useTimeWindow && (!editing.start_time || !editing.end_time || editing.start_time === editing.end_time)) {
      warnings.push('Khung giờ chưa hợp lệ (giờ bắt đầu và kết thúc phải khác nhau).');
    }
    editing.items.forEach(i => {
      const prod = productById[i.product_id];
      if (!prod) return;
      const { dinein, takeaway } = basePrices(prod);
      const sides: Array<{ label: string; takeawaySide: boolean; base: number }> = [];
      if (editing.scope !== 'mang_ve') sides.push({ label: 'ngồi lại', takeawaySide: false, base: dinein });
      if (editing.scope !== 'ngoi_lai') sides.push({ label: 'mang về', takeawaySide: true, base: takeaway });
      sides.forEach(side => {
        // Phạm vi "chỉ mang về" dùng mức giảm chính
        const rule = editing.scope === 'mang_ve' ? getItemRule(i, false) : getItemRule(i, side.takeawaySide);
        if (!(rule.value > 0)) warnings.push(`${prod.name} (${side.label}): chưa nhập mức giảm.`);
        else if (rule.kind === 'giam_phan_tram' && rule.value > 100) warnings.push(`${prod.name} (${side.label}): % giảm tối đa 100.`);
        else if (computePromoPrice(side.base, rule.kind, rule.value) >= side.base) {
          warnings.push(`${prod.name} (${side.label}): giá ưu đãi không thấp hơn giá gốc (sẽ không được giảm).`);
        }
      });
    });
    // Món đang nằm trong chương trình khác trùng thời gian -> báo để admin biết POS sẽ lấy giá thấp nhất
    const overlapping = promotions.filter(p =>
      p.id !== editing.id && p.enabled && p.start_date <= editing.end_date && p.end_date >= editing.start_date
    );
    const overlapNames = new Set<string>();
    overlapping.forEach(p => {
      if (p.items.some(i => selectedIds.has(i.product_id))) overlapNames.add(p.name);
    });
    if (overlapNames.size > 0) {
      warnings.push(`Có món cũng thuộc chương trình: ${Array.from(overlapNames).join(', ')}. Trùng giờ thì POS tự lấy giá thấp nhất.`);
    }
  }

  const handleSave = async () => {
    if (!editing) return;
    const name = editing.name.trim();
    if (!name) { toast.error('Vui lòng nhập tên chương trình'); return; }
    if (!editing.start_date || !editing.end_date) { toast.error('Vui lòng chọn ngày bắt đầu và kết thúc'); return; }
    if (editing.end_date < editing.start_date) { toast.error('Ngày kết thúc phải sau hoặc bằng ngày bắt đầu'); return; }
    if (editing.items.length === 0) { toast.error('Vui lòng chọn ít nhất 1 món'); return; }
    if (useTimeWindow && (!editing.start_time || !editing.end_time || editing.start_time === editing.end_time)) {
      toast.error('Khung giờ chưa hợp lệ'); return;
    }
    const rules = editing.items.flatMap(i => editing.scope === 'tat_ca' ? [getItemRule(i, false), getItemRule(i, true)] : [getItemRule(i, false)]);
    if (rules.some(r => !(r.value > 0))) {
      toast.error('Còn món chưa nhập mức giảm (ô đang trống hoặc bằng 0)'); return;
    }
    if (rules.some(r => r.kind === 'giam_phan_tram' && r.value > 100)) {
      toast.error('% giảm phải từ 1 đến 100'); return;
    }
    setSaving(true);
    try {
      await db.savePromotion({
        ...editing,
        name,
        start_time: useTimeWindow ? editing.start_time : null,
        end_time: useTimeWindow ? editing.end_time : null
      });
      toast.success(editing.id ? `Đã cập nhật "${name}"` : `Đã tạo chương trình "${name}"`);
      setEditing(null);
      await loadData();
    } catch (err: any) {
      toast.error(err?.message || 'Không thể lưu chương trình ưu đãi.');
    } finally {
      setSaving(false);
    }
  };

  const q = productQuery.trim().toLowerCase();
  const visibleProducts = products.filter(p => !q || String(p.name || '').toLowerCase().includes(q) || String(p.id).toLowerCase().includes(q));

  return (
    <div className="space-y-6">
      <div className="bg-white p-6 rounded-3xl shadow-sm border border-coffee-light flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h3 className="font-extrabold text-lg text-coffee-dark flex items-center gap-2">
            <Gift className="w-5 h-5 text-rose-500" /> Chương Trình Ưu Đãi
          </h3>
          <p className="text-xs text-coffee-medium">
            Giảm giá theo món trong khoảng ngày / khung giờ. Món thuộc nhiều chương trình cùng lúc sẽ lấy giá thấp nhất. Bill in giá gốc và giá ưu đãi.
          </p>
        </div>
        <button
          onClick={openCreate}
          disabled={setupMissing}
          className="px-4 py-2.5 bg-coffee-primary hover:bg-coffee-dark text-white font-bold text-xs rounded-2xl transition flex items-center space-x-1.5 shadow w-fit disabled:opacity-50"
        >
          <Plus className="w-4 h-4 text-coffee-accent" />
          <span>Tạo chương trình</span>
        </button>
      </div>

      {setupMissing && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-xs font-semibold flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>
            Supabase chưa có bảng chương trình ưu đãi. Vui lòng chạy file <code className="font-mono">supabase/nang_cap_v3_bao_mat_uu_dai.sql</code> trong SQL Editor rồi tải lại trang.
          </span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16 text-coffee-medium">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : sortedPromotions.length === 0 ? (
        !setupMissing && (
          <div className="bg-white p-10 rounded-3xl border border-dashed border-coffee-light text-center text-xs text-coffee-medium">
            Chưa có chương trình ưu đãi nào. Bấm <strong>Tạo chương trình</strong> để bắt đầu (ví dụ: Giáng sinh giảm 20%).
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {sortedPromotions.map(promo => {
            const status = getPromotionStatus(promo);
            // Cộng cả phần mang về riêng (nếu có) vào thống kê của chương trình
            const st = [stats[promo.id], stats[promo.id + TAKEAWAY_COMPANION_SUFFIX]].reduce(
              (acc, cur) => cur ? {
                orders: acc.orders + cur.orders,
                quantity: acc.quantity + cur.quantity,
                revenue: acc.revenue + cur.revenue,
                savings: acc.savings + cur.savings
              } : acc,
              { orders: 0, quantity: 0, revenue: 0, savings: 0 }
            );
            return (
              <div key={promo.id} className={`bg-white p-5 rounded-3xl shadow-sm border border-coffee-light space-y-3 ${status === 'da_ket_thuc' ? 'opacity-70' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h4 className="font-extrabold text-sm text-coffee-dark truncate">{promo.name}</h4>
                    <p className="text-[11px] text-coffee-medium flex flex-wrap items-center gap-x-3 gap-y-1 mt-1">
                      <span className="inline-flex items-center gap-1"><CalendarDays className="w-3.5 h-3.5" />{formatDate(promo.start_date)} → {formatDate(promo.end_date)}</span>
                      <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{hasTimeWindow(promo) ? `${promo.start_time} - ${promo.end_time}` : 'Cả ngày'}</span>
                    </p>
                    <p className="text-[11px] text-coffee-medium mt-0.5">{PROMO_SCOPE_LABELS[promo.scope]} • {promo.items.length} món</p>
                  </div>
                  <span className={`px-2 py-1 rounded-lg border text-[10px] font-extrabold shrink-0 ${STATUS_STYLES[status]}`}>
                    {PROMO_STATUS_LABELS[status]}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {promo.items.slice(0, 8).map(i => {
                    const prod = productById[i.product_id];
                    const label = itemHasTakeawayOverride(i)
                      ? `ngồi ${ruleLabel(getItemRule(i, false))} • mang về ${ruleLabel(getItemRule(i, true))}`
                      : ruleLabel(getItemRule(i, false));
                    return (
                      <span key={i.product_id} className="px-2 py-0.5 rounded-lg bg-rose-50 border border-rose-200 text-[10px] font-bold text-rose-700">
                        {prod?.name || i.product_id} {label}
                      </span>
                    );
                  })}
                  {promo.items.length > 8 && (
                    <span className="px-2 py-0.5 rounded-lg bg-gray-50 border border-gray-200 text-[10px] font-bold text-gray-500">+{promo.items.length - 8} món</span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="p-2 rounded-xl bg-[#FAF6F0]">
                    <p className="text-[10px] text-coffee-medium">Đã bán</p>
                    <p className="font-black text-sm text-coffee-dark">{st?.quantity || 0} ly</p>
                  </div>
                  <div className="p-2 rounded-xl bg-[#FAF6F0]">
                    <p className="text-[10px] text-coffee-medium">Doanh thu</p>
                    <p className="font-black text-sm text-coffee-dark">{formatMoney(st?.revenue || 0)}</p>
                  </div>
                  <div className="p-2 rounded-xl bg-rose-50">
                    <p className="text-[10px] text-rose-700">Đã giảm</p>
                    <p className="font-black text-sm text-rose-700">{formatMoney(st?.savings || 0)}</p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    onClick={() => handleToggle(promo)}
                    disabled={busyId === promo.id}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition ${promo.enabled ? 'bg-white text-gray-700 border-gray-300 hover:bg-gray-50' : 'bg-emerald-600 text-white border-emerald-700 hover:bg-emerald-700'}`}
                  >
                    {promo.enabled ? 'Tắt' : 'Bật'}
                  </button>
                  <button onClick={() => openEdit(promo)} className="px-3 py-1.5 rounded-xl text-[11px] font-bold border border-coffee-light text-coffee-primary hover:bg-coffee-light flex items-center gap-1">
                    <Edit className="w-3.5 h-3.5" /> Sửa
                  </button>
                  <button onClick={() => openEdit(promo, true)} className="px-3 py-1.5 rounded-xl text-[11px] font-bold border border-coffee-light text-coffee-primary hover:bg-coffee-light flex items-center gap-1">
                    <Copy className="w-3.5 h-3.5" /> Nhân bản
                  </button>
                  <button
                    onClick={() => handleDelete(promo)}
                    disabled={busyId === promo.id}
                    className="px-3 py-1.5 rounded-xl text-[11px] font-bold border border-red-200 text-red-600 hover:bg-red-50 flex items-center gap-1 ml-auto"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Xóa
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* ---------- FORM TẠO / SỬA ---------- */}
      {editing && (
        <div className="fixed inset-0 z-[100] bg-black/60 backdrop-blur-sm overflow-y-auto p-3 sm:p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] flex justify-center items-start">
          <div className="bg-white rounded-3xl p-5 sm:p-7 max-w-3xl w-full shadow-2xl space-y-5 border border-coffee-accent/40 my-auto">
            <div className="flex items-center justify-between border-b border-coffee-light pb-3">
              <h3 className="font-extrabold text-base sm:text-lg text-coffee-dark">
                {editing.id ? 'Sửa chương trình ưu đãi' : 'Tạo chương trình ưu đãi'}
              </h3>
              <button onClick={() => setEditing(null)} className="p-1 hover:bg-coffee-light rounded-lg text-coffee-medium cursor-pointer">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <label className="space-y-1 sm:col-span-2">
                <span className="font-bold text-coffee-dark">Tên chương trình</span>
                <input
                  type="text"
                  value={editing.name}
                  onChange={e => updateEditing({ name: e.target.value })}
                  placeholder="Ví dụ: Giáng sinh 2026"
                  className="w-full px-3 py-2.5 rounded-xl border border-coffee-light bg-[#FAF6F0] outline-none focus:border-coffee-primary"
                />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-coffee-dark">Từ ngày</span>
                <input type="date" value={editing.start_date} onChange={e => updateEditing({ start_date: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-coffee-light bg-[#FAF6F0] outline-none focus:border-coffee-primary" />
              </label>
              <label className="space-y-1">
                <span className="font-bold text-coffee-dark">Đến hết ngày</span>
                <input type="date" value={editing.end_date} onChange={e => updateEditing({ end_date: e.target.value })}
                  className="w-full px-3 py-2.5 rounded-xl border border-coffee-light bg-[#FAF6F0] outline-none focus:border-coffee-primary" />
              </label>

              <div className="sm:col-span-2 space-y-2">
                <label className="flex items-center gap-2 font-bold text-coffee-dark cursor-pointer w-fit">
                  <input
                    type="checkbox"
                    checked={useTimeWindow}
                    onChange={e => {
                      setUseTimeWindow(e.target.checked);
                      if (e.target.checked && !editing.start_time) updateEditing({ start_time: '14:00', end_time: '17:00' });
                    }}
                    className="w-4 h-4 accent-coffee-primary"
                  />
                  Chỉ áp dụng trong khung giờ (giờ vàng)
                </label>
                {useTimeWindow ? (
                  <div className="flex items-center gap-2">
                    <input type="time" value={editing.start_time || ''} onChange={e => updateEditing({ start_time: e.target.value })}
                      className="px-3 py-2 rounded-xl border border-coffee-light bg-[#FAF6F0] outline-none" />
                    <span>đến</span>
                    <input type="time" value={editing.end_time || ''} onChange={e => updateEditing({ end_time: e.target.value })}
                      className="px-3 py-2 rounded-xl border border-coffee-light bg-[#FAF6F0] outline-none" />
                    <span className="text-coffee-medium">mỗi ngày</span>
                  </div>
                ) : (
                  <p className="text-coffee-medium">Áp dụng cả ngày.</p>
                )}
              </div>

              <div className="sm:col-span-2 space-y-1">
                <span className="font-bold text-coffee-dark">Áp dụng cho</span>
                <div className="flex flex-wrap gap-2">
                  {(Object.keys(PROMO_SCOPE_LABELS) as PromoScope[]).map(scope => (
                    <button
                      key={scope}
                      type="button"
                      onClick={() => changeScope(scope)}
                      className={`px-3 py-2 rounded-xl border font-bold ${editing.scope === scope ? 'bg-coffee-primary text-white border-coffee-primary' : 'bg-white text-coffee-dark border-coffee-light hover:bg-coffee-light'}`}
                    >
                      {PROMO_SCOPE_LABELS[scope]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="sm:col-span-2 p-3 rounded-2xl bg-[#FAF6F0] border border-coffee-light space-y-2">
                <span className="font-bold text-coffee-dark">Mức giảm mặc định cho món được chọn</span>
                <div className="flex flex-wrap items-center gap-2">
                  <select value={defaultKind} onChange={e => setDefaultKind(e.target.value as PromoKind)}
                    className="px-3 py-2 rounded-xl border border-coffee-light bg-white outline-none">
                    {(Object.keys(PROMO_KIND_LABELS) as PromoKind[]).map(k => <option key={k} value={k}>{PROMO_KIND_LABELS[k]}</option>)}
                  </select>
                  <NumberField value={defaultValue} onChange={setDefaultValue}
                    className="w-28 px-3 py-2 rounded-xl border border-coffee-light bg-white outline-none" />
                  <span className="text-coffee-medium">{defaultKind === 'giam_phan_tram' ? '%' : 'đ'}</span>
                  <button type="button" onClick={applyDefaultToAll} disabled={editing.items.length === 0}
                    className="px-3 py-2 rounded-xl bg-white border border-coffee-light font-bold text-coffee-primary hover:bg-coffee-light disabled:opacity-50">
                    Áp dụng cho tất cả món đã chọn
                  </button>
                </div>
              </div>
            </div>

            {/* Chọn món */}
            <div className="space-y-2 text-xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <span className="font-bold text-coffee-dark">Chọn món ({editing.items.length} đã chọn)</span>
                <div className="relative sm:w-64">
                  <input type="text" value={productQuery} onChange={e => setProductQuery(e.target.value)} placeholder="Tìm món..."
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-coffee-light bg-[#FAF6F0] outline-none" />
                  <Search className="w-3.5 h-3.5 text-coffee-medium/60 absolute left-2.5 top-2.5" />
                </div>
              </div>
              <div className="max-h-[45vh] overflow-y-auto space-y-3 pr-1 border border-coffee-light rounded-2xl p-3">
                {categories.map(cat => {
                  const catProducts = visibleProducts.filter(p => p.category_id === cat.id);
                  if (catProducts.length === 0) return null;
                  const allSelected = products.filter(p => p.category_id === cat.id).every(p => selectedIds.has(p.id));
                  return (
                    <div key={cat.id} className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-extrabold text-coffee-primary">{cat.name}</span>
                        <button type="button" onClick={() => toggleCategory(cat.id)} className="text-[11px] font-bold text-coffee-medium hover:text-coffee-primary underline">
                          {allSelected ? 'Bỏ chọn cả nhóm' : 'Chọn cả nhóm'}
                        </button>
                      </div>
                      {catProducts.map(prod => {
                        const item = editing.items.find(i => i.product_id === prod.id);
                        const { dinein, takeaway } = basePrices(prod);
                        return (
                          <div key={prod.id} className={`flex flex-wrap items-center gap-2 p-2 rounded-xl border ${item ? 'bg-rose-50/60 border-rose-200' : 'bg-white border-gray-100'}`}>
                            <label className="flex items-center gap-2 flex-1 min-w-[160px] cursor-pointer">
                              <input type="checkbox" checked={!!item} onChange={() => toggleProduct(prod.id)} className="w-4 h-4 accent-coffee-primary" />
                              <span className="font-bold text-coffee-dark">{prod.name}</span>
                            </label>
                            {item ? (
                              <div className="w-full space-y-1.5 pl-6">
                                {/* Ngồi lại (hoặc mức chung khi chỉ áp dụng 1 hình thức) */}
                                <RuleRow
                                  label={editing.scope === 'mang_ve' ? 'Mang về' : 'Ngồi lại'}
                                  kind={item.kind}
                                  value={item.value}
                                  basePrice={editing.scope === 'mang_ve' ? takeaway : dinein}
                                  onKind={kind => updateItem(prod.id, { kind })}
                                  onValue={value => updateItem(prod.id, { value })}
                                />
                                {editing.scope === 'tat_ca' && (
                                  <RuleRow
                                    label="Mang về"
                                    kind={getItemRule(item, true).kind}
                                    value={getItemRule(item, true).value}
                                    basePrice={takeaway}
                                    hint={itemHasTakeawayOverride(item) ? undefined : '(giống ngồi lại)'}
                                    onKind={kind => updateTakeaway(item, { kind })}
                                    onValue={value => updateTakeaway(item, { value })}
                                    onReset={itemHasTakeawayOverride(item) ? () => updateItem(prod.id, { takeaway_kind: null, takeaway_value: null }) : undefined}
                                  />
                                )}
                              </div>
                            ) : (
                              <span className="text-[11px] text-coffee-medium">{formatMoney(dinein)}{takeaway !== dinein ? ` / mang về ${formatMoney(takeaway)}` : ''}</span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            </div>

            {warnings.length > 0 && (
              <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-amber-900 text-[11px] space-y-1">
                {warnings.slice(0, 6).map((w, idx) => (
                  <p key={idx} className="flex items-start gap-1.5"><AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />{w}</p>
                ))}
                {warnings.length > 6 && <p>... và {warnings.length - 6} cảnh báo khác</p>}
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-coffee-light">
              <button onClick={() => setEditing(null)} className="px-4 py-2.5 rounded-2xl text-xs font-bold border border-coffee-light text-coffee-medium hover:bg-coffee-light">
                Hủy
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="px-5 py-2.5 rounded-2xl text-xs font-bold bg-coffee-primary hover:bg-coffee-dark text-white shadow flex items-center gap-1.5 disabled:opacity-60"
              >
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                {editing.id ? 'Lưu thay đổi' : 'Tạo chương trình'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ruleLabel(rule: { kind: PromoKind; value: number }): string {
  if (rule.kind === 'dong_gia') return `đồng giá ${formatMoney(rule.value)}`;
  if (rule.kind === 'giam_phan_tram') return `-${rule.value}%`;
  return `-${formatMoney(rule.value)}`;
}

/**
 * Ô nhập số tiền / %: xóa được hết (để trống), không tự nhảy về 0, tự thêm dấu chấm hàng nghìn.
 * Ô trống được hiểu là 0 và sẽ bị nhắc "chưa nhập mức giảm" khi lưu.
 */
function NumberField({ value, onChange, className }: { value: number; onChange: (v: number) => void; className?: string }) {
  const format = (n: number) => (n > 0 ? n.toLocaleString('vi-VN') : '');
  const [text, setText] = useState(format(value));
  // Giá trị bị đổi từ bên ngoài (ví dụ bấm "Áp dụng cho tất cả") -> cập nhật lại ô
  useEffect(() => {
    const digits = text.replace(/\D/g, '');
    if ((Number(digits) || 0) !== (Number(value) || 0)) setText(format(Number(value) || 0));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);
  return (
    <input
      type="text"
      inputMode="numeric"
      value={text}
      placeholder="0"
      onChange={e => {
        const digits = e.target.value.replace(/\D/g, '').slice(0, 9);
        setText(digits ? Number(digits).toLocaleString('vi-VN') : '');
        onChange(digits ? Number(digits) : 0);
      }}
      className={className}
    />
  );
}

/** 1 dòng mức giảm (Ngồi lại / Mang về) kèm xem trước giá */
function RuleRow({ label, kind, value, basePrice, hint, onKind, onValue, onReset }: {
  label: string;
  kind: PromoKind;
  value: number;
  basePrice: number;
  hint?: string;
  onKind: (k: PromoKind) => void;
  onValue: (v: number) => void;
  onReset?: () => void;
}) {
  const promoPrice = computePromoPrice(basePrice, kind, value);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="w-16 font-bold text-coffee-dark text-[11px]">{label}</span>
      <select value={kind} onChange={e => onKind(e.target.value as PromoKind)}
        className="px-2 py-1 rounded-lg border border-coffee-light bg-white outline-none">
        {(Object.keys(PROMO_KIND_LABELS) as PromoKind[]).map(k => <option key={k} value={k}>{PROMO_KIND_LABELS[k]}</option>)}
      </select>
      <NumberField value={value} onChange={onValue}
        className="w-24 px-2 py-1 rounded-lg border border-coffee-light bg-white outline-none" />
      <span className="text-coffee-medium text-[11px]">{kind === 'giam_phan_tram' ? '%' : 'đ'}</span>
      <span className="text-[11px] text-coffee-medium">
        <s className="text-gray-400">{formatMoney(basePrice)}</s> → <b className={promoPrice < basePrice ? 'text-rose-600' : 'text-gray-500'}>{formatMoney(promoPrice)}</b>
      </span>
      {hint && <span className="text-[10px] text-coffee-medium italic">{hint}</span>}
      {onReset && (
        <button type="button" onClick={onReset} className="text-[10px] font-bold text-coffee-medium underline hover:text-coffee-primary">
          Dùng giống ngồi lại
        </button>
      )}
    </div>
  );
}

function daysBetween(a: string, b: string): number {
  return Math.round((new Date(`${b}T00:00:00Z`).getTime() - new Date(`${a}T00:00:00Z`).getTime()) / 86400000);
}
