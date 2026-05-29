# 🐘 PostgreSQL Advanced MCP Server

**MCP Server cho quản trị PostgreSQL chuyên sâu** — khám phá schema, phân tích query, sinh migration, kiểm tra an toàn, tối ưu performance. Dành cho developer & DBA làm việc với PostgreSQL hàng ngày.

[![MCP](https://img.shields.io/badge/MCP-Protocol-black)](https://modelcontextprotocol.io)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.6-blue)](https://www.typescriptlang.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

---

## 🎯 Vấn đề & Giải pháp

### 🔴 Vấn đề

Làm việc với PostgreSQL hàng ngày, bạn gặp:

- **Không nhớ schema** — `\dt`, `\d table_name` liên tục, chuyển qua lại giữa psql và code
- **Query chậm không biết tại sao** — phải tự viết `EXPLAIN ANALYZE`, đọc plan tree thủ công
- **Index thừa hoặc thiếu** — không biết index nào đang dùng, index nào overlap/không dùng
- **Migration không an toàn** — `DROP COLUMN` lock table 30 phút, không ai cảnh báo
- **Không tận dụng được AI** — Claude/Cursor không thể query DB của bạn để giúp optimize

### 🟢 Giải pháp

PostgreSQL Advanced MCP Server biến AI assistant thành **DBA cá nhân**:

| Trước | Sau |
|---|---|
| `psql` → `\dt` → `\d users` → `\d orders`... 😫 | `"Liệt kê tất cả bảng trong DB"` → full schema overview ✅ |
| Viết EXPLAIN, đọc plan tree thủ công 😩 | `"Phân tích query này — tại sao chậm?"` → phân tích + gợi ý index ✅ |
| Tự viết migration SQL, sợ quên DEFAULT 😤 | `"Tạo migration thêm cột email vào users"` → SQL chuẩn + safety check ✅ |
| Không biết query nào đang ngốn CPU 😮‍💨 | `"Tìm 10 query chậm nhất"` → bảng xếp hạng pg_stat_statements ✅ |
| Không biết bảng nào to nhất 😵‍💫 | `"Bảng nào chiếm nhiều disk nhất?"` → size + bloat estimate ✅ |

---

## 🧰 Tools (9 công cụ)

### 📐 Schema Explorer

| Tool | Mô tả |
|---|---|
| `pg_list_tables` | Liệt kê tất cả bảng, schema, loại, ước lượng số dòng |
| `pg_describe_table` | Chi tiết một bảng: cột, kiểu dữ liệu, constraints, khóa chính/ngoại |
| `pg_list_indexes` | Danh sách index + size, usage stats, phát hiện trùng lặp |

### ⚡ Query Analyzer

| Tool | Mô tả |
|---|---|
| `pg_explain_query` | Phân tích query với EXPLAIN ANALYZE — sequential scan, index usage, cost, timing |
| `pg_find_slow_queries` | Tìm query chậm nhất từ pg_stat_statements — mean time, calls, rows |
| `pg_table_size` | Kích thước bảng và index — phát hiện bloat, bảng ngốn disk |

### 🔧 Migration Tools

| Tool | Mô tả |
|---|---|
| `pg_generate_migration` | Sinh SQL migration tự động: CREATE TABLE, ADD COLUMN, ADD INDEX, DROP, RENAME |
| `pg_generate_erd` | Tạo mô tả ERD từ foreign key relationships |
| `pg_check_migration_safety` | Kiểm tra an toàn migration — phát hiện lock table, data loss, long-running |

---

## 📦 Cài đặt

### Cách 1: Smithery

```bash
npx -y @smithery/cli@latest install @mcp-marketplace/postgres-advanced
```

### Cách 2: Manual

```bash
git clone <repo-url>
cd postgres-advanced
npm install
npm run build
```

---

## ⚙️ Cấu hình

### Claude Desktop / Cursor

```json
{
  "mcpServers": {
    "postgres-advanced": {
      "command": "node",
      "args": ["/path/to/postgres-advanced/dist/index.js"],
      "env": {
        "PG_CONNECTION_STRING": "postgresql://user:pass@localhost:5432/mydb"
      }
    }
  }
}
```

### Hermes Agent

```bash
hermes mcp add postgres-advanced --command "node /path/to/postgres-advanced/dist/index.js"
# Set env in ~/.hermes/.env:
# PG_CONNECTION_STRING=postgresql://user:pass@localhost:5432/mydb
```

---

## 🗺️ Roadmap

- [ ] Tích hợp trực tiếp với `pg` npm package (không cần psql)
- [ ] Phân tích execution plan chi tiết (nested loop vs hash join vs merge join)
- [ ] Dead tuple / vacuum analysis
- [ ] Phát hiện missing index tự động từ slow query patterns
- [ ] Connection pooling config suggestions
- [ ] Export schema ra TypeScript types

---

## 🛠 Tech Stack

| Layer | Công nghệ |
|---|---|
| Runtime | Node.js 22+ |
| Language | TypeScript 5.6 (strict) |
| Protocol | MCP SDK 1.12+ |
| Validation | Zod 3.23 |
| DB | PostgreSQL 14+ (qua connection string) |

---

## 📄 License

MIT © 2025 [phongnd93](https://github.com/phongnd93)
