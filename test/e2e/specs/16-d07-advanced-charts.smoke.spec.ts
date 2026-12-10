import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { test, expect } from '../fixtures/electronApp'
import { waitForAppReady } from '../helpers/wait'
import pdfParse from 'pdf-parse-new'
import type { ChartKind } from '../../../src/shared/analysisStudy'

test('Rank ties and gaps, Sankey fallback and gauge -> desktop evidence and frozen PDF @smoke', async ({
  launchApp
}, info) => {
  test.setTimeout(300000)
  const file = info.outputPath('advanced-analysis.csv')
  await writeFile(
    file,
    [
      '日期,对象,实际,去向,目标,循环去向,零目标',
      '2026-01-01,华东,10,渠道甲,5,华南,0',
      '2026-01-01,华南,10,渠道乙,10,华东,0',
      '2026-01-01,华北,7,渠道乙,20,渠道乙,0',
      '2026-03-01,华东,12,渠道甲,5,渠道甲,0',
      '2026-03-01,华南,11,渠道乙,20,渠道乙,0',
      '2026-04-01,华东,14,渠道甲,6,渠道甲,0',
      '2026-04-01,华北,8,渠道乙,20,渠道乙,0'
    ].join('\n'),
    'utf8'
  )
  const app = await launchApp()
  const page = app.page
  const ui = (id: string) => page.getByTestId(id)
  try {
    await waitForAppReady(page)
    await ui('sidebar-analysis-button').click()
    await app.electronApp.evaluate(({ dialog, BrowserWindow }, filename) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filename] })
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes('/renderer/'))
        ?.setSize(1370, 940)
    }, file)
    await ui('analysis-new-task').click()
    await ui('analysis-add-files').click()
    await expect(ui('analysis-preview-table')).toContainText('零目标')
    await ui('analysis-tab-analysis').click()
    await ui('analysis-mode-manual').click()

    async function calculate(method: string, kind: ChartKind, group: string, other: string) {
      if (await ui('analysis-question').isHidden()) await ui('analysis-edit-calculation').click()
      await ui('analysis-operation').selectOption('sum')
      await ui('analysis-measure').selectOption('C')
      await ui('analysis-group').selectOption(group)
      await ui('analysis-question').fill('离线验收 · ' + kind + ' · ' + other)
      await ui('analysis-unit').fill('元')
      if ((await ui('method-select').inputValue()) !== method)
        await ui('method-select').selectOption(method)
      await ui('method-plan-chart').selectOption(kind)
      await ui(kind === 'gauge' ? 'method-gauge-target' : 'method-series').selectOption(other)
      await ui('analysis-calculate').click()
      await expect(ui('method-answer').getByTestId('method-chart')).toHaveValue(kind)
    }

    async function exportReport(name: string, expected: string, format: 'a4' | 'slides') {
      await ui('analysis-publish').click()
      await expect(ui('analysis-published')).toBeVisible()
      const payload = await page.evaluate(async () => {
        const list = await window.deepchat.invoke('analysis.tasks.list', {})
        if (!list.ok) throw Error(list.error)
        const task = await window.deepchat.invoke('analysis.tasks.get', { taskId: list.data[0].id })
        if (!task.ok) throw Error(task.error)
        const run = task.data.runs.at(-1)!
        return {
          taskId: task.data.id,
          answer: { kind: 'run' as const, id: run.id, candidateHash: run.answer.candidateHash }
        }
      })
      const report = await page.evaluate(
        async (input) => {
          const response = await window.deepchat.invoke('analysis.reports.create', input)
          if (!response.ok) throw Error(response.error)
          return response.data
        },
        {
          ...payload,
          requestId: randomUUID(),
          options: { format, locale: 'zh-CN' as const, title: name }
        }
      )
      await expect
        .poll(
          async () =>
            page.evaluate(
              async ({ taskId, id }) => {
                const response = await window.deepchat.invoke('analysis.reports.list', { taskId })
                if (!response.ok) throw Error(response.error)
                return response.data.find((r) => r.id === id)?.status
              },
              { taskId: payload.taskId, id: report.id }
            ),
          { timeout: 90000 }
        )
        .toBe('ready')

      const pdf = info.outputPath(name + '.pdf')
      await app.electronApp.evaluate(({ dialog }, filePath) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath })
      }, pdf)
      const saved = await page.evaluate(
        (input) => window.deepchat.invoke('analysis.reports.save', input),
        {
          taskId: payload.taskId,
          reportId: report.id,
          kind: 'pdf' as const
        }
      )
      expect(saved.ok).toBe(true)
      const parsed = await pdfParse(await readFile(pdf), { verbosityLevel: 0 })
      expect(parsed.text.replace(/\s/g, '')).toContain(expected)
    }

    const figure = ui('method-answer').locator('svg')
    await calculate('cycle-analysis', 'rank_change', 'A', 'B')
    await expect(figure).toHaveCount(1)
    await expect(figure.locator('polyline')).toHaveCount(1)
    await expect(figure.locator('[aria-label$="排名 1"]')).toHaveCount(4)
    await page.evaluate(() => window.deepchat.invoke('config.setTheme', { theme: 'dark' }))
    await expect(figure).toHaveAttribute('style', /#e8eef7/)
    await figure.screenshot({ path: info.outputPath('rank-dark.png') })
    await figure.locator('[aria-label$="排名 1"]').first().press('Space')
    await expect(ui('evidence-inputs')).toContainText('C4')
    await ui('analysis-tab-analysis').click()
    await exportReport('rank', '同值并列', 'a4')

    await page.evaluate(() => window.deepchat.invoke('config.setTheme', { theme: 'light' }))
    await calculate('structure-analysis', 'sankey', 'B', 'D')
    await expect(figure.locator('a')).toHaveCount(3)
    await figure.screenshot({ path: info.outputPath('sankey-light.png') })
    await figure.locator('[aria-label^="华东 →"]').first().press('Enter')
    await expect(ui('evidence-value')).toHaveText('36 元')
    await ui('analysis-tab-analysis').click()
    await exportReport('flow', '华东', 'slides')

    await calculate('structure-analysis', 'sankey', 'B', 'F')
    await expect(figure).toHaveCount(0)
    await expect(ui('method-answer')).toContainText('流向包含环')
    await expect(ui('method-results')).toContainText('华南')
    await exportReport('flow-fallback', '流向包含环', 'a4')

    await calculate('metric-decomposition', 'gauge', '', 'E')
    await expect(figure).toContainText('83.720930232558%')
    await figure.screenshot({ path: info.outputPath('gauge-light.png') })
    await exportReport('gauge', '83.720930232558%', 'slides')

    await calculate('metric-decomposition', 'gauge', '', 'G')
    await expect(figure).toContainText('达成率未定义')
    await expect(figure).toContainText('72 元')
    await expect(figure).toContainText('0 元')
    await exportReport('gauge-undefined', '达成率未定义', 'a4')
  } finally {
    await app.close()
  }
})
