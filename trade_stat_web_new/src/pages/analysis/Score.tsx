import { useMemo } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Trophy, TrendingUp, Award } from 'lucide-react'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { Card, Stat } from '@/components/ui'
import { PageLoading } from '@/components/PageLoading'
import { ScoreDistribution } from '@/components/ScoreDistribution'

export default function Score() {
  const { data, isLoading } = useQuery({
    queryKey: QK.scoreStats,
    queryFn: api.tradeScoreStats,
  })

  // 后端返回的是评分的聚合统计：{ avgScore, highScore, lowScore, scoreCount, scoreDistribution }
  const distribution = useMemo(() => {
    const dist = data?.scoreDistribution
    if (!dist) return []
    // 按分数区间升序排列（"0-59" < "60-69" < ... < "90-100"）
    return Object.entries(dist)
      .map(([range, count]) => ({ range, count }))
      .sort((a, b) => parseInt(a.range, 10) - parseInt(b.range, 10))
  }, [data])

  if (isLoading && !data) {
    return <PageLoading />
  }

  const hasData = (data?.scoreCount ?? 0) > 0

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">交易评分</h1>

      {!hasData ? (
        <Card className="p-10 text-center text-sm text-muted">
          暂无评分数据
        </Card>
      ) : (
        <>
          {/* 概览指标 */}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Card className="p-4">
              <Stat
                label="平均评分"
                value={
                  <span className="flex items-center gap-2">
                    <Trophy size={15} className="text-warning" />
                    {data?.avgScore ?? '—'}
                  </span>
                }
                hint="满分 100"
              />
            </Card>
            <Card className="p-4">
              <Stat
                label="最高评分"
                value={
                  <span className="flex items-center gap-2 text-bull">
                    <TrendingUp size={15} />
                    {data?.highScore ?? '—'}
                  </span>
                }
              />
            </Card>
            <Card className="p-4">
              <Stat
                label="最低评分"
                value={
                  <span className="flex items-center gap-2 text-bear">
                    <Award size={15} />
                    {data?.lowScore ?? '—'}
                  </span>
                }
              />
            </Card>
            <Card className="p-4">
              <Stat label="评分笔数" value={`${data?.scoreCount ?? 0} 笔`} />
            </Card>
          </div>

          {/* 分数分布 */}
          <Card title="评分分布" className="p-4">
            {distribution.length ? (
              <ScoreDistribution data={distribution} height={280} />
            ) : (
              <div className="py-8 text-center text-sm text-muted">暂无分布数据</div>
            )}
          </Card>

          {/* 分布明细表 */}
          <Card title="各区间统计" className="overflow-hidden">
            <table className="w-full text-left">
              <thead className="bg-elevated">
                <tr className="border-b border-border text-[12px] text-muted">
                  <th className="px-4 py-2 font-medium">分数区间</th>
                  <th className="px-4 py-2 text-right font-medium">笔数</th>
                  <th className="px-4 py-2 text-right font-medium">占比</th>
                </tr>
              </thead>
              <tbody>
                {distribution.map((d) => {
                  const total = data?.scoreCount ?? 1
                  const pct = total > 0 ? (d.count / total) * 100 : 0
                  return (
                    <tr key={d.range} className="border-b border-border/50 last:border-0">
                      <td className="num px-4 py-2 text-[13px]">{d.range}</td>
                      <td className="num px-4 py-2 text-right text-[13px]">{d.count}</td>
                      <td className="num px-4 py-2 text-right text-[13px] text-secondary">
                        {pct.toFixed(1)}%
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </Card>
        </>
      )}
    </div>
  )
}
