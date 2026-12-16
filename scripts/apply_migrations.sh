#!/bin/bash
# =====================================================================
# 存量库补迁移：对已存在的 trade_memo 库执行幂等迁移脚本（可重复执行）。
# 全新库由 MySQL 容器初始化时自动应用 sql/init/zz_migrations.sql，无需跑本脚本。
#
# 用法：
#   ./scripts/apply_migrations.sh
#   DB_CONTAINER=trade_stat_db DB_PASSWORD=123456 ./scripts/apply_migrations.sh
# =====================================================================
set -euo pipefail

CONTAINER="${DB_CONTAINER:-trade_stat_db}"
PASSWORD="${DB_PASSWORD:-123456}"
DATABASE="${DB_NAME:-trade_memo}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SQL_FILE="$ROOT/trade_stat_api/sql/init/zz_migrations.sql"

if [ ! -f "$SQL_FILE" ]; then
    echo "找不到迁移脚本: $SQL_FILE" >&2
    exit 1
fi

if ! docker inspect "$CONTAINER" >/dev/null 2>&1; then
    echo "容器不存在: $CONTAINER（请先 docker compose up -d trade_stat_db）" >&2
    exit 1
fi

docker exec -i "$CONTAINER" mysql -uroot -p"$PASSWORD" "$DATABASE" < "$SQL_FILE" 2>&1 | grep -v "Using a password" || true
echo "迁移完成（幂等脚本，已存在的表/字段/索引会被跳过）"
