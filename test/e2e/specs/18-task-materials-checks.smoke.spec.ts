import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test, expect } from '../fixtures/electronApp'
import { waitForAppReady } from '../helpers/wait'

test('Task materials and scheduled integrity checks survive the Windows app lifecycle @smoke', async ({
  launchApp
}, info) => {
  test.setTimeout(360000)
  const workbook = info.outputPath('门店台账.csv')
  const textPath = info.outputPath('口径说明.md')
  const pdfPath = info.outputPath('上期参考.pdf')
  const invalidPdf = info.outputPath('无法读取.pdf')
  const extraText = info.outputPath('暂未导入.txt')
  const copyPath = info.outputPath('口径说明副本.md')
  const archive = info.outputPath('analysis-materials.semapath.zip')
  const restoredParent = info.outputPath('restore-target')
  const workbookText = '区域,销售额\n华东,120\n华南,80\n'
  const notes = '# 口径说明\n只统计门店。<strong>保留标签原文</strong>\n'
  await Promise.all([
    writeFile(workbook, workbookText, 'utf8'),
    writeFile(textPath, notes, 'utf8'),
    writeFile(extraText, '未提交的内容。', 'utf8'),
    writeFile(invalidPdf, 'A file without PDF framing.', 'utf8'),
    mkdir(restoredParent)
  ])

  let app = await launchApp()
  const ui = (id: string) => app.page.getByTestId(id)
  async function selectFiles(files: string[]) {
    await app.electronApp.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    }, files)
  }
  async function checkStatus(taskId: string) {
    return app.page.evaluate(async (id) => {
      const reply = await window.deepchat.invoke('analysis.checks.status', { taskId: id })
      if (!reply.ok) throw new Error(reply.error)
      return reply.data
    }, taskId)
  }
  async function taskState(taskId?: string) {
    return app.page.evaluate(async (id) => {
      const list = await window.deepchat.invoke('analysis.tasks.list', {})
      if (!list.ok) throw new Error(list.error)
      const task = await window.deepchat.invoke('analysis.tasks.get', {
        taskId: id ?? list.data[0].id
      })
      if (!task.ok) throw new Error(task.error)
      return task.data
    }, taskId)
  }

  try {
    await waitForAppReady(app.page)
    await app.electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes('/renderer/'))
        ?.setSize(1380, 930)
    })
    await selectFiles([workbook])
    await ui('sidebar-analysis-button').click()
    await ui('analysis-new-task').click()
    await ui('analysis-add-files').click()
    await expect(ui('analysis-preview-table')).toContainText('华东')
    const task = await taskState()
    const injected = await app.page.evaluate(
      async ({ id, source }) => {
        const calculated = await window.deepchat.invoke('analysis.calculate', {
          taskId: id,
          plan: {
            sourceId: source.id,
            sheet: source.sheets[0].name,
            headerRow: 1,
            operation: 'sum',
            measure: 'B',
            groupBy: 'A',
            filters: [],
            question: '门店销售额',
            unit: '元',
            period: ''
          }
        })
        if (!calculated.ok) throw new Error(calculated.error)
        const answer = calculated.data.runs.at(-1)!
        const published = await window.deepchat.invoke('analysis.answers.publish', {
          taskId: id,
          runId: answer.id,
          candidateHash: answer.answer.candidateHash
        })
        if (!published.ok) throw new Error(published.error)
        const report = await window.deepchat.invoke('analysis.reports.create', {
          taskId: id,
          requestId: crypto.randomUUID(),
          answer: { kind: 'run', id: answer.id, candidateHash: answer.answer.candidateHash },
          options: { format: 'a4', locale: 'zh-CN', title: '本期已冻结报告' }
        })
        if (!report.ok) throw new Error(report.error)
        return report.data
      },
      { id: task.id, source: task.sources[0] }
    )
    await expect
      .poll(
        async () =>
          app.page.evaluate(
            async ({ id, reportId }) => {
              const reports = await window.deepchat.invoke('analysis.reports.list', { taskId: id })
              return reports.ok
                ? reports.data.find((record) => record.id === reportId)?.status
                : reports.error
            },
            { id: task.id, reportId: injected.id }
          ),
        { timeout: 90000 }
      )
      .toBe('ready')
    const reportBytes = await readFile(
      path.join(app.userDataDir, 'analysis-reports', task.id, injected.id, 'attempt-1.pdf')
    )
    await writeFile(pdfPath, reportBytes)

    await ui('analysis-tab-files').click()
    await selectFiles([textPath, pdfPath])
    await ui('material-add').click()
    await expect(ui('analysis-materials')).toContainText('上期参考.pdf')
    const materials = (await taskState(task.id)).materials!
    expect(materials).toHaveLength(2)
    const markdown = materials.find((item) => item.kind === 'md')!
    await ui('material-open-' + markdown.id).click()
    await expect(ui('material-text')).toContainText('<strong>保留标签原文</strong>')
    await expect(ui('material-text').locator('strong')).toHaveCount(0)
    await app.electronApp.evaluate(({ dialog }, filePath) => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath })
    }, copyPath)
    await ui('material-save-' + markdown.id).click()
    await expect(ui('material-notice')).toContainText('已保存资料副本')
    expect(await readFile(copyPath, 'utf8')).toBe(notes)

    await selectFiles([extraText, invalidPdf])
    await ui('material-add').click()
    await expect(ui('material-error')).toContainText('格式无效')
    expect((await taskState(task.id)).materials).toEqual(materials)
    const isolated = await app.page.evaluate(async (materialId) => {
      const other = await window.deepchat.invoke('analysis.tasks.create', { title: '独立任务' })
      if (!other.ok) throw new Error(other.error)
      return window.deepchat.invoke('analysis.materials.preview', {
        taskId: other.data.id,
        id: materialId
      })
    }, markdown.id)
    expect(isolated).toMatchObject({ ok: false, error: 'NOT_FOUND' })

    await app.page.getByRole('button', { name: '成果中心', exact: true }).click()
    await ui('artifact-purpose').selectOption('material')
    await expect(ui('artifact-row-' + markdown.id)).toContainText('任务资料')
    await ui('artifact-open-' + markdown.id).click()
    await expect(ui('material-text')).toContainText('只统计门店')
    await app.page.screenshot({ path: info.outputPath('task-materials.png') })

    await ui('analysis-task-checks').locator('summary').click()
    await ui('check-run').click()
    await expect(ui('check-run-result')).toHaveAttribute('data-status', 'completed')
    expect((await checkStatus(task.id)).runs[0].result).toMatchObject({
      checked: { source: 1, material: 2, report: 1 },
      issueCount: 0
    })
    await writeFile(workbook, workbookText.replace('120', '121'), 'utf8')
    await ui('check-run').click()
    await expect(ui('check-run-result')).toHaveAttribute('data-status', 'failed')
    await expect(ui('check-run-result')).toContainText('内容已变化')
    expect((await checkStatus(task.id)).runs[0].result?.issues).toEqual([
      expect.objectContaining({ kind: 'source', code: 'changed', name: '门店台账.csv' })
    ])
    await writeFile(workbook, workbookText, 'utf8')

    const future = Math.ceil((Date.now() + 25000) / 60000) * 60000
    const timezone = 'Asia/Shanghai'
    const at = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: timezone
    }).format(future)
    await ui('check-time').fill(at)
    await ui('check-zone').fill(timezone)
    await ui('check-save').click()
    await expect(ui('check-next')).toContainText(timezone)
    expect((await checkStatus(task.id)).schedule?.nextRunAt).toBe(future)
    const generalJobs = await app.page.evaluate(
      async () => (await window.deepchat.invoke('cronJobs.list', {})).jobs
    )
    expect(generalJobs).toEqual([])
    await expect
      .poll(
        async () => {
          const state = await checkStatus(task.id)
          return state.runs.find((run) => run.reason === 'scheduled' && run.scheduledAt === future)
            ?.status
        },
        { timeout: 125000, intervals: [500, 1000, 1500, 2000] }
      )
      .toBe('completed')
    await expect(ui('check-run-result')).toContainText('定时')
    await app.page.screenshot({ path: info.outputPath('scheduled-check.png') })
    await ui('check-toggle').click()
    await expect(ui('check-next')).toBeHidden()
    expect((await checkStatus(task.id)).schedule?.enabled).toBe(false)
    await ui('check-remove').click()
    await expect(ui('check-remove')).toBeHidden()
    const afterRemove = await checkStatus(task.id)
    expect(afterRemove.schedule).toBeNull()
    expect(afterRemove.runs).toHaveLength(3)
    await ui('check-time').fill('07:15')
    await ui('check-zone').fill(timezone)
    await ui('check-save').click()
    await expect(ui('check-toggle')).toHaveText('暂停')
    const savedNext = (await checkStatus(task.id)).schedule?.nextRunAt
    expect(savedNext).toEqual(expect.any(Number))

    await app.electronApp.evaluate(
      ({ dialog }, { archive, restoredParent }) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: archive })
        dialog.showOpenDialog = async (...args) => {
          const options = args.at(-1) as Electron.OpenDialogOptions
          return {
            canceled: false,
            filePaths: [options.properties?.includes('openDirectory') ? restoredParent : archive]
          }
        }
      },
      { archive, restoredParent }
    )
    const restored = await app.page.evaluate(async () => {
      const exported = await window.deepchat.invoke('analysis.backup.export', {})
      if (exported.status !== 'done') throw new Error('Backup failed: ' + JSON.stringify(exported))
      const restored = await window.deepchat.invoke('analysis.backup.restore', {})
      if (restored.status !== 'done') throw new Error('Restore failed: ' + JSON.stringify(restored))
      return restored.path
    })
    await ui('material-remove-' + markdown.id).click()
    await ui('material-confirm-remove').click()
    await expect(ui('material-row-' + markdown.id)).toBeHidden()
    expect((await taskState(task.id)).materials).toHaveLength(1)

    expect(await app.close()).toBe('graceful')
    app = await launchApp()
    await waitForAppReady(app.page)
    const restarted = await checkStatus(task.id)
    expect(restarted.schedule).toMatchObject({
      time: '07:15',
      timezone,
      enabled: true,
      nextRunAt: savedNext
    })
    expect(restarted.runs).toEqual(afterRemove.runs)

    expect(await app.close()).toBe('graceful')
    app = await launchApp(restored)
    await waitForAppReady(app.page)
    expect((await taskState(task.id)).materials).toEqual(materials)
    const restoredContent = await app.page.evaluate(
      async ({ taskId, id }) =>
        window.deepchat.invoke('analysis.materials.preview', { taskId, id }),
      { taskId: task.id, id: markdown.id }
    )
    expect(restoredContent).toMatchObject({ ok: true, data: { text: notes } })
    expect(await checkStatus(task.id)).toMatchObject({ schedule: null, runs: [] })
  } finally {
    await app.close()
  }
})
