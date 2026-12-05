'use client';

// =========================================================================
// THÔNG BÁO CHƯƠNG TRÌNH ƯU ĐÃI CHO NHÂN VIÊN
// - variant "full"   : thẻ lớn trên trang tổng quan (đang diễn ra + sắp diễn ra + giờ vàng hôm nay)
// - variant "compact": dải mỏng dưới thanh trên cùng của màn hình POS
// Tự cập nhật khi Admin sửa chương trình (sự kiện menu_update) và mỗi phút (khung giờ vàng).
// =========================================================================

import React, { useEffect, useMemo, useState } from 'react';
import { db, onRealtimeEvent } from '@/lib/database';
import {
  computePromoPrice,
  daysFromToday,
  describeNextWindow,
  describeRemaining,
  describeStartsIn,
  describeTimeWindow,
  formatShortDate,
  formatWeekdayDate,
  getItemRule,
  getPromotionHighlights,
  itemHasTakeawayOverride,
  PROMO_SCOPE_LABELS,
  type Promotion
} from '@/lib/promotions';
import { Gift, CalendarDays, Clock, Sparkles, Tag, ChevronRight } from 'lucide-react';

interface Props {
  variant?: 'full' | 'compact';
  /** POS đã tải sẵn danh sách thì truyền vào để khỏi tải lại */
  promotions?: Promotion[];
  products?: any[];
}

function money(n: number): string {
  return Math.round(n).toLocaleString('vi-VN');
}

export default function PromotionBanner({ variant = 'full', promotions: externalPromotions, products: externalProducts }: Props) {
  const [ownPromotions, setOwnPromotions] = useState<Promotion[]>([]);
  const [ownProducts, setOwnProducts] = useState<any[]>([]);
  const [, setTick] = useState(0);

  const selfLoad = !externalPromotions;
  useEffect(() => {
    const timer = setInterval(() => setTick(t => t + 1), 60 * 1000);
    if (!selfLoad) return () => clearInterval(timer);

    let cancelled = false;
    const load = (force = false) => {
      db.getPromotions(force).then(list => { if (!cancelled) setOwnPromotions(list); }).catch(() => {});
      if (!externalProducts) {
        db.getProducts().then(list => { if (!cancelled) setOwnProducts(list || []); }).catch(() => {});
      }
    };
    load();
    const unsub = onRealtimeEvent('menu_update', () => load(true));
    return () => {
      cancelled = true;
      clearInterval(timer);
      unsub?.();
    };
  }, [selfLoad, externalProducts]);

  const promotions = externalPromotions || ownPromotions;
  const products = externalProducts || ownProducts;
  const productById = useMemo(() => {
    const map: { [id: string]: any } = {};
    (products || []).forEach(p => { map[p.id] = p; });
    return map;
  }, [products]);

  const now = new Date();
  const { live, todayLater, upcoming } = getPromotionHighlights(promotions, variant === 'compact' ? 7 : 30, now);
  if (live.length === 0 && todayLater.length === 0 && upcoming.length === 0) return null;

  // ---------------- DẢI GỌN TRÊN POS ----------------
  if (variant === 'compact') {
    if (live.length > 0) {
      const p = live[0];
      return (
        <div className="shrink-0 h-8 px-3 flex items-center gap-2 bg-gradient-to-r from-[#6B1E2A] via-[#4E1820] to-[#3A1A12] text-white text-[11px] border-b border-amber-300/30 overflow-hidden">
          <span className="relative flex w-2 h-2 shrink-0">
            <span className="absolute inline-flex w-full h-full rounded-full bg-amber-300 opacity-75 animate-ping" />
            <span className="relative inline-flex w-2 h-2 rounded-full bg-amber-300" />
          </span>
          <Gift className="w-3.5 h-3.5 text-amber-300 shrink-0" />
          <span className="truncate">
            <span className="text-white/80">Đang trong chương trình: </span>
            <b className="text-amber-200">{p.name}</b>
            <span className="text-white/50 mx-1.5">•</span>
            <span className="text-white/85">{formatShortDate(p.start_date)} – {formatShortDate(p.end_date)}</span>
            <span className="text-white/50 mx-1.5">•</span>
            <span className="text-white/85">{describeRemaining(p, now)}</span>
            <span className="text-white/50 mx-1.5">•</span>
            <span className="text-white/85">{p.items.length} món giảm giá (đã tự áp dụng)</span>
            {live.length > 1 && <span className="ml-1.5 px-1.5 py-0.5 rounded bg-white/15 font-bold">+{live.length - 1} chương trình</span>}
          </span>
        </div>
      );
    }
    const next = todayLater[0] || upcoming[0];
    const isToday = todayLater.length > 0;
    return (
      <div className="shrink-0 h-8 px-3 flex items-center gap-2 bg-amber-50 text-amber-900 text-[11px] border-b border-amber-200 overflow-hidden">
        <CalendarDays className="w-3.5 h-3.5 text-amber-600 shrink-0" />
        <span className="truncate">
          <span className="font-bold uppercase tracking-wide text-[10px] text-amber-700 mr-1.5">Sắp diễn ra</span>
          <b>{next.name}</b>
          <span className="text-amber-400 mx-1.5">•</span>
          {isToday
            ? <span>Giờ vàng {next.start_time} – {next.end_time} ({describeNextWindow(next, now).toLowerCase()})</span>
            : <span>{formatWeekdayDate(next.start_date)} ({describeStartsIn(next, now).toLowerCase()})</span>}
          <span className="text-amber-400 mx-1.5">•</span>
          <span>{next.items.length} món</span>
        </span>
      </div>
    );
  }

  // ---------------- THẺ LỚN TRANG TỔNG QUAN ----------------
  const renderChips = (p: Promotion, dark: boolean) => {
    const shown = p.items.slice(0, 8);
    return (
      <div className="flex flex-wrap gap-1.5">
        {shown.map(i => {
          const prod = productById[i.product_id];
          if (!prod) return null;
          const dinein = Number(prod.dinein_price ?? prod.price ?? 0);
          const takeaway = Number(prod.takeaway_price ?? prod.price ?? 0);
          const onlyTakeaway = p.scope === 'mang_ve';
          const base = onlyTakeaway ? takeaway : dinein;
          const rule = getItemRule(i, onlyTakeaway);
          const price = computePromoPrice(base, rule.kind, rule.value);
          const split = itemHasTakeawayOverride(i);
          const takeawayRule = getItemRule(i, true);
          return (
            <span
              key={i.product_id}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-[11px] border ${
                dark ? 'bg-white/10 border-white/15 text-white' : 'bg-[#FAF6F0] border-coffee-light text-coffee-dark'
              }`}
            >
              <span className="font-bold">{prod.name}</span>
              {price < base && <s className={dark ? 'text-white/45' : 'text-gray-400'}>{money(base)}</s>}
              <b className={dark ? 'text-amber-200' : 'text-rose-600'}>{money(price)}đ</b>
              {split && (
                <span className={dark ? 'text-white/70' : 'text-coffee-medium'}>
                  · mang về <b className={dark ? 'text-amber-200' : 'text-rose-600'}>{money(computePromoPrice(takeaway, takeawayRule.kind, takeawayRule.value))}đ</b>
                </span>
              )}
            </span>
          );
        })}
        {p.items.length > shown.length && (
          <span className={`inline-flex items-center px-2.5 py-1 rounded-xl text-[11px] font-bold ${dark ? 'bg-white/5 text-white/70' : 'bg-gray-50 text-gray-500'}`}>
            +{p.items.length - shown.length} món khác
          </span>
        )}
      </div>
    );
  };

  return (
    <div className="space-y-3">
      {/* ĐANG DIỄN RA */}
      {live.map(p => {
        const left = Math.max(0, daysFromToday(p.end_date, now));
        return (
          <div key={p.id} className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#6B1E2A] via-[#4E1820] to-[#2B1410] text-white p-5 sm:p-6 shadow-lg border border-amber-300/20">
            <div className="absolute -right-10 -top-10 w-48 h-48 rounded-full bg-amber-300/15 blur-2xl pointer-events-none" />
            <div className="absolute left-1/3 -bottom-16 w-56 h-40 rounded-full bg-rose-400/10 blur-2xl pointer-events-none" />
            <Sparkles className="absolute right-6 bottom-5 w-16 h-16 text-amber-200/10 pointer-events-none" />

            <div className="relative z-10 flex items-start gap-3 sm:gap-4">
              <div className="w-10 h-10 sm:w-12 sm:h-12 rounded-2xl bg-gradient-to-br from-amber-200 to-amber-500 flex items-center justify-center shadow-md shrink-0 ring-4 ring-amber-300/20">
                <Gift className="w-5 h-5 sm:w-6 sm:h-6 text-[#4E1820]" />
              </div>

              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center gap-2">
                  <span className="relative flex w-2 h-2">
                    <span className="absolute inline-flex w-full h-full rounded-full bg-emerald-300 opacity-75 animate-ping" />
                    <span className="relative inline-flex w-2 h-2 rounded-full bg-emerald-300" />
                  </span>
                  <span className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-200">Đang diễn ra</span>
                </div>
                <h3 className="text-lg sm:text-2xl font-black tracking-tight leading-tight">
                  <span className="text-white/85 font-bold">Đang trong chương trình: </span>
                  <span className="text-amber-200">{p.name}</span>
                </h3>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-white/80">
                  <span className="inline-flex items-center gap-1"><CalendarDays className="w-3.5 h-3.5 text-amber-200/80" />{formatShortDate(p.start_date)} – {formatShortDate(p.end_date)}</span>
                  <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-amber-200/80" />{describeTimeWindow(p)}</span>
                  <span className="inline-flex items-center gap-1"><Tag className="w-3.5 h-3.5 text-amber-200/80" />{PROMO_SCOPE_LABELS[p.scope]}</span>
                </div>
              </div>

              <div className="text-center shrink-0 rounded-2xl bg-white/10 border border-white/15 px-2.5 sm:px-4 py-2 sm:py-2.5 self-start min-w-[64px]">
                {left > 0 ? (
                  <>
                    <p className="text-xl sm:text-2xl font-black leading-none text-amber-200">{left + 1}</p>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-white/70 mt-1">ngày còn lại</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-black leading-none text-amber-200">Ngày cuối</p>
                    <p className="text-[10px] font-bold uppercase tracking-wider text-white/70 mt-1">{describeRemaining(p, now)}</p>
                  </>
                )}
              </div>
            </div>

            <div className="relative z-10 mt-4 pt-4 border-t border-white/10 space-y-3">
              {renderChips(p, true)}
              <p className="text-[11px] text-white/70 flex items-center gap-1.5">
                <ChevronRight className="w-3.5 h-3.5 text-amber-200" />
                Giá ưu đãi đã tự áp dụng trên POS và in trên bill. Nhớ giới thiệu chương trình cho khách nhé!
              </p>
            </div>
          </div>
        );
      })}

      {/* SẮP DIỄN RA (bao gồm giờ vàng hôm nay chưa tới giờ) */}
      {[...todayLater, ...upcoming].map(p => {
        const isToday = todayLater.includes(p);
        return (
          <div key={p.id} className="relative overflow-hidden bg-white rounded-3xl border border-coffee-light shadow-sm p-5">
            <div className="absolute left-0 top-0 bottom-0 w-1.5 bg-gradient-to-b from-amber-300 to-amber-600" />
            <div className="flex flex-wrap sm:flex-nowrap items-start sm:items-center gap-3 sm:gap-4 pl-2">
              <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center shrink-0">
                <CalendarDays className="w-5 h-5 text-amber-700" />
              </div>
              <div className="flex-1 min-w-0 basis-[calc(100%-3.25rem)] sm:basis-0 space-y-1">
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-amber-700">
                  {isToday ? 'Giờ vàng' : 'Sắp diễn ra'}
                </span>
                <h3 className="text-base sm:text-lg font-black text-coffee-dark tracking-tight truncate">{p.name}</h3>
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-coffee-medium">
                  <span className="inline-flex items-center gap-1"><CalendarDays className="w-3.5 h-3.5" />{isToday ? `${p.start_time} – ${p.end_time} mỗi ngày, đến ${formatShortDate(p.end_date)}` : `${formatWeekdayDate(p.start_date)} → ${formatShortDate(p.end_date)}`}</span>
                  {!isToday && <span className="inline-flex items-center gap-1"><Clock className="w-3.5 h-3.5" />{describeTimeWindow(p)}</span>}
                  <span className="inline-flex items-center gap-1"><Tag className="w-3.5 h-3.5" />{PROMO_SCOPE_LABELS[p.scope]} • {p.items.length} món</span>
                </div>
              </div>
              <span className="ml-[52px] sm:ml-0 self-start sm:self-center shrink-0 px-3 py-1.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-xs font-black">
                {isToday ? describeNextWindow(p, now) : describeStartsIn(p, now)}
              </span>
            </div>
            <div className="mt-3 pl-2">{renderChips(p, false)}</div>
          </div>
        );
      })}
    </div>
  );
}
