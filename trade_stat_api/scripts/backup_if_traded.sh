#!/bin/bash
#
# 有买卖操作就备份数据库。
#
# 每天 16:00 由 launchd（com.tradestat.dbbackup）调用：
#   1. 查 trade_detail 当天有没有成交
#   2. 没有 → 跳过；有 → mysqldump 到 trade_stat_api/trade_files/backup/
#   3. 只保留最近 KEEP_DAYS 份「自动备份」，手动备份不动
#
# 手动测试：
#   bash backup_if_traded.sh                # 按今天
#   bash backup_if_traded.sh 2026-12-06     # 指定日期（周末应跳过）
#
set -uo pipefail

DB_CONTAINER="trade_stat_db"
DB_NAME="trade_memo"
DB_USER="root"
DB_PASS="123456"
# 自动备份保留份数
KEEP=60

# 备份目录固定指向仓库里的 trade_files/backup。
# 不能用脚本自身位置推导：launchd 跑的副本放在 ~/Library/Application Support 下，
# 用相对路径会备份到错误的地方。可用环境变量覆盖。
BACKUP_DIR="${TRADESTAT_BACKUP_DIR:-/Users/liupeizhi/Documents/GIT_PROJECTS/TradeStat/trade_stat_api/trade_files/backup}"
LOG_DIR="$HOME/Library/Logs"
mkdir -p "$LOG_DIR"
# launchd 进程读不了「其他 App 创建的」Documents 文件，日志放非保护目录
LOG="$LOG_DIR/tradestat_backup.log"
DAY="${1:-$(date +%Y-%m-%d)}"

# launchd 的 PATH 只有 /usr/bin:/bin，docker 在 homebrew 或 Docker.app 里
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/Applications/Docker.app/Contents/Resources/bin:$PATH"

mkdir -p "$BACKUP_DIR"

log() {
    echo "[$(date '+%F %T')] $*" >> "$LOG"
}

if ! command -v docker >/dev/null 2>&1; then
    log "找不到 docker 命令，跳过"
    exit 1
fi

if ! docker ps --format '{{.Names}}' 2>/dev/null | grep -qx "$DB_CONTAINER"; then
    log "容器 $DB_CONTAINER 未运行，跳过"
    exit 1
fi

CNT="$(docker exec "$DB_CONTAINER" mysql -u"$DB_USER" -p"$DB_PASS" -N -e \
    "select count(*) from $DB_NAME.trade_detail where date(trade_time)='$DAY'" 2>/dev/null | tr -d '[:space:]')"

if [ -z "$CNT" ]; then
    log "查询 $DAY 成交失败，跳过"
    exit 1
fi

if [ "$CNT" -eq 0 ]; then
    log "$DAY 没有买卖操作，跳过"
    exit 0
fi

OUT="$BACKUP_DIR/auto_trade_memo_$(date +%Y%m%d_%H%M%S).sql"
if docker exec "$DB_CONTAINER" mysqldump -u"$DB_USER" -p"$DB_PASS" \
        --single-transaction --quick --routines --events \
        --default-character-set=utf8mb4 "$DB_NAME" > "$OUT" 2>/dev/null \
    && [ -s "$OUT" ] && [ "$(stat -f%z "$OUT")" -gt 10000 ]; then
    log "$DAY 有 $CNT 笔成交，备份完成 $(basename "$OUT")（$(du -h "$OUT" | cut -f1)）"
else
    log "备份失败：$OUT"
    rm -f "$OUT"
    exit 1
fi

# 只清理自动备份，保留最近 KEEP 份
ls -t "$BACKUP_DIR"/auto_trade_memo_*.sql 2>/dev/null | tail -n +$((KEEP + 1)) | while read -r f; do
    rm -f "$f"
    log "清理旧备份 $(basename "$f")"
done

exit 0
