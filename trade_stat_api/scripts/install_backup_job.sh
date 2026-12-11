#!/bin/bash
#
# 安装/更新「有买卖操作就备份数据库」的定时任务（macOS launchd）。
#
#   bash trade_stat_api/scripts/install_backup_job.sh
#
# 做三件事：
#   1. 把 backup_if_traded.sh 复制到 ~/Library/Application Support/trade_stat/
#      （launchd 读不了 Documents 下由其他 App 创建的文件，脚本必须放在非保护目录）
#   2. 写 ~/Library/LaunchAgents/com.tradestat.dbbackup.plist（每天 16:00）
#   3. 重新加载任务
#
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
SRC="$REPO_DIR/trade_stat_api/scripts/backup_if_traded.sh"
BACKUP_DIR="$REPO_DIR/trade_stat_api/trade_files/backup"
DEST_DIR="$HOME/Library/Application Support/trade_stat"
DEST="$DEST_DIR/backup_if_traded.sh"
PLIST="$HOME/Library/LaunchAgents/com.tradestat.dbbackup.plist"

if [ ! -f "$SRC" ]; then
    echo "找不到脚本：$SRC" >&2
    exit 1
fi

mkdir -p "$DEST_DIR" "$HOME/Library/LaunchAgents"
cp "$SRC" "$DEST"
chmod +x "$DEST"

cat > "$PLIST" <<EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.tradestat.dbbackup</string>
    <key>ProgramArguments</key>
    <array>
        <string>/bin/bash</string>
        <string>$DEST</string>
    </array>
    <key>EnvironmentVariables</key>
    <dict>
        <key>TRADESTAT_BACKUP_DIR</key>
        <string>$BACKUP_DIR</string>
    </dict>
    <key>StartCalendarInterval</key>
    <dict>
        <key>Hour</key>
        <integer>16</integer>
        <key>Minute</key>
        <integer>0</integer>
    </dict>
    <key>RunAtLoad</key>
    <false/>
    <key>StandardOutPath</key>
    <string>/tmp/tradestat_backup.out</string>
    <key>StandardErrorPath</key>
    <string>/tmp/tradestat_backup.err</string>
</dict>
</plist>
EOF

launchctl bootout "gui/$(id -u)/com.tradestat.dbbackup" 2>/dev/null || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"

echo "已安装定时任务：每天 16:00，有成交才备份"
echo "  脚本：${DEST}"
echo "  备份：${BACKUP_DIR}（只保留最近 60 份 auto_*.sql）"
echo "  日志：${HOME}/Library/Logs/tradestat_backup.log"
echo "手动测试：bash \"$DEST\"            # 按今天"
echo "          bash \"$DEST\" 2026-12-06   # 指定日期（周末会跳过）"
