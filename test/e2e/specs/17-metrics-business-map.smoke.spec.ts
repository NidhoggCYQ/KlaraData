import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import pdfParse from 'pdf-parse-new'
import { test, expect } from '../fixtures/electronApp'
import { waitForAppReady } from '../helpers/wait'

test('D09 and D10 offline metrics, editable graph, composed PDF and restart @smoke', async ({
  launchApp
}, info) => {
  test.setTimeout(240000)
  const current = info.outputPath('current.csv')
  const baseline = info.outputPath('baseline.csv')
  const png = info.outputPath('business-map.png')
  const headers = '日期,地区,实际,目标,修订实际,渠道\n'
  await Promise.all([
    writeFile(
      current,
      headers +
        [
          '2026-02-15,华东,128,150,130,门店',
          '2026-02-15,华南,132,150,136,门店',
          '2026-02-15,华北,100,150,110,门店',
          '2026-02-15,华东,999,999,999,网店'
        ].join('\n'),
      'utf8'
    ),
    writeFile(
      baseline,
      headers +
        [
          '2026-01-15,华东,108,150,108,门店',
          '2026-01-15,华南,72,150,72,门店',
          '2026-01-15,华北,90,100,90,门店'
        ].join('\n'),
      'utf8'
    )
  ])
  const app = await launchApp()
  const page = app.page
  const ui = (id: string) => page.getByTestId(id)
  const field = (label: string) => page.getByLabel(label).and(page.locator(':visible'))
  const appTask = () =>
    page.evaluate(async () => {
      const entries = await window.deepchat.invoke('analysis.tasks.list', {})
      if (!entries.ok) throw new Error(entries.error)
      const response = await window.deepchat.invoke('analysis.tasks.get', {
        taskId: entries.data[0].id
      })
      if (!response.ok) throw new Error(response.error)
      return response.data
    })
  const reports = (taskId: string) =>
    page.evaluate(async (id) => {
      const response = await window.deepchat.invoke('analysis.reports.list', { taskId: id })
      if (!response.ok) throw new Error(response.error)
      return response.data
    }, taskId)
  try {
    await waitForAppReady(page)
    await app.electronApp.evaluate(
      ({ dialog, BrowserWindow }, args) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: args.sources })
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: args.png })
        BrowserWindow.getAllWindows()
          .find((window) => window.webContents.getURL().includes('/renderer/'))
          ?.setSize(1370, 940)
      },
      { sources: [current, baseline], png }
    )
    await ui('sidebar-analysis-button').click()
    await ui('analysis-new-task').click()
    await ui('analysis-add-files').click()
    await expect(ui('analysis-preview-table')).toContainText('修订实际')
    await ui('analysis-tab-metrics').click()
    await ui('metric-new').click()
    await field('指标名称').fill('门店达成率')
    await field('负责人').fill('经营组')
    await field('单位').fill('%')
    await field('业务键表头').fill('地区')
    await field('日期表头').fill('日期')
    await field('分子表头').fill('实际')
    await field('分母表头（可选）').fill('目标')
    await field('固定筛选的表头').fill('渠道')
    await field('等于').fill('门店')
    await ui('metric-save').click()
    await expect(ui('metric-version')).toHaveValue('1')
    await field('加入对照').check()
    const task = await appTask()
    await ui('metric-source-current').selectOption(
      task.sources.find((src) => src.name === 'current.csv')!.id
    )
    await ui('metric-source-baseline').selectOption(
      task.sources.find((src) => src.name === 'baseline.csv')!.id
    )
    const setPeriod = async (label: string, from: string, to: string) => {
      const scope = page.getByRole('group', { name: label, exact: true })
      await scope.getByLabel('期间起始').fill(from)
      await scope.getByLabel('期间结束').fill(to)
    }
    await setPeriod('当前数据', '2026-02-01', '2026-02-28')
    await setPeriod('对照数据', '2026-01-01', '2026-01-31')
    await ui('metric-calculate').click()
    await expect(ui('metric-fact-current').locator('xpath=ancestor::tr')).toContainText('80 %')
    await expect(ui('metric-fact-baseline').locator('xpath=ancestor::tr')).toContainText('67.5 %')
    await expect(ui('metric-fact-difference').locator('xpath=ancestor::tr')).toContainText(
      '12.5 个百分点'
    )
    await expect(ui('metric-fact-numerator_effect').locator('xpath=ancestor::tr')).toContainText(
      '22.5'
    )
    await expect(ui('metric-fact-denominator_effect').locator('xpath=ancestor::tr')).toContainText(
      '-10'
    )
    await expect(ui('metric-fact-residual').locator('xpath=ancestor::tr')).toContainText(
      '0 个百分点'
    )
    await ui('metric-fact-difference').click()
    await expect(page.locator('.metric-inputs')).toContainText('baseline.csv')
    await ui('metric-publish').click()
    await expect(ui('metric-publish')).toBeHidden()
    const versionOne = (await appTask()).runs.at(-1)!
    expect(versionOne.answer.status).toBe('published')
    expect(versionOne.metric?.revision.version).toBe(1)

    await page.getByRole('button', { name: '保存新版本', exact: true }).click()
    await field('分子表头').fill('修订实际')
    await ui('metric-save').click()
    await expect(ui('metric-version')).toHaveValue('2')
    await ui('metric-calculate').click()
    await expect(ui('metric-fact-current').locator('xpath=ancestor::tr')).toContainText('752 / 9')
    await ui('metric-results').getByLabel('计算记录').selectOption(versionOne.id)
    await expect(ui('metric-fact-current').locator('xpath=ancestor::tr')).toContainText('80 %')
    await page.screenshot({ path: info.outputPath('metrics-workbench.png') })

    await ui('analysis-tab-map').click()
    await ui('graph-edit').click()
    await ui('graph-new-node').click()
    await field('节点标题').fill('门店完成进度')
    await ui('graph-apply-node').click()
    const root = await ui('graph-locate').inputValue()
    expect(root).not.toBe('')
    await ui('graph-new-node').click()
    await field('节点标题').fill('两期达成率差值')
    await field('节点类型').selectOption('evidence')
    await field('上级节点').selectOption(root)
    await ui('graph-reference-run').selectOption(versionOne.id)
    await field('引用数值').selectOption(versionOne.metric!.facts.difference!)
    await field('说明').fill('门店渠道两期已按地区逐一对照')
    await ui('graph-apply-node').click()
    const child = await ui('graph-locate').inputValue()
    await ui('graph-edge-from').selectOption(child)
    await ui('graph-edge-to').selectOption(root)
    await field('关系类型').selectOption('supports')
    await ui('graph-apply-edge').click()
    await ui('graph-save').click()
    await expect(ui('graph-version')).toHaveValue('1')

    await ui('graph-locate').selectOption(child)
    await page.getByRole('button', { name: '放大', exact: true }).click()
    await expect(ui('analysis-business-map').locator('output')).toContainText('120%')
    await ui('graph-png').click()
    await expect(ui('analysis-business-map').locator('p[role=status]')).toContainText(
      '已保存业务图 PNG'
    )
    const image = await readFile(png)
    expect(image.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(image.readUInt32BE(16)).toBeGreaterThan(400)
    await page.screenshot({ path: info.outputPath('graph-workbench.png') })
    await ui('graph-open-evidence').click()
    await expect(ui('analysis-evidence')).toContainText('baseline.csv')

    await ui('analysis-tab-map').click()
    await ui('graph-edit').click()
    await ui('graph-locate').selectOption(child)
    await page.getByRole('button', { name: '编辑节点', exact: true }).click()
    await field('节点标题').fill('两期差值已复核')
    await ui('graph-apply-node').click()
    await ui('graph-save').click()
    await expect(ui('graph-version')).toHaveValue('2')
    await ui('graph-compare').selectOption('1')
    await expect(ui('graph-difference')).toContainText('两期差值已复核')

    await ui('analysis-tab-reports').click()
    await ui('report-answer').selectOption('run:' + versionOne.id)
    await ui('report-title').fill('月度复盘版本一')
    await ui('report-body-editor').click()
    await ui('report-add-block').click()
    await field('段落').fill('今年初门店的指标对照。')
    await ui('report-block-kind').selectOption('node')
    await ui('report-add-block').click()
    await field('选择节点').selectOption('1/' + child)
    await ui('report-block-kind').selectOption('table')
    await ui('report-add-block').click()
    await ui('report-block-kind').selectOption('action')
    await ui('report-add-block').click()
    await field('行动项').fill('核对各区域目标录入。')
    await ui('report-create').click()
    await expect
      .poll(
        async () =>
          (await reports(task.id)).find((item) => item.options.title === '月度复盘版本一')?.status,
        { timeout: 90000 }
      )
      .toBe('ready')
    const first = (await reports(task.id)).find((item) => item.options.title === '月度复盘版本一')!
    const rootPath = path.join(app.userDataDir, 'analysis-reports', task.id, first.id)
    const pdfBytes = await readFile(path.join(rootPath, 'attempt-1.pdf'))
    await writeFile(info.outputPath('composed-report-v1.pdf'), pdfBytes)
    const pdf = (await pdfParse(pdfBytes)).text
    expect(pdf).toContain('核对各区域目标录入')
    expect(pdf.replace(/\s/g, '')).toContain('两期达成率差值')
    const html = await readFile(path.join(rootPath, 'report.html'), 'utf8')
    const factIndex =
      versionOne.values.findIndex((value) => value.id === versionOne.metric!.facts.difference) + 1
    expect(html).toContain('href="#E1.' + factIndex + '"')
    expect(html).toContain('id="E1.' + factIndex + '"')

    await ui('report-reuse-' + first.id).click()
    await field('行动项').fill('逐一核对各区域目标与实际值。')
    await ui('report-title').fill('月度复盘版本二')
    await ui('report-create').click()
    await expect
      .poll(
        async () =>
          (await reports(task.id)).find((item) => item.options.title === '月度复盘版本二')?.status,
        { timeout: 90000 }
      )
      .toBe('ready')
    const second = (await reports(task.id)).find((item) => item.options.title === '月度复盘版本二')!
    await page.locator('.report-compare summary').click()
    await ui('report-compare-before').selectOption(first.id)
    await ui('report-compare-after').selectOption(second.id)
    await ui('report-compare').click()
    await expect(ui('report-differences')).toContainText('逐一核对各区域目标与实际值。')
    await expect(ui('report-differences')).toContainText('核对各区域目标录入。')

    expect(await app.close()).toBe('graceful')
    const reopened = await launchApp()
    await waitForAppReady(reopened.page)
    const recovered = await reopened.page.evaluate(async (id) => {
      const a = await window.deepchat.invoke('analysis.tasks.get', { taskId: id })
      const b = await window.deepchat.invoke('analysis.reports.list', { taskId: id })
      if (!a.ok || !b.ok) throw new Error('Missing restored history')
      return { task: a.data, reports: b.data }
    }, task.id)
    expect(recovered.task.metrics?.[0].versions.map((item) => item.version)).toEqual([1, 2])
    expect(recovered.task.businessGraphs?.map((item) => item.version)).toEqual([1, 2])
    expect(recovered.task.runs.find((run) => run.id === versionOne.id)?.answer.status).toBe(
      'published'
    )
    expect(recovered.reports).toHaveLength(2)
  } finally {
    await app.close()
  }
})
