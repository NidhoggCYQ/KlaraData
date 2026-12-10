import { zip } from 'fflate'
import * as XLSX from 'xlsx'
import type { ReportRecord, ReportSnapshot } from '@shared/analysisReport'
import { reportHash } from './snapshot'
import { AnalysisError } from '../errors'

export async function buildReportEvidenceBundle(
  record: ReportRecord,
  snapshot: ReportSnapshot,
  pdf: Buffer,
  evidence: Buffer
) {
  const chinese = record.options.locale === 'zh-CN'
  const workbook = XLSX.utils.book_new()
  const results = [
    chinese
      ? [
          '运行 ID',
          '数值 ID',
          '类别',
          '显示值',
          '精确表达式',
          '单位',
          '公式',
          '来源',
          '数据表',
          '来源 SHA-256'
        ]
      : [
          'Run ID',
          'Value ID',
          'Category',
          'Display value',
          'Exact expression',
          'Unit',
          'Formula',
          'Source',
          'Sheet',
          'Source SHA-256'
        ],
    ...snapshot.runs.flatMap((run) =>
      run.values.map((value) => [
        run.id,
        value.id,
        value.category,
        value.value,
        value.exact,
        value.unit ?? run.plan.unit,
        value.formula ?? '',
        value.inputs.some((input) => input.side === 'baseline')
          ? [
              run.metric?.baselineSource?.name,
              ...(!value.inputs.some((input) => input.side === 'current') ? [] : [run.source.name])
            ].join(' / ')
          : run.source.name,
        value.inputs.some((input) => input.side === 'baseline')
          ? [
              run.metric?.baseline?.binding.sheet,
              ...(!value.inputs.some((input) => input.side === 'current') ? [] : [run.plan.sheet])
            ].join(' / ')
          : run.plan.sheet,
        value.inputs.some((input) => input.side === 'baseline')
          ? [
              run.metric?.baselineSource?.sha256,
              ...(!value.inputs.some((input) => input.side === 'current')
                ? []
                : [run.source.sha256])
            ].join(' / ')
          : run.source.sha256
      ])
    )
  ]
  const resultSheet = XLSX.utils.aoa_to_sheet(results)
  resultSheet['!cols'] = [18, 24, 24, 22, 26, 14, 30, 30, 24, 24].map((wch) => ({ wch }))
  XLSX.utils.book_append_sheet(workbook, resultSheet, chinese ? '精确结果' : 'Exact results')
  if (snapshot.derived.length) {
    const derived = [
      chinese
        ? ['数值 ID', '类别', '显示值', '精确表达式', '公式', '单位', '状态']
        : [
            'Value ID',
            'Category',
            'Display value',
            'Exact expression',
            'Formula',
            'Unit',
            'Status'
          ],
      ...snapshot.derived.map((value) => [
        value.id,
        value.category,
        value.value ?? '',
        value.exact,
        value.formula,
        value.unit,
        value.reason ? (chinese ? '零分母，未定义' : 'Undefined due to zero denominator') : ''
      ])
    ]
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.aoa_to_sheet(derived),
      chinese ? '派生指标' : 'Derived results'
    )
  }

  const detail = {
    version: 'semapath-report-inputs/1',
    runs: snapshot.runs.map((run) => ({
      runId: run.id,
      sourceId: run.source.id,
      sha256: run.source.sha256,
      sheet: run.plan.sheet,
      ...(run.metric?.baselineSource && run.metric.baseline
        ? {
            baseline: {
              sourceId: run.metric.baselineSource.id,
              sha256: run.metric.baselineSource.sha256,
              sheet: run.metric.baseline.binding.sheet
            }
          }
        : {}),
      values: run.values.map((value) => ({ valueId: value.id, inputs: value.inputs }))
    })),
    derived: snapshot.derived.map((value) => ({ valueId: value.id, inputs: value.inputs }))
  }
  const files: Record<string, Uint8Array> = {
    'report.pdf': pdf,
    'evidence.json': evidence,
    'results.xlsx': XLSX.write(workbook, {
      type: 'buffer',
      bookType: 'xlsx',
      compression: true
    }) as Buffer,
    'inputs.json': Buffer.from(JSON.stringify(detail), 'utf8')
  }
  if (Object.values(files).reduce((sum, file) => sum + file.byteLength, 0) > 128 * 1024 * 1024)
    throw new AnalysisError('REPORT_LIMIT')
  const manifest = {
    version: 'semapath-report-evidence/1',
    reportId: record.id,
    taskId: record.taskId,
    snapshotSha256: record.snapshotHash,
    rendererVersion: record.rendererVersion,
    files: Object.entries(files).map(([id, bytes]) => ({
      id,
      bytes: bytes.byteLength,
      sha256: reportHash(Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength))
    }))
  }
  files['manifest.json'] = Buffer.from(JSON.stringify(manifest, null, 2), 'utf8')
  return new Promise<Uint8Array>((resolve, reject) => {
    zip(files, { level: 3 }, (error, data) => (error ? reject(error) : resolve(data)))
  })
}
