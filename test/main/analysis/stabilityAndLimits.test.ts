import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.unmock('fs')
vi.unmock('node:fs')

import { calculateWorkbook, loadWorkbook } from '@/analysis/workbook'

let tempDir: string

beforeEach(async () => {
  tempDir = await mkdtemp(path.join(os.tmpdir(), 'semapath-stability-'))
})

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true })
})

function buildCsv(rowCount: number): { csv: string; expectedTotal: string } {
  const regions = ['华东', '华北', '华南', '西部']
  const lines = ['region,order_id,amount']
  let totalCents = 0n
  for (let i = 1; i <= rowCount; i++) {
    const region = regions[i % regions.length]
    const cents = BigInt(1000 + (i % 97) * 13)
    totalCents += cents
    const whole = cents / 100n
    const frac = String(cents % 100n).padStart(2, '0')
    lines.push(`${region},ORD-${i},${whole}.${frac}`)
  }
  const whole = totalCents / 100n
  const frac = String(totalCents % 100n).padStart(2, '0')
  return { csv: lines.join('\n'), expectedTotal: `${whole}.${frac}` }
}

describe('Round-3 stability, scale latency, precision & limit boundaries (D17)', () => {
  it.each([1000, 5000, 10000])(
    'runs 5 deterministic exact aggregations on %i rows with zero drift and bounded latency',
    async (rowCount) => {
      const { csv, expectedTotal } = buildCsv(rowCount)
      const file = path.join(tempDir, `sales-${rowCount}.csv`)
      await writeFile(file, csv, 'utf8')
      const loaded = await loadWorkbook(file)
      const sheet = loaded.source.sheets[0].name
      const durations: number[] = []

      for (let round = 0; round < 5; round++) {
        const start = performance.now()
        const run = calculateWorkbook(loaded, loaded.source, {
          sourceId: loaded.source.id,
          sheet,
          headerRow: 1,
          operation: 'sum',
          measure: 'C',
          groupBy: '',
          filters: [],
          question: `${rowCount} 行精确汇总第 ${round + 1} 次`,
          unit: '元'
        })
        durations.push(performance.now() - start)
        expect(run.values).toHaveLength(1)
        expect(run.values[0].included).toBe(rowCount)
        expect(Number(run.values[0].value).toFixed(2)).toBe(expectedTotal)
      }

      const sorted = [...durations].sort((a, b) => a - b)
      const medianMs = sorted[Math.floor(sorted.length / 2)]
      expect(medianMs).toBeLessThan(5000)
    }
  )

  it('enforces the 2,000-row analytical method boundary without silent truncation', async () => {
    const buildMethodCsv = (rows: number) => {
      const lines = ['region,amount']
      for (let i = 1; i <= rows; i++) {
        lines.push(`${i % 2 === 0 ? '华东' : '华北'},${i}.25`)
      }
      return lines.join('\n')
    }

    const okFile = path.join(tempDir, 'method-2000.csv')
    await writeFile(okFile, buildMethodCsv(2000), 'utf8')
    const okLoaded = await loadWorkbook(okFile)
    const okRun = calculateWorkbook(okLoaded, okLoaded.source, {
      sourceId: okLoaded.source.id,
      sheet: okLoaded.source.sheets[0].name,
      headerRow: 1,
      operation: 'sum',
      measure: 'B',
      groupBy: 'A',
      filters: [],
      question: '2000 行结构分析',
      unit: '元',
      study: {
        method: 'structure-analysis',
        chart: 'bar'
      }
    })
    expect(okRun.study?.method).toBe('structure-analysis')

    const overFile = path.join(tempDir, 'method-2001.csv')
    await writeFile(overFile, buildMethodCsv(2001), 'utf8')
    const overLoaded = await loadWorkbook(overFile)
    expect(() =>
      calculateWorkbook(overLoaded, overLoaded.source, {
        sourceId: overLoaded.source.id,
        sheet: overLoaded.source.sheets[0].name,
        headerRow: 1,
        operation: 'sum',
        measure: 'B',
        groupBy: 'A',
        filters: [],
        question: '2001 行超限结构分析',
        unit: '元',
        study: {
          method: 'structure-analysis',
          chart: 'bar'
        }
      })
    ).toThrow('METHOD_DATA_LIMIT')
  })

  it('handles empty tables, >256 columns limit, big integers, and tiny decimals accurately', async () => {
    // 1) 超过 256 列限制报 FILE_LIMIT
    const wideCols = Array.from({ length: 257 }, (_, i) => `c${i + 1}`).join(',')
    const wideFile = path.join(tempDir, 'wide-257.csv')
    await writeFile(wideFile, `${wideCols}\n${Array(257).fill('1').join(',')}`, 'utf8')
    await expect(loadWorkbook(wideFile)).rejects.toThrow('FILE_LIMIT')

    // 2) 空表（仅有表头无数据）给出可读无数据错误
    const emptyFile = path.join(tempDir, 'empty.csv')
    await writeFile(emptyFile, 'region,amount\n', 'utf8')
    const emptyLoaded = await loadWorkbook(emptyFile)
    expect(() =>
      calculateWorkbook(emptyLoaded, emptyLoaded.source, {
        sourceId: emptyLoaded.source.id,
        sheet: emptyLoaded.source.sheets[0].name,
        headerRow: 1,
        operation: 'sum',
        measure: 'B',
        groupBy: '',
        filters: [],
        question: '空表求和',
        unit: '元'
      })
    ).toThrow('NO_ROWS')

    // 3) 超大整数 9007199254740993 与极小十进制 0.0000000001 精确无损计算
    const precisionFile = path.join(tempDir, 'precision.csv')
    await writeFile(
      precisionFile,
      'item,big_val,tiny_val\nA,"9007199254740993","0.0000000001"\nB,"2","0.0000000002"\n',
      'utf8'
    )
    const precLoaded = await loadWorkbook(precisionFile)
    const bigRun = calculateWorkbook(precLoaded, precLoaded.source, {
      sourceId: precLoaded.source.id,
      sheet: precLoaded.source.sheets[0].name,
      headerRow: 1,
      operation: 'sum',
      measure: 'B',
      groupBy: '',
      filters: [],
      question: '大整数精确求和',
      unit: ''
    })
    expect(bigRun.values[0].value).toBe('9007199254740995')

    const tinyRun = calculateWorkbook(precLoaded, precLoaded.source, {
      sourceId: precLoaded.source.id,
      sheet: precLoaded.source.sheets[0].name,
      headerRow: 1,
      operation: 'sum',
      measure: 'C',
      groupBy: '',
      filters: [],
      question: '极小数精确求和',
      unit: ''
    })
    expect(tinyRun.values[0].value).toBe('0.0000000003')
  })
})
