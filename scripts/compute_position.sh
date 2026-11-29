#!/bin/bash
# 计算前一天持仓数据
PREV_DATE=$(date -v-1d +%Y-%m-%d)
curl -s "http://localhost:8080/position/compute?start=${PREV_DATE}"
echo " [$(date '+%Y-%m-%d %H:%M:%S')] Computed position for ${PREV_DATE}"
