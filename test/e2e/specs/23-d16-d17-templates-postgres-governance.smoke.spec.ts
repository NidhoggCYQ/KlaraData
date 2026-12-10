import net from 'node:net'
import { writeFile } from 'node:fs/promises'
import * as XLSX from 'xlsx'
import { test, expect } from '../fixtures/electronApp'
import { waitForAppReady } from '../helpers/wait'
import { REPORT_RENDERER_VERSION, type ReportRecord } from '../../../src/shared/analysisReport'

function frame(type: string, payload: Buffer): Buffer {
  const header = Buffer.alloc(5)
  header.writeUInt8(type.charCodeAt(0), 0)
  header.writeInt32BE(payload.length + 4, 1)
  return Buffer.concat([header, payload])
}
const cstr = (v: string) => Buffer.concat([Buffer.from(v, 'utf8'), Buffer.from([0])])
function rowDesc(cols: Array<{ name: string; oid: number }>): Buffer {
  const parts: Buffer[] = [Buffer.alloc(2)]
  parts[0].writeInt16BE(cols.length, 0)
  for (const col of cols) {
    const meta = Buffer.alloc(18)
    meta.writeInt32BE(col.oid, 6)
    parts.push(cstr(col.name), meta)
  }
  return frame('T', Buffer.concat(parts))
}
function dataRow(values: Array<string | null>): Buffer {
  const parts: Buffer[] = [Buffer.alloc(2)]
  parts[0].writeInt16BE(values.length, 0)
  for (const val of values) {
    if (val === null) {
      const neg = Buffer.alloc(4)
      neg.writeInt32BE(-1, 0)
      parts.push(neg)
    } else {
      const b = Buffer.from(val, 'utf8')
      const len = Buffer.alloc(4)
      len.writeInt32BE(b.length, 0)
      parts.push(len, b)
    }
  }
  return frame('D', Buffer.concat(parts))
}

async function startLocalPgFixture() {
  const server = net.createServer((socket) => {
    let buf = Buffer.alloc(0)
    let startupDone = false
    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      while (true) {
        if (!startupDone) {
          if (buf.length < 4) return
          const len = buf.readInt32BE(0)
          if (buf.length < len) return
          buf = buf.subarray(len)
          startupDone = true
          socket.write(Buffer.concat([frame('R', Buffer.alloc(4)), frame('Z', Buffer.from('I'))]))
          continue
        }
        if (buf.length < 5) return
        const type = String.fromCharCode(buf[0])
        const len = buf.readInt32BE(1)
        if (buf.length < 1 + len) return
        const payload = buf.subarray(5, 1 + len)
        buf = buf.subarray(1 + len)
        if (type === 'X') {
          socket.end()
          return
        }
        if (type === 'Q') {
          const sql = payload.subarray(0, payload.length - 1).toString('utf8')
          if (sql.startsWith('BEGIN ') || sql.startsWith('SET LOCAL ')) {
            socket.write(Buffer.concat([frame('C', cstr('SET')), frame('Z', Buffer.from('T'))]))
          } else if (sql.toLowerCase() === 'select version()') {
            socket.write(
              Buffer.concat([
                rowDesc([{ name: 'version', oid: 25 }]),
                dataRow(['PostgreSQL 16.4 E2E Fixture']),
                frame('C', cstr('SELECT 1')),
                frame('Z', Buffer.from('T'))
              ])
            )
          } else if (sql.includes('information_schema.columns')) {
            socket.write(
              Buffer.concat([
                rowDesc([
                  { name: 'table_name', oid: 1043 },
                  { name: 'column_name', oid: 1043 },
                  { name: 'data_type', oid: 1043 },
                  { name: 'is_nullable', oid: 1043 }
                ]),
                dataRow(['store_sales', 'region', 'text', 'NO']),
                dataRow(['store_sales', 'revenue', 'numeric', 'NO']),
                frame('C', cstr('SELECT 2')),
                frame('Z', Buffer.from('T'))
              ])
            )
          } else {
            socket.write(
              Buffer.concat([
                rowDesc([
                  { name: 'region', oid: 25 },
                  { name: 'revenue', oid: 1700 }
                ]),
                dataRow(['华东', '129389.30']),
                dataRow(['华北', '80610.70']),
                frame('C', cstr('SELECT 2')),
                frame('Z', Buffer.from('T'))
              ])
            )
          }
        }
      }
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address() as net.AddressInfo
  return {
    port: address.port,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

test('D16/D17 packaged verification: report templates PDF + PostgreSQL read-only snapshot + Power BI measure governance @smoke', async ({
  launchApp
}, testInfo) => {
  const pgServer = await startLocalPgFixture()
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(
    book,
    XLSX.utils.aoa_to_sheet([
      ['区域', '实收金额'],
      ['华东', '129389.30'],
      ['华北', '80610.70']
    ]),
    '销售'
  )
  const excelPath = testInfo.outputPath('d17-template-sample.xlsx')
  await writeFile(excelPath, XLSX.write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer)

  const app = await launchApp()
  try {
    await waitForAppReady(app.page)
    await app.page.getByTestId('sidebar-analysis-button').click()
    await app.page.getByTestId('analysis-new-task').click()

    // 1) 导入 Excel 并计算发布回答，测试 D17-1 多模板 PDF 真实 Chromium 渲染
    await app.electronApp.evaluate(({ dialog }, selectedPath) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [selectedPath] })
    }, excelPath)
    await app.page.getByTestId('analysis-add-files').click()
    await expect(app.page.getByTestId('analysis-preview-table')).toContainText('实收金额')

    await app.page.getByTestId('analysis-tab-analysis').click()
    await app.page.getByTestId('analysis-mode-manual').click()
    await app.page.getByTestId('analysis-measure').selectOption('B')
    await app.page.getByTestId('analysis-group').selectOption('A')
    await app.page.getByTestId('analysis-unit').fill('元')
    await app.page.getByTestId('analysis-question').fill('核对各区域实收金额')
    await app.page.getByTestId('analysis-calculate').click()
    await expect(app.page.getByTestId('analysis-answer-value-0')).toContainText('129389.3')
    await app.page.getByTestId('analysis-publish').click()
    await expect(app.page.getByTestId('analysis-published')).toBeVisible()

    // 切换到报告页，选择 executive 模板生成 A4 PDF，并验证 analytical 16:9 模板
    await app.page.getByTestId('analysis-tab-reports').click()
    await expect(app.page.getByTestId('report-template')).toBeVisible()
    await app.page.getByTestId('report-template').selectOption('executive')
    await app.page.getByTestId('report-title').fill('高管月度复盘报告')
    await app.page.getByTestId('report-create').click()

    const taskId = await app.page.evaluate(async () => {
      const list = await window.deepchat.invoke('analysis.tasks.list', {})
      if (!list.ok) throw new Error(list.error)
      return list.data[0].id
    })

    await expect
      .poll(
        async () => {
          const reports = await app.page.evaluate(async (id) => {
            const res = await window.deepchat.invoke('analysis.reports.list', { taskId: id })
            return res.ok ? res.data : []
          }, taskId)
          return (reports as ReportRecord[]).find((r) => r.options.template === 'executive')?.status
        },
        { timeout: 60000 }
      )
      .toBe('ready')

    // 复用切换到 analytical 16:9 生成第二份独立模板报告
    await app.page.getByTestId('report-format').selectOption('slides')
    await app.page.getByTestId('report-template').selectOption('analytical')
    await app.page.getByTestId('report-title').fill('深度研究演示报告')
    await app.page.getByTestId('report-create').click()

    await expect
      .poll(
        async () => {
          const reports = await app.page.evaluate(async (id) => {
            const res = await window.deepchat.invoke('analysis.reports.list', { taskId: id })
            return res.ok ? res.data : []
          }, taskId)
          const analytical = (reports as ReportRecord[]).find(
            (r) => r.options.template === 'analytical'
          )
          return (
            analytical?.status === 'ready' && analytical.rendererVersion === REPORT_RENDERER_VERSION
          )
        },
        { timeout: 60000 }
      )
      .toBe(true)

    // 2) 验证 D16-1 PostgreSQL 只读连接 UI 与完整快照链路
    const pgCheck = await app.page.evaluate(
      async ({ taskId, port }) => {
        const saved = await window.deepchat.invoke('analysis.sql.save', {
          taskId,
          config: {
            dialect: 'postgres',
            name: 'PG 零售数仓',
            host: '127.0.0.1',
            port,
            database: 'retail_dw',
            schema: 'public',
            user: 'analyst',
            password: 'pg-e2e-password',
            tls: false
          }
        })
        if (!saved.ok) throw new Error(saved.error)
        const tested = await window.deepchat.invoke('analysis.sql.test', {
          taskId,
          requestId: crypto.randomUUID(),
          config: {
            id: saved.data.id,
            dialect: 'postgres',
            name: 'PG 零售数仓',
            host: '127.0.0.1',
            port,
            database: 'retail_dw',
            schema: 'public',
            user: 'analyst',
            tls: false
          }
        })
        if (!tested.ok) throw new Error(tested.error)
        const schema = await window.deepchat.invoke('analysis.sql.schema', {
          taskId,
          requestId: crypto.randomUUID(),
          connectionId: saved.data.id
        })
        if (!schema.ok) throw new Error(schema.error)
        const updatedTask = await window.deepchat.invoke('analysis.sql.query', {
          taskId,
          requestId: crypto.randomUUID(),
          connectionId: saved.data.id,
          query: 'SELECT "region", "revenue" FROM "public"."store_sales"',
          title: 'PG区域实收快照'
        })
        if (!updatedTask.ok) throw new Error(updatedTask.error)
        const pgSource = updatedTask.data.sources.find((s) => s.origin?.kind === 'postgres')
        return {
          hasPasswordField: 'password' in saved.data,
          dialect: saved.data.dialect,
          version: tested.data,
          tableCount: schema.data.length,
          pgOriginKind: pgSource?.origin?.kind,
          pgRows: pgSource?.origin?.rows
        }
      },
      { taskId, port: pgServer.port }
    )
    expect(pgCheck).toEqual({
      hasPasswordField: false,
      dialect: 'postgres',
      version: 'PostgreSQL 16.4 E2E Fixture',
      tableCount: 1,
      pgOriginKind: 'postgres',
      pgRows: 2
    })

    // 3) 验证 D16-2 Power BI 度量治理默认只读锁、差异提案、解锁批准与重锁作废
    const govCheck = await app.page.evaluate(async (id) => {
      const initial = await window.deepchat.invoke('analysis.pbi.measures.state', { taskId: id })
      if (!initial.ok) throw new Error(initial.error)
      const bind = await window.deepchat.invoke('analysis.pbi.bind', {
        taskId: id,
        target: {
          kind: 'local',
          model: {
            id: 'e2e-local-1',
            port: 55111,
            databaseId: 'e2e-db',
            name: 'E2E 销售模型',
            processId: 9001,
            startedAt: '2026-12-03T10:00:00.000Z'
          }
        }
      })
      if (!bind.ok) throw new Error(bind.error)
      const schema = {
        fetchedAt: '2026-12-03T10:01:00.000Z',
        source: 'local_tom' as const,
        coverage: {
          tables: 'available' as const,
          columns: 'available' as const,
          measures: 'available' as const,
          relationships: 'available' as const
        },
        tables: [
          {
            name: 'Sales',
            hidden: false,
            description: '',
            columns: [],
            measures: [
              {
                name: 'Revenue',
                expression: 'SUM(Sales[Amount])',
                formatString: '#,##0.00',
                description: 'Gross',
                hidden: false
              }
            ]
          }
        ],
        relationships: [],
        issues: []
      }
      const proposed = await window.deepchat.invoke('analysis.pbi.measures.propose', {
        taskId: id,
        bindingId: bind.data.id,
        schema,
        draft: {
          table: 'Sales',
          measure: 'Revenue',
          expression: 'SUM(Sales[NetAmount])',
          formatString: '#,##0.00',
          description: 'Net',
          reason: '切换为净实收口径'
        }
      })
      if (!proposed.ok) throw new Error(proposed.error)
      const blockedApprove = await window.deepchat.invoke('analysis.pbi.measures.approve', {
        taskId: id,
        proposalId: proposed.data.id,
        diffSha256: proposed.data.diffSha256,
        reviewerNote: 'attempt while locked'
      })
      await window.deepchat.invoke('analysis.pbi.measures.policy', { taskId: id, enabled: true })
      const approved = await window.deepchat.invoke('analysis.pbi.measures.approve', {
        taskId: id,
        proposalId: proposed.data.id,
        diffSha256: proposed.data.diffSha256,
        reviewerNote: 'reviewed'
      })
      if (!approved.ok) throw new Error(approved.error)
      const relocked = await window.deepchat.invoke('analysis.pbi.measures.policy', {
        taskId: id,
        enabled: false
      })
      if (!relocked.ok) throw new Error(relocked.error)
      return {
        defaultEnabled: initial.data.policy.enabled,
        fabricDeferred: initial.data.policy.fabricDeferred,
        blockedCode: blockedApprove.ok ? null : blockedApprove.error,
        approvedStatus: approved.data.status,
        hasTokenWhenApproved: Boolean(approved.data.approval?.token),
        statusAfterRelock: relocked.data.proposals[0]?.status,
        tokenAfterRelock: relocked.data.proposals[0]?.approval
      }
    }, taskId)

    expect(govCheck).toEqual({
      defaultEnabled: false,
      fabricDeferred: true,
      blockedCode: 'PBI_WRITEBACK_DISABLED',
      approvedStatus: 'approved',
      hasTokenWhenApproved: true,
      statusAfterRelock: 'draft',
      tokenAfterRelock: null
    })
  } finally {
    await app.close()
    await pgServer.close()
  }
})
