// =========================================================================
// KHUNG GIỜ CA LÀM VIỆC - AVA COFFEE HÓC MÔN
// - Ca sáng: 05:30 - 11:30
// - Ca chiều / Ca tối: 17:00 - 21:00
// Dùng chung cho chấm công của nhân viên, sửa giờ ca và chấm công ngoài giờ của quản lý.
// Chấm công ngoài giờ của quản lý được nới thêm 30 phút trước và sau giờ ca (OVERTIME_GRACE_MINUTES).
// =========================================================================

export const MORNING_SHIFT = { label: 'Ca sáng', start: 5 * 60 + 30, end: 11 * 60 + 30 };
export const AFTERNOON_SHIFT = { label: 'Ca chiều', start: 17 * 60, end: 21 * 60 };

/** Số phút quản lý được chấm sớm hơn / muộn hơn giờ ca khi chấm công ngoài giờ */
export const OVERTIME_GRACE_MINUTES = 30;

function formatMinutes(total: number): string {
  const h = Math.floor(total / 60);
  const m = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Khung giờ của 1 ca theo tên ca đã lưu ("Ca sáng (...)", "Ca chiều (...)", "Ca tối (...)") */
export function getShiftWindow(shiftName: string) {
  const name = (shiftName || '').toLowerCase();
  if (name.includes('sáng')) return MORNING_SHIFT;
  if (name.includes('chiều') || name.includes('tối')) return AFTERNOON_SHIFT;
  return null;
}

/**
 * Trả về câu báo lỗi nếu giờ (tính bằng phút trong ngày) nằm ngoài khung giờ của ca, hợp lệ thì trả về null.
 * graceMinutes: số phút được nới thêm trước giờ bắt đầu và sau giờ kết thúc ca (mặc định 0).
 */
export function getShiftTimeError(shiftName: string, totalMinutes: number, graceMinutes = 0): string | null {
  const win = getShiftWindow(shiftName);
  if (!win || Number.isNaN(totalMinutes)) return null;
  const start = win.start - graceMinutes;
  const end = win.end + graceMinutes;
  if (totalMinutes < start || totalMinutes > end) {
    const label = (shiftName || '').toLowerCase().includes('tối') ? 'Ca tối' : win.label;
    return `Giờ khai báo ${label} chỉ được trong khoảng từ ${formatMinutes(start)} đến ${formatMinutes(end)}!`;
  }
  return null;
}
