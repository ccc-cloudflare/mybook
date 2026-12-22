-- 用戶基本資料公開設定：bio 欄位自 0001 已存在，這裡只加公開旗標（預設公開）
ALTER TABLE users ADD COLUMN bio_public INTEGER NOT NULL DEFAULT 1;
