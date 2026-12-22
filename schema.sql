-- mybook 資料庫結構（Cloudflare D1 / rucloud D1 共用同一份）
-- Cloudflare: npx wrangler d1 execute mybook-db --remote --file=schema.sql
-- 本機/rucloud: rucloud dev . --d1-init DB=schema.sql

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL UNIQUE,              -- @handle
  display_name TEXT NOT NULL DEFAULT '',
  avatar_url TEXT NOT NULL DEFAULT '',
  pass_hash TEXT NOT NULL DEFAULT '',      -- OAuth 帳號可以沒有密碼
  pass_salt TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',            -- 基本資料（markdown/TeX/mermaid/#標籤）
  bio_public INTEGER NOT NULL DEFAULT 1,   -- 1=公開，0=只有自己看得到
  tier TEXT NOT NULL DEFAULT 'basic',      -- basic | premium
  is_admin INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Google / GitHub 等第三方 OAuth 身分，一個 mybook 帳號可綁多個
CREATE TABLE IF NOT EXISTS oauth_accounts (
  provider TEXT NOT NULL,                  -- google | github
  provider_user_id TEXT NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  email TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (provider, provider_user_id)
);
CREATE INDEX IF NOT EXISTS idx_oauth_accounts_user ON oauth_accounts(user_id);

CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL DEFAULT 'note',       -- note | bookmark | clip | screenshot
  title TEXT NOT NULL DEFAULT '',          -- 來源網頁標題
  url TEXT NOT NULL DEFAULT '',            -- 來源網址（書籤）
  quote TEXT NOT NULL DEFAULT '',          -- 標記的網頁區塊文字
  selector TEXT NOT NULL DEFAULT '',       -- 區塊的 CSS selector（回溯用）
  text TEXT NOT NULL DEFAULT '',           -- 使用者自己的筆記，內含 #標籤
  image TEXT NOT NULL DEFAULT '',          -- /img/{key}，截圖或貼圖
  visibility TEXT NOT NULL DEFAULT 'public', -- public | private
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_feed ON posts(visibility, deleted, id DESC);
CREATE INDEX IF NOT EXISTS idx_posts_kind ON posts(user_id, kind, id DESC);

CREATE TABLE IF NOT EXISTS likes (
  post_id INTEGER NOT NULL REFERENCES posts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  PRIMARY KEY (post_id, user_id)
);

CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id);

CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL REFERENCES users(id),
  followee_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (follower_id, followee_id)
);

-- mybook 自己發的 OAuth access/refresh token 與個人 token（只存 SHA-256 雜湊）
CREATE TABLE IF NOT EXISTS oauth_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  kind TEXT NOT NULL,                      -- access | refresh
  token_hash TEXT NOT NULL UNIQUE,
  client_id TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  scopes TEXT NOT NULL DEFAULT 'profile:read posts:write',
  family_id TEXT NOT NULL DEFAULT '',
  expires_at INTEGER,                      -- epoch ms，NULL = 不過期（個人 token 可選）
  revoked INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_oauth_tokens_user ON oauth_tokens(user_id, revoked);

-- hashtag 索引：發文時從內文抽 #標籤 存入，檢索與標籤列用
CREATE TABLE IF NOT EXISTS post_tags (
  post_id INTEGER NOT NULL REFERENCES posts(id),
  tag TEXT NOT NULL,
  PRIMARY KEY (post_id, tag)
);
CREATE INDEX IF NOT EXISTS idx_post_tags_tag ON post_tags(tag);

-- 系統設定（管理員可調：各等級貼文長度上限、貼圖權限）
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 私訊（DM）：一對一訊息，read_at 為 NULL 表示未讀
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL REFERENCES users(id),
  recipient_id INTEGER NOT NULL REFERENCES users(id),
  text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  read_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_messages_recipient_unread ON messages(recipient_id, read_at);
CREATE INDEX IF NOT EXISTS idx_messages_pair ON messages(sender_id, recipient_id, id);
