-- =====================================================================================
-- AVA COFFEE HÓC MÔN - NÂNG CẤP DATABASE (lấy các cải tiến từ K300)
-- Chạy 1 lần trong Supabase (dự án Hóc Môn) > SQL Editor > New query > dán toàn bộ > Run.
-- -------------------------------------------------------------------------------------
-- An toàn với dữ liệu đang có:
--   * KHÔNG xóa / sửa đơn hàng, doanh số, món, công thức, kho, chấm công, nhân viên, mật khẩu.
--   * Chạy lại nhiều lần cũng không sao (mọi lệnh đều "if not exists" / "create or replace").
--   * App vẫn chạy bình thường kể cả khi CHƯA chạy file này (app tự dùng cách cũ).
-- Nội dung:
--   1. Chỉ mục (index) giúp tải đơn / kho / chấm công nhanh hơn
--   2-3. Hàm trừ / cộng kho NGUYÊN TỬ (nhiều máy bán cùng lúc không lệch kho)
--   4. Kho ảnh món (Supabase Storage)
--   5. Realtime cho bảng công thức
--   6. Cột giá Mang về / Ngồi lại cho món (để trống = dùng giá bán hiện tại)
--   7. Chương trình ưu đãi
--   8. Bảng cấu hình cửa hàng & máy in (đồng bộ cài đặt giữa các máy)
-- KHÔNG có phần bảo mật đăng nhập (để làm sau).
-- =====================================================================================

-- -------------------------------------------------------------------------------------
-- 1. CHỈ MỤC (INDEX)
-- -------------------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_hoadon_trang_thai_ngay   ON public.hoadon (trang_thai_thanh_toan, ngay_tao DESC);
CREATE INDEX IF NOT EXISTS idx_hoadon_ban_chua_tt       ON public.hoadon (id_ban, trang_thai_thanh_toan);
CREATE INDEX IF NOT EXISTS idx_hoadon_ngay_tao          ON public.hoadon (ngay_tao DESC);
CREATE INDEX IF NOT EXISTS idx_hoadon_ngay_thanh_toan   ON public.hoadon (ngay_thanh_toan DESC);
CREATE INDEX IF NOT EXISTS idx_hoadon_nhan_vien         ON public.hoadon (id_nhan_vien, ngay_tao DESC);

CREATE INDEX IF NOT EXISTS idx_hoadondetail_idhoadon    ON public.hoadondetail (idhoadon);
CREATE INDEX IF NOT EXISTS idx_hoadondetail_idsp        ON public.hoadondetail (idsp);

CREATE INDEX IF NOT EXISTS idx_lichsukho_thoi_gian      ON public.lichsukho (thoi_gian_tao DESC);
CREATE INDEX IF NOT EXISTS idx_lichsukho_loai_thoi_gian ON public.lichsukho (loai_giao_dich, thoi_gian_tao DESC);
CREATE INDEX IF NOT EXISTS idx_lichsukho_nguyenlieu     ON public.lichsukho (id_nguyen_lieu, loai_giao_dich, thoi_gian_tao DESC);
CREATE INDEX IF NOT EXISTS idx_lichsukho_trang_thai     ON public.lichsukho (trang_thai);

CREATE INDEX IF NOT EXISTS idx_congthuc_san_pham        ON public.congthuc (id_san_pham);
CREATE INDEX IF NOT EXISTS idx_chamcong_nhan_vien       ON public.chamcong (id_nhan_vien, gio_vao DESC);
CREATE INDEX IF NOT EXISTS idx_chamcong_trang_thai      ON public.chamcong (trang_thai);
CREATE INDEX IF NOT EXISTS idx_nghiphep_nhan_vien       ON public.nghiphep (id_nhan_vien, ngay_nop DESC);


-- -------------------------------------------------------------------------------------
-- 2. HÀM TRỪ KHO KHI BÁN HÀNG (NGUYÊN TỬ)
-- p_changes: [{ "id_nguyen_lieu": "ing_caphe", "so_luong": 40 }, ...]  (app đã tính sẵn theo công thức + loại ly)
-- * Trừ thẳng trên server: so_luong_ton = so_luong_ton - x  (không đọc-rồi-ghi đè như trước)
-- * Gộp vào 1 dòng nhật ký "Bán hàng" mỗi nguyên liệu mỗi ngày (giờ Việt Nam) giống hệt cách cũ
-- * Khóa theo thứ tự mã nguyên liệu để 2 máy cùng thanh toán không bị kẹt (deadlock)
-- -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ava_tru_kho_ban_hang(p_changes jsonb, p_ghi_chu text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  r record;
  v_day date := (now() AT TIME ZONE 'Asia/Ho_Chi_Minh')::date;
  v_log_id text;
  v_count integer := 0;
BEGIN
  FOR r IN
    SELECT e->>'id_nguyen_lieu' AS ing, SUM((e->>'so_luong')::numeric) AS qty
    FROM jsonb_array_elements(COALESCE(p_changes, '[]'::jsonb)) AS e
    WHERE COALESCE(e->>'id_nguyen_lieu', '') <> ''
    GROUP BY e->>'id_nguyen_lieu'
    ORDER BY 1
  LOOP
    CONTINUE WHEN r.qty IS NULL OR r.qty <= 0;

    UPDATE public.nguyenlieu
       SET so_luong_ton = GREATEST(0, COALESCE(so_luong_ton, 0) - r.qty)
     WHERE id = r.ing;
    CONTINUE WHEN NOT FOUND;

    SELECT id INTO v_log_id
      FROM public.lichsukho
     WHERE id_nguyen_lieu = r.ing
       AND loai_giao_dich = 'Bán hàng'
       AND (thoi_gian_tao AT TIME ZONE 'Asia/Ho_Chi_Minh')::date = v_day
     ORDER BY thoi_gian_tao DESC
     LIMIT 1
     FOR UPDATE;

    IF v_log_id IS NOT NULL THEN
      UPDATE public.lichsukho
         SET so_luong_thay_doi = so_luong_thay_doi - r.qty,
             thoi_gian_tao = now()
       WHERE id = v_log_id;
    ELSE
      INSERT INTO public.lichsukho (id, id_nguyen_lieu, so_luong_thay_doi, loai_giao_dich, chi_phi, ghi_chu, trang_thai)
      VALUES (
        'inv_' || substr(md5(random()::text || clock_timestamp()::text || r.ing), 1, 10),
        r.ing,
        -r.qty,
        'Bán hàng',
        0,
        COALESCE(p_ghi_chu, 'Khấu trừ tổng hợp bán hàng POS ngày ' || to_char(v_day, 'DD/MM/YYYY')),
        'Đã duyệt'
      );
    END IF;

    v_log_id := NULL;
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;


-- -------------------------------------------------------------------------------------
-- 3. HÀM CỘNG / TRỪ KHO CÓ GHI NHẬT KÝ (hoàn kho khi hủy đơn, thu hồi kho khi từ chối hủy)
-- p_changes: [{ "id_nguyen_lieu": "...", "so_luong": 5, "ghi_chu": "..." }]  so_luong > 0: cộng kho, < 0: trừ kho
-- -------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.ava_dieu_chinh_kho(
  p_changes jsonb,
  p_loai text DEFAULT 'Khác',
  p_ghi_chu text DEFAULT NULL,
  p_nhan_vien text DEFAULT NULL,
  p_trang_thai text DEFAULT 'Đã duyệt'
)
RETURNS integer
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  r record;
  v_count integer := 0;
  v_staff text;
BEGIN
  -- Mã nhân viên không tồn tại (ví dụ 'system') thì để trống, tránh lỗi khóa ngoại
  SELECT id INTO v_staff FROM public.nguoidung WHERE id = p_nhan_vien;

  FOR r IN
    SELECT e->>'id_nguyen_lieu' AS ing,
           SUM((e->>'so_luong')::numeric) AS qty,
           MAX(e->>'ghi_chu') AS note
    FROM jsonb_array_elements(COALESCE(p_changes, '[]'::jsonb)) AS e
    WHERE COALESCE(e->>'id_nguyen_lieu', '') <> ''
    GROUP BY e->>'id_nguyen_lieu'
    ORDER BY 1
  LOOP
    CONTINUE WHEN r.qty IS NULL OR r.qty = 0;

    UPDATE public.nguyenlieu
       SET so_luong_ton = GREATEST(0, COALESCE(so_luong_ton, 0) + r.qty)
     WHERE id = r.ing;
    CONTINUE WHEN NOT FOUND;

    INSERT INTO public.lichsukho (id, id_nguyen_lieu, so_luong_thay_doi, loai_giao_dich, chi_phi, ghi_chu, id_nhan_vien, trang_thai)
    VALUES (
      'inv_' || substr(md5(random()::text || clock_timestamp()::text || r.ing), 1, 10),
      r.ing,
      r.qty,
      COALESCE(p_loai, 'Khác'),
      0,
      COALESCE(r.note, p_ghi_chu),
      v_staff,
      COALESCE(p_trang_thai, 'Đã duyệt')
    );
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

GRANT EXECUTE ON FUNCTION public.ava_tru_kho_ban_hang(jsonb, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.ava_dieu_chinh_kho(jsonb, text, text, text, text) TO anon, authenticated;


-- -------------------------------------------------------------------------------------
-- 4. KHO ẢNH MÓN (Supabase Storage - bucket công khai "product-images")
-- Ảnh được app tự nén (~20-40KB WebP) rồi tải lên đây; bảng sanpham chỉ lưu đường link ảnh
-- -> danh sách món tải nhanh, ảnh được trình duyệt lưu đệm, POS và điện thoại đều hiển thị.
-- -------------------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('product-images', 'product-images', true, 1048576, ARRAY['image/webp', 'image/jpeg', 'image/png'])
ON CONFLICT (id) DO UPDATE SET public = true;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'AVA product images - xem') THEN
    CREATE POLICY "AVA product images - xem" ON storage.objects FOR SELECT USING (bucket_id = 'product-images');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'AVA product images - tai len') THEN
    CREATE POLICY "AVA product images - tai len" ON storage.objects FOR INSERT WITH CHECK (bucket_id = 'product-images');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'AVA product images - cap nhat') THEN
    CREATE POLICY "AVA product images - cap nhat" ON storage.objects FOR UPDATE USING (bucket_id = 'product-images');
  END IF;
END $$;


-- -------------------------------------------------------------------------------------
-- 5. REALTIME CHO BẢNG CÔNG THỨC (Admin sửa định lượng -> máy POS cập nhật ngay)
-- -------------------------------------------------------------------------------------
DO $$
BEGIN
  ALTER PUBLICATION supabase_realtime ADD TABLE public.congthuc;
EXCEPTION
  WHEN duplicate_object THEN NULL;
  WHEN undefined_object THEN NULL;
END $$;



-- -------------------------------------------------------------------------------------
-- 6. GIÁ MANG VỀ / NGỒI LẠI (để trống = app dùng giá bán hiện tại, không đổi giá món nào)
-- -------------------------------------------------------------------------------------
ALTER TABLE public.sanpham ADD COLUMN IF NOT EXISTS gia_mang_ve NUMERIC;
ALTER TABLE public.sanpham ADD COLUMN IF NOT EXISTS gia_ngoi_lai NUMERIC;


-- -------------------------------------------------------------------------------------
-- 7. CHƯƠNG TRÌNH ƯU ĐÃI
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chuongtrinhuudai (
  id TEXT PRIMARY KEY DEFAULT public.generate_short_id('km_'),
  ten TEXT NOT NULL,
  ngay_bat_dau DATE NOT NULL,
  ngay_ket_thuc DATE NOT NULL,
  gio_bat_dau TIME,                 -- khung giờ trong ngày (tùy chọn, để trống = cả ngày)
  gio_ket_thuc TIME,
  ap_dung_cho TEXT NOT NULL DEFAULT 'tat_ca' CHECK (ap_dung_cho IN ('tat_ca', 'mang_ve', 'ngoi_lai')),
  dang_bat BOOLEAN NOT NULL DEFAULT TRUE,
  ghi_chu TEXT,
  ngay_tao TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chuongtrinhuudai_ngay_hop_le CHECK (ngay_ket_thuc >= ngay_bat_dau)
);

CREATE TABLE IF NOT EXISTS public.chuongtrinhuudai_mon (
  id TEXT PRIMARY KEY DEFAULT public.generate_short_id('kmm_'),
  id_chuong_trinh TEXT NOT NULL REFERENCES public.chuongtrinhuudai(id) ON DELETE CASCADE,
  id_san_pham TEXT NOT NULL REFERENCES public.sanpham(id) ON DELETE CASCADE,
  kieu_giam TEXT NOT NULL CHECK (kieu_giam IN ('dong_gia', 'giam_phan_tram', 'giam_tien')),
  gia_tri NUMERIC NOT NULL CHECK (gia_tri >= 0),
  CONSTRAINT chuongtrinhuudai_mon_duy_nhat UNIQUE (id_chuong_trinh, id_san_pham)
);
CREATE INDEX IF NOT EXISTS idx_chuongtrinhuudai_mon_ct ON public.chuongtrinhuudai_mon (id_chuong_trinh);

ALTER TABLE public.chuongtrinhuudai ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chuongtrinhuudai_mon ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chuongtrinhuudai' AND policyname = 'Allow all chuongtrinhuudai') THEN
    CREATE POLICY "Allow all chuongtrinhuudai" ON public.chuongtrinhuudai FOR ALL USING (true) WITH CHECK (true);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'chuongtrinhuudai_mon' AND policyname = 'Allow all chuongtrinhuudai_mon') THEN
    CREATE POLICY "Allow all chuongtrinhuudai_mon" ON public.chuongtrinhuudai_mon FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.chuongtrinhuudai, public.chuongtrinhuudai_mon TO anon, authenticated;

-- Lưu giá gốc & chương trình vào từng món của hóa đơn (để in bill và báo cáo đúng kể cả khi chương trình đã sửa / xóa)
ALTER TABLE public.hoadondetail ADD COLUMN IF NOT EXISTS don_gia_goc NUMERIC;
ALTER TABLE public.hoadondetail ADD COLUMN IF NOT EXISTS id_chuong_trinh TEXT;
ALTER TABLE public.hoadondetail ADD COLUMN IF NOT EXISTS ten_chuong_trinh TEXT;


-- -------------------------------------------------------------------------------------
-- 8. BẢNG CẤU HÌNH CỬA HÀNG & MÁY IN (trống thì app dùng cài đặt đang lưu trên máy)
-- -------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.cauhinh (
    id TEXT PRIMARY KEY,
    khoa TEXT UNIQUE NOT NULL,
    gia_tri TEXT NOT NULL,
    ngay_cap_nhat TIMESTAMP WITH TIME ZONE DEFAULT TIMEZONE('utc'::text, NOW()) NOT NULL
);
ALTER TABLE public.cauhinh ENABLE ROW LEVEL SECURITY;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = 'cauhinh' AND policyname = 'Allow all cauhinh') THEN
    CREATE POLICY "Allow all cauhinh" ON public.cauhinh FOR ALL USING (true) WITH CHECK (true);
  END IF;
END $$;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.cauhinh TO anon, authenticated;


-- Làm mới bộ nhớ cấu trúc của API để app thấy ngay cột / bảng / hàm mới
NOTIFY pgrst, 'reload schema';

-- Kiểm tra nhanh sau khi chạy: phải ra đủ 2 hàm kho, 2 cột giá, 3 bảng mới
SELECT
  (SELECT string_agg(proname, ', ' ORDER BY proname) FROM pg_proc WHERE proname IN ('ava_tru_kho_ban_hang', 'ava_dieu_chinh_kho')) AS ham_kho,
  (SELECT string_agg(column_name, ', ' ORDER BY column_name) FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'sanpham' AND column_name IN ('gia_mang_ve', 'gia_ngoi_lai')) AS cot_gia,
  (SELECT string_agg(table_name, ', ' ORDER BY table_name) FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name IN ('chuongtrinhuudai', 'chuongtrinhuudai_mon', 'cauhinh')) AS bang_moi;
