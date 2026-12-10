import { writeFile } from 'node:fs/promises'
import { test, expect } from '../fixtures/electronApp'
import { openSettings, openSettingsTab } from '../helpers/settings'
import { waitForAppReady } from '../helpers/wait'

test('dashboard reports isolated local task check stats across runs, pause, and restart @smoke', async ({
  launchApp
}, info) => {
  test.setTimeout(240000)
  const fileA = info.outputPath('区域销售A.csv')
  const fileB = info.outputPath('门店库存B.csv')
  const contentA = '区域,销售额\n华东,120\n华南,80\n'
  const contentB = '门店,库存\n上海,50\n深圳,40\n'
  await Promise.all([writeFile(fileA, contentA, 'utf8'), writeFile(fileB, contentB, 'utf8')])

  let app = await launchApp()
  const ui = (id: string) => app.page.getByTestId(id)

  async function selectFiles(files: string[]) {
    await app.electronApp.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    }, files)
  }

  async function openDashboard() {
    const settings = await openSettings(app)
    await openSettingsTab(settings, 'settings-tab-overview')
    await expect(settings.getByTestId('analysis-checks-card')).toBeVisible({ timeout: 30_000 })
    return settings
  }

  try {
    await waitForAppReady(app.page)

    // 1. Empty state check on fresh profile
    let settings = await openDashboard()
    await expect(settings.getByTestId('analysis-checks-empty')).toBeVisible()
    await expect(settings.getByTestId('analysis-checks-total')).toContainText('0')
    await expect(settings.getByTestId('analysis-checks-completed')).toContainText('0')
    await expect(settings.getByTestId('analysis-checks-failed')).toContainText('0')
    await expect(settings.getByTestId('analysis-checks-cancelled')).toContainText('0')

    // 2. Create two isolated tasks with local CSV files
    const created = await app.page.evaluate(async () => {
      const a = await window.deepchat.invoke('analysis.tasks.create', { title: '统计任务A' })
      const b = await window.deepchat.invoke('analysis.tasks.create', { title: '统计任务B' })
      if (!a.ok || !b.ok) throw new Error('Failed to create analysis tasks')
      return { taskA: a.data.id, taskB: b.data.id }
    })

    await ui('sidebar-analysis-button').click()
    await selectFiles([fileA])
    await app.page.evaluate(async (taskId) => {
      const picked = await window.deepchat.invoke('analysis.sources.pick', { taskId })
      if (!picked.ok) throw new Error(picked.error)
    }, created.taskA)

    await selectFiles([fileB])
    await app.page.evaluate(async (taskId) => {
      const picked = await window.deepchat.invoke('analysis.sources.pick', { taskId })
      if (!picked.ok) throw new Error(picked.error)
    }, created.taskB)

    // 3. Run task A (completed) and task B after tampering source (failed)
    await app.page.evaluate(async (taskId) => {
      const run = await window.deepchat.invoke('analysis.checks.run', { taskId })
      if (!run.ok) throw new Error(run.error)
    }, created.taskA)

    await writeFile(fileB, contentB.replace('50', '51'), 'utf8')
    await app.page.evaluate(async (taskId) => {
      const run = await window.deepchat.invoke('analysis.checks.run', { taskId })
      if (!run.ok) throw new Error(run.error)
    }, created.taskB)

    // 4. Configure and pause schedule on task A so paused schedule triggers no extra scheduled runs
    const nearMinute = Math.ceil((Date.now() + 20000) / 60000) * 60000
    const timezone = 'Asia/Shanghai'
    const hhmm = new Intl.DateTimeFormat('en-GB', {
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
      timeZone: timezone
    }).format(nearMinute)
    await app.page.evaluate(
      async ({ taskId, time, tz }) => {
        const saved = await window.deepchat.invoke('analysis.checks.save', {
          taskId,
          schedule: { time, timezone: tz, enabled: true, notifyOnFailure: false }
        })
        if (!saved.ok) throw new Error(saved.error)
        const paused = await window.deepchat.invoke('analysis.checks.toggle', {
          taskId,
          enabled: false
        })
        if (!paused.ok) throw new Error(paused.error)
      },
      { taskId: created.taskA, time: hhmm, tz: timezone }
    )

    // Verify dashboard stats and isolated per-task history inspection
    await settings.getByTestId('dashboard-header').getByRole('button').click()
    await expect(settings.getByTestId('analysis-checks-total')).toContainText('2')
    await expect(settings.getByTestId('analysis-checks-completed')).toContainText('1')
    await expect(settings.getByTestId('analysis-checks-failed')).toContainText('1')
    await expect(settings.getByTestId('analysis-checks-cancelled')).toContainText('0')
    await expect(settings.getByTestId('analysis-checks-scheduled-badge')).toContainText('0')

    const rowA = settings.locator(
      `[data-testid="analysis-checks-task-row"][data-task-id="${created.taskA}"]`
    )
    const rowB = settings.locator(
      `[data-testid="analysis-checks-task-row"][data-task-id="${created.taskB}"]`
    )
    await expect(rowA).toContainText('统计任务A')
    await expect(rowB).toContainText('统计任务B')

    await rowA.getByTestId('analysis-checks-inspect').click()
    const historyPanel = settings.getByTestId('analysis-checks-history-panel')
    await expect(historyPanel).toHaveAttribute('data-task-id', created.taskA)
    await expect(historyPanel.getByTestId('analysis-checks-history-item')).toHaveCount(1)
    await expect(historyPanel.getByTestId('analysis-checks-history-item').first()).toHaveAttribute(
      'data-status',
      'completed'
    )

    await rowB.getByTestId('analysis-checks-inspect').click()
    await expect(historyPanel).toHaveAttribute('data-task-id', created.taskB)
    await expect(historyPanel.getByTestId('analysis-checks-history-item')).toHaveCount(1)
    await expect(historyPanel.getByTestId('analysis-checks-history-item').first()).toHaveAttribute(
      'data-status',
      'failed'
    )
    await expect(historyPanel).toContainText('门店库存B.csv')

    // 5. Restart app and verify persisted stats consistency + no extra run while paused
    expect(await app.close()).toBe('graceful')
    app = await launchApp()
    await waitForAppReady(app.page)

    const waitMs = Math.max(0, nearMinute + 3000 - Date.now())
    if (waitMs > 0 && waitMs <= 35000) {
      await app.page.waitForTimeout(waitMs)
    }

    settings = await openDashboard()
    await expect(settings.getByTestId('analysis-checks-total')).toContainText('2')
    await expect(settings.getByTestId('analysis-checks-completed')).toContainText('1')
    await expect(settings.getByTestId('analysis-checks-failed')).toContainText('1')
    await expect(settings.getByTestId('analysis-checks-cancelled')).toContainText('0')
    await expect(settings.getByTestId('analysis-checks-scheduled-badge')).toContainText('0')

    const restartedRowB = settings.locator(
      `[data-testid="analysis-checks-task-row"][data-task-id="${created.taskB}"]`
    )
    await restartedRowB.getByTestId('analysis-checks-inspect').click()
    await expect(settings.getByTestId('analysis-checks-history-panel')).toHaveAttribute(
      'data-task-id',
      created.taskB
    )
    await expect(settings.getByTestId('analysis-checks-history-panel')).toContainText(
      '门店库存B.csv'
    )
  } finally {
    await app.close()
  }
})
