import { readFile, writeFile } from 'node:fs/promises'
import { createHash, randomUUID } from 'node:crypto'
import pdfParse from 'pdf-parse-new'
import type { AnalysisPlan } from '../../../src/shared/analysis'
import { test, expect } from '../fixtures/electronApp'
import { waitForAppReady } from '../helpers/wait'

test('D04 offline business baseline -> original sales CSV, clothing workbook, evidence and PDF @smoke', async ({
  launchApp
}, testInfo) => {
  const csv = process.env.SEMAPATH_D04_CSV
  const workbook = process.env.SEMAPATH_D04_WORKBOOK
  test.skip(!csv || !workbook, 'Use the two versioned business samples from D04')
  const app = await launchApp()
  const inputHash = async (file: string) =>
    createHash('sha256')
      .update(await readFile(file))
      .digest('hex')
  const expectedCsv = 'bef4add449eb384e0a189068c9061acb30c4e1fb91be86b11c133edbfab9142f'
  const expectedWorkbook = '1c163c853cc3488448a422cc76b35527bc3a30e4b831556b14964d20eada22a8'
  expect(await inputHash(csv!)).toBe(expectedCsv)
  expect(await inputHash(workbook!)).toBe(expectedWorkbook)
  await waitForAppReady(app.page)
  await app.page.getByTestId('sidebar-analysis-button').click()
  await app.page.getByTestId('analysis-new-task').click()
  await app.electronApp.evaluate(
    ({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    },
    [csv!, workbook!]
  )
  await app.page.getByTestId('analysis-add-files').click()
  await expect(app.page.getByTestId('analysis-preview-table')).toContainText('华东')
  await expect(app.page.getByTestId('analysis-preview-table')).toContainText('销售额（万元）')

  const task = await app.page.evaluate(async () => {
    const tasks = await window.deepchat.invoke('analysis.tasks.list', {})
    if (!tasks.ok) throw new Error(tasks.error)
    const item = await window.deepchat.invoke('analysis.tasks.get', { taskId: tasks.data[0].id })
    if (!item.ok) throw new Error(item.error)
    return item.data
  })
  const sales = task.sources.find((source) => source.sha256 === expectedCsv)!
  const clothes = task.sources.find((source) => source.sha256 === expectedWorkbook)!
  expect(sales.sheets[0].lastRow).toBe(5)
  expect(clothes.sheets.find((sheet) => sheet.name === '零售账单')?.lastRow).toBe(514)

  const timings: Record<string, number> = {}
  async function sum(
    question: string,
    sourceId: string,
    sheet: string,
    measure: string,
    unit: string,
    groupBy?: string
  ) {
    const plan: AnalysisPlan = {
      question,
      sourceId,
      sheet,
      headerRow: 1,
      operation: 'sum',
      measure,
      groupBy: groupBy ?? '',
      filters: [],
      unit,
      period: sourceId === clothes.id ? '2026年10月' : ''
    }
    const started = performance.now()
    const run = await app.page.evaluate(
      async ({ taskId, plan }) => {
        const saved = await window.deepchat.invoke('analysis.calculate', { taskId, plan })
        if (!saved.ok) throw new Error(saved.error)
        return saved.data.runs.at(-1)!
      },
      { taskId: task.id, plan }
    )
    timings[question] = Math.round(performance.now() - started)
    return run
  }
  const actual = await sum('四区域销售额', sales.id, sales.sheets[0].name, 'B', '万元')
  const target = await sum('四区域目标额', sales.id, sales.sheets[0].name, 'C', '万元')
  const actualByRegion = await sum('各区域销售额', sales.id, sales.sheets[0].name, 'B', '万元', 'A')
  const targetByRegion = await sum('各区域目标额', sales.id, sales.sheets[0].name, 'C', '万元', 'A')
  expect(actual.values[0].value).toBe('360')
  expect(target.values[0].value).toBe('400')
  expect(Number(actual.values[0].value) - Number(target.values[0].value)).toBe(-40)
  expect((Number(actual.values[0].value) / Number(target.values[0].value)) * 100).toBe(90)
  const east = actualByRegion.values.find((value) => value.category === '华东')!
  const eastTarget = targetByRegion.values.find((value) => value.category === '华东')!
  expect(east.inputs[0]).toMatchObject({ cell: 'B2', value: '128' })
  expect(eastTarget.inputs[0]).toMatchObject({ cell: 'C2', value: '150' })
  expect(Number(east.value) - Number(eastTarget.value)).toBe(-22)

  const cash = await sum('退货前零售实收', clothes.id, '零售账单', 'H', '元')
  expect(cash.values[0].value).toBe('129389.3')
  expect(cash.values[0].inputs).toHaveLength(513)
  expect(cash.values[0].inputs[0]).toMatchObject({ cell: 'H2', value: '229' })

  const published = await app.page.evaluate(
    async (input) => window.deepchat.invoke('analysis.answers.publish', input),
    {
      taskId: task.id,
      runId: cash.id,
      candidateHash: cash.answer.candidateHash
    }
  )
  expect(published.ok).toBe(true)
  const reportId = randomUUID()
  const created = await app.page.evaluate(
    async ({ taskId, reportId, cash }) =>
      window.deepchat.invoke('analysis.reports.create', {
        taskId,
        requestId: reportId,
        answer: { kind: 'run', id: cash.id, candidateHash: cash.answer.candidateHash },
        options: { title: 'D04 服装门店实收核对', format: 'a4', locale: 'zh-CN' }
      }),
    { taskId: task.id, reportId, cash }
  )
  expect(created.ok).toBe(true)
  await expect
    .poll(
      () =>
        app.page.evaluate(
          async ({ taskId, reportId }) => {
            const items = await window.deepchat.invoke('analysis.reports.list', { taskId })
            return items.ok ? items.data.find((item) => item.id === reportId)?.status : items.error
          },
          { taskId: task.id, reportId }
        ),
      { timeout: 90000 }
    )
    .toBe('ready')
  for (const kind of ['pdf', 'evidence'] as const) {
    const output = testInfo.outputPath(
      kind === 'pdf' ? 'd04-clothing.pdf' : 'd04-clothing-evidence.json'
    )
    await app.electronApp.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, output)
    const saved = await app.page.evaluate(
      async (input) => window.deepchat.invoke('analysis.reports.save', input),
      {
        taskId: task.id,
        reportId,
        kind
      }
    )
    expect(saved.ok && saved.data).toBe(output)
    const body = await readFile(output)
    if (kind === 'pdf') {
      expect((await pdfParse(body, { verbosityLevel: 0 })).text.replace(/\s/g, '')).toMatch(
        /129[,]?389\.3/
      )
    } else {
      const evidence = JSON.parse(body.toString('utf8'))
      expect(evidence.runs[0].source.sha256).toBe(expectedWorkbook)
      expect(evidence.runs[0].values[0].inputs[0].cell).toBe('H2')
    }
  }
  await writeFile(
    testInfo.outputPath('d04-offline-results.json'),
    JSON.stringify(
      {
        sources: { officialCsv: expectedCsv, clothingWorkbook: expectedWorkbook },
        sales: {
          actual: 360,
          target: 400,
          difference: -40,
          attainmentPercent: 90,
          eastDifference: -22
        },
        clothing: { cash: '129389.30', rowCount: 513, H2: '229' },
        timingsMs: timings,
        modelCalls: 0
      },
      null,
      2
    )
  )
  expect(app.pageErrors).toEqual([])
})
