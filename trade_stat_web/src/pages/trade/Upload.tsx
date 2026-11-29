import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Upload, FileUp, X, AlertCircle } from 'lucide-react'
import { api } from '@/lib/api'
import { QK } from '@/lib/queryKeys'
import { Button } from '@/components/ui'
import { toast } from '@/components/Toast'

/** 后端要求的必要列（与 AutoDetectParser 保持一致） */
const REQUIRED_COLUMNS = [
  '成交日期',
  '成交时间',
  '证券代码',
  '操作',
  '成交数量',
  '成交价格',
  '手续费',
  '印花税',
]

export default function TradeUpload() {
  const qc = useQueryClient()
  const [file, setFile] = useState<File | null>(null)
  const [dragging, setDragging] = useState(false)

  const upload = useMutation({
    mutationFn: () => {
      if (!file) throw new Error('请先选择文件')
      // 不再传券商：后端按表头自动识别列
      return api.uploadRecords(file)
    },
    onSuccess: (data) => {
      // 后端 saveBatch 是 upsert 语义，成功时 data 可能是空数组
      const count = data?.length ?? 0
      toast(count > 0 ? `上传成功，共 ${count} 条记录` : '上传成功', 'success')
      setFile(null)
      qc.invalidateQueries({ queryKey: ['trade-details'] })
      qc.invalidateQueries({ queryKey: QK.currentPositions })
      qc.invalidateQueries({ queryKey: QK.dashboard })
    },
    onError: (err: Error) => {
      toast(err.message || '上传失败', 'error')
    },
  })

  const canUpload = file !== null && !upload.isPending

  const pickFile = (f: File | undefined | null) => {
    if (!f) return
    if (!/\.(xlsx|xls)$/i.test(f.name)) {
      toast('只支持 .xlsx / .xls 文件', 'error')
      return
    }
    setFile(f)
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-lg font-semibold">上传交易记录</h1>

      <div className="flex max-w-2xl flex-col gap-4 rounded-card border border-border bg-surface p-5">
        {/* 文件选择 */}
        <div className="flex flex-col gap-1.5">
          <label className="text-[12px] text-secondary">选择文件</label>
          <div
            onDragOver={(e) => {
              e.preventDefault()
              setDragging(true)
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragging(false)
              pickFile(e.dataTransfer.files?.[0])
            }}
            className={`flex flex-col items-center justify-center gap-2 rounded-card border border-dashed px-4 py-10 transition-colors ${
              dragging ? 'border-accent bg-accent/5' : 'border-border bg-elevated/40'
            }`}
          >
            {file ? (
              <div className="flex items-center gap-2 text-[13px]">
                <FileUp size={15} className="text-accent" />
                <span className="max-w-[320px] truncate">{file.name}</span>
                <span className="text-[11px] text-muted">
                  {(file.size / 1024).toFixed(0)} KB
                </span>
                <button
                  onClick={() => setFile(null)}
                  className="text-muted transition-colors hover:text-foreground"
                  aria-label="移除文件"
                >
                  <X size={13} />
                </button>
              </div>
            ) : (
              <>
                <Upload size={20} className="text-muted" />
                <div className="text-[13px] text-secondary">拖拽文件到此处，或点击选择</div>
                <label className="mt-1 cursor-pointer rounded-btn border border-border bg-surface px-3 py-1.5 text-[13px] transition-colors hover:bg-elevated">
                  选择文件
                  <input
                    type="file"
                    accept=".xlsx,.xls"
                    className="hidden"
                    onChange={(e) => pickFile(e.target.files?.[0])}
                  />
                </label>
              </>
            )}
          </div>
        </div>

        {/* 必要列提示 */}
        <div className="rounded-card border border-border bg-elevated/40 p-3.5">
          <div className="mb-2 flex items-center gap-1.5 text-[12px] font-medium text-secondary">
            <AlertCircle size={13} className="text-warning" />
            文件必须包含以下列（顺序不限）
          </div>
          <div className="flex flex-wrap gap-1.5">
            {REQUIRED_COLUMNS.map((c) => (
              <span
                key={c}
                className="rounded border border-border bg-surface px-1.5 py-0.5 text-[11.5px] text-secondary"
              >
                {c}
              </span>
            ))}
          </div>
          <p className="mt-2 text-[11.5px] leading-relaxed text-muted">
            支持表头别名：操作可用「买卖标志 / 交易类别」，手续费可用「佣金 /
            标准手续费」，印花税可用「交易税」，成交日期可用「日期」。
            过户费为可选列，缺失时按 0 处理。
          </p>
        </div>

        {/* 提交 */}
        <div className="flex items-center gap-3">
          <Button variant="primary" disabled={!canUpload} onClick={() => upload.mutate()}>
            {upload.isPending ? '上传中…' : '上传'}
          </Button>
          {upload.isPending && (
            <span className="text-[12px] text-muted">正在解析并写入数据库，请稍候</span>
          )}
        </div>
      </div>
    </div>
  )
}
