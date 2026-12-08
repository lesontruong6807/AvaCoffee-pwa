// =========================================================================
// KHUNG GIỜ CA LÀM VIỆC - AVA COFFEE HÓC MÔN
// - Ca sáng: 05:30 - 11:30
// - Ca chiều / Ca tối: 17:00 - 21:00
// Dùng chung cho chấm công của nhân viên, sửa giờ ca và chấm công ngoài giờ của quản lý.
// =========================================================================

export const MORNING_SHIFT = { label: 'Ca sáng', start: 5 * 60 + 30, end: 11 * 60 + 30, text: '05:30 đến 11:30' };
export const AFTERNOON_SHIFT = { label: 'Ca chiều', start: 17 * 60, end: 21 * 60, text: '17:00 đến 21:00' };

/** Khung giờ của 1 ca theo tên ca đã lưu ("Ca sáng (...)", "Ca chiều (...)", "Ca tối (...)") */
export function getShiftWindow(shiftName: string) {
  const name = (shiftName || '').toLowerCase();
  if (name.includes('sáng')) return MORNING_SHIFT;
  if (name.includes('chiều') || name.includes('tối')) return AFTERNOON_SHIFT;
  return null;
}

/** Trả về câu báo lỗi nếu giờ (tính bằng phút trong ngày) nằm ngoài khung giờ của ca, hợp lệ thì trả về null */
export function getShiftTimeError(shiftName: string, totalMinutes: number): string | null {
  const win = getShiftWindow(shiftName);
  if (!win || Number.isNaN(totalMinutes)) return null;
  if (totalMinutes < win.start || totalMinutes > win.end) {
    const label = (shiftName || '').toLowerCase().includes('tối') ? 'Ca tối' : win.label;
    return `Giờ khai báo ${label} chỉ được trong khoảng từ ${win.text}!`;
  }
  return null;
}
