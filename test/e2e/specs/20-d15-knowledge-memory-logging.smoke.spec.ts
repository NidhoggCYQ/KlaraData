import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test, expect } from '../fixtures/electronApp'
import { openSettings, openSettingsTab } from '../helpers/settings'
import { waitForAppReady } from '../helpers/wait'

test('D15-2 verifies material search and deletion sync, memory scope isolation, privacy log audit, and failure notification @smoke', async ({
  launchApp
}, info) => {
  test.setTimeout(240000)
  const csvPath = info.outputPath('门店销售核查.csv')
  const mdPath = info.outputPath('华东口径说明.md')
  const pdfPath = info.outputPath('上期门店汇总.pdf')
  const csvOriginal = '区域,销售额\n华东,360\n华南,240\n'
  const mdContent = '# 华东口径说明\n门店实收销售额采用剔除退货口径统计。\n'
  const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii')

  await Promise.all([
    writeFile(csvPath, csvOriginal, 'utf8'),
    writeFile(mdPath, mdContent, 'utf8'),
    writeFile(pdfPath, pdfBytes)
  ])

  let app = await launchApp()
  const ui = (id: string) => app.page.getByTestId(id)

  async function selectFiles(files: string[]) {
    await app.electronApp.evaluate(({ dialog }, filePaths) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths })
    }, files)
  }

  try {
    await waitForAppReady(app.page)
    await app.electronApp.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((window) => window.webContents.getURL().includes('/renderer/'))
        ?.setSize(1380, 930)
    })

    // 1. 创建任务 A 与任务 B，验证任务资料检索、跨任务隔离与删除后检索同步
    await ui('sidebar-analysis-button').click()
    await ui('analysis-new-task').click()
    const createdTasks = await app.page.evaluate(async () => {
      const list = await window.deepchat.invoke('analysis.tasks.list', {})
      if (!list.ok || !list.data.length) throw new Error('Missing initial analysis task')
      const taskA = list.data[0].id
      const createdB = await window.deepchat.invoke('analysis.tasks.create', {
        title: '隔离任务B'
      })
      if (!createdB.ok) throw new Error(createdB.error)
      return { taskA, taskB: createdB.data.id }
    })

    // 给任务 A 绑定 CSV 来源并导入 Markdown 与 PDF 资料
    await selectFiles([csvPath])
    await app.page.evaluate(async (taskId) => {
      const picked = await window.deepchat.invoke('analysis.sources.pick', { taskId })
      if (!picked.ok) throw new Error(picked.error)
    }, createdTasks.taskA)

    await ui('analysis-tab-files').click()
    await selectFiles([mdPath, pdfPath])
    await ui('material-add').click()
    await expect(ui('analysis-materials')).toContainText('华东口径说明.md')
    await expect(ui('analysis-materials')).toContainText('上期门店汇总.pdf')

    const taskAMaterials = await app.page.evaluate(async (taskId) => {
      const task = await window.deepchat.invoke('analysis.tasks.get', { taskId })
      if (!task.ok) throw new Error(task.error)
      return task.data.materials ?? []
    }, createdTasks.taskA)
    const mdMaterial = taskAMaterials.find((item) => item.kind === 'md')!
    expect(mdMaterial).toBeTruthy()

    // 任务 A 内检索：多词命中正文与文件名，且提示 PDF 仅按名称匹配
    await ui('material-search-input').fill('华东 退货')
    await ui('material-search-submit').click()
    await expect(ui('material-search-hit-' + mdMaterial.id)).toBeVisible()
    await expect(ui('material-search-snippet-' + mdMaterial.id)).toContainText('剔除退货口径')
    await expect(ui('material-search-pdf-note')).toBeVisible()

    // 点击命中项可直接打开预览
    await ui('material-search-open-' + mdMaterial.id).click()
    await expect(ui('material-text')).toContainText('剔除退货口径')

    // 任务 B 隔离验证：无法搜到任务 A 的资料
    const taskBSearch = await app.page.evaluate(async (taskId) => {
      const res = await window.deepchat.invoke('analysis.materials.search', {
        taskId,
        query: '退货'
      })
      if (!res.ok) throw new Error(res.error)
      return res.data
    }, createdTasks.taskB)
    expect(taskBSearch.matches).toEqual([])
    expect(taskBSearch.searchedCount).toBe(0)

    // 删除任务 A 的 Markdown 资料，验证检索结果、预览与成果中心同步移除
    await ui('material-remove-' + mdMaterial.id).click()
    await ui('material-confirm-remove').click()
    await expect(ui('material-row-' + mdMaterial.id)).toBeHidden()
    await expect(ui('material-search-hit-' + mdMaterial.id)).toBeHidden()
    await expect(ui('material-search-empty')).toBeVisible()
    await expect(ui('material-preview')).toBeHidden()

    const artifactsAfterRemove = await app.page.evaluate(async () => {
      const res = await window.deepchat.invoke('analysis.artifacts.list', {
        query: '华东口径说明',
        purpose: 'material',
        offset: 0
      })
      if (!res.ok) throw new Error(res.error)
      return res.data.items
    })
    expect(artifactsAfterRemove).toEqual([])

    // 2. 长期记忆权限门控、scope 隔离与删除后检索同步
    const memoryCheck = await app.page.evaluate(async () => {
      const agentId = 'deepchat'
      const initialStatus = await window.deepchat.invoke('memory.getStatus', { agentId })
      let blockedWhenDisabled = false
      if (!initialStatus.enabled) {
        const blocked = await window.deepchat.invoke('memory.add', {
          agentId,
          content: '关闭记忆时不应写入的测试记录',
          kind: 'semantic',
          category: 'project_fact',
          scope: { type: 'project', id: 'workspace-alpha' }
        })
        blockedWhenDisabled = blocked.result.action === 'noop'
        await window.deepchat.invoke('config.updateDeepChatAgent', {
          agentId,
          updates: {
            config: {
              memoryEnabled: true
            }
          }
        })
      }

      const addedA = await window.deepchat.invoke('memory.add', {
        agentId,
        content: '华东直营门店按剔除退货后的实收口径汇总',
        kind: 'semantic',
        category: 'project_fact',
        scope: { type: 'project', id: 'workspace-alpha' }
      })
      const addedB = await window.deepchat.invoke('memory.add', {
        agentId,
        content: '华南加盟门店按出库结算金额口径汇总',
        kind: 'semantic',
        category: 'project_fact',
        scope: { type: 'project', id: 'workspace-beta' }
      })

      const searchAlpha = await window.deepchat.invoke('memory.search', {
        agentId,
        query: '直营门店 退货',
        scopeContext: { projectId: 'workspace-alpha' }
      })
      const searchBeta = await window.deepchat.invoke('memory.search', {
        agentId,
        query: '直营门店 退货',
        scopeContext: { projectId: 'workspace-beta' }
      })

      const memoryIdA = 'memoryId' in addedA.result ? addedA.result.memoryId : null
      if (!memoryIdA) {
        throw new Error(
          'Expected memory.add to create memory in workspace-alpha: ' +
            JSON.stringify(addedA.result)
        )
      }
      await window.deepchat.invoke('memory.delete', { agentId, memoryId: memoryIdA })

      const searchAlphaAfterDelete = await window.deepchat.invoke('memory.search', {
        agentId,
        query: '直营门店 退货',
        scopeContext: { projectId: 'workspace-alpha' }
      })

      return {
        initiallyEnabled: initialStatus.enabled,
        blockedWhenDisabled,
        addedA: addedA.result.action,
        addedB: addedB.result.action,
        alphaHitIds: searchAlpha.results.map((item) => item.id),
        betaHitIds: searchBeta.results.map((item) => item.id),
        alphaAfterDeleteIds: searchAlphaAfterDelete.results.map((item) => item.id),
        memoryIdA
      }
    })
    if (!memoryCheck.initiallyEnabled) {
      expect(memoryCheck.blockedWhenDisabled).toBe(true)
    }
    expect(memoryCheck.addedA).toBe('created')
    expect(memoryCheck.addedB).toBe('created')
    expect(memoryCheck.alphaHitIds).toContain(memoryCheck.memoryIdA)
    expect(memoryCheck.betaHitIds).not.toContain(memoryCheck.memoryIdA)
    expect(memoryCheck.alphaAfterDeleteIds).not.toContain(memoryCheck.memoryIdA)

    // 3. 设置页通用日志区：本机隔离目录与隐私脱敏核查
    const logsDir = path.join(app.userDataDir, 'logs')
    const mainLogPath = path.join(logsDir, 'main.jsonl')
    await mkdir(logsDir, { recursive: true })
    const validRecord = JSON.stringify({
      v: 1,
      ts: new Date().toISOString(),
      seq: 1,
      level: 'info',
      event: 'app.startup.started',
      process: 'main',
      processInstanceId: 'e2e-d15-2-instance',
      appVersion: '0.1.0-beta.1',
      context: {
        startupRunId: 'startup-e2e',
        argumentCount: 1,
        deepLinkPresent: false
      }
    })
    await writeFile(mainLogPath, `${validRecord}\n`, 'utf8')

    const settings = await openSettings(app)
    await openSettingsTab(settings, 'settings-tab-general', 'settings-common')
    await expect(settings.getByTestId('logging-diagnostics-card')).toBeVisible({ timeout: 30_000 })
    await expect(settings.getByTestId('logging-audit-status')).toHaveAttribute(
      'data-status',
      'clean'
    )
    await expect(settings.getByTestId('logging-userdata-dir')).toContainText(app.userDataDir)
    await expect(settings.getByTestId('logging-logs-dir')).toContainText(logsDir)

    const fakeSecret = 'sk-live-e2esecrettoken987654321'
    await writeFile(
      mainLogPath,
      `${validRecord}\n{"v":1,"event":"bad","authorization":"Bearer ${fakeSecret}"}\n`,
      'utf8'
    )
    await settings.getByTestId('logging-refresh-diagnostics').click()
    await expect(settings.getByTestId('logging-audit-status')).toHaveAttribute(
      'data-status',
      'attention'
    )
    const cardText = await settings.getByTestId('logging-diagnostics-card').textContent()
    expect(cardText).not.toContain(fakeSecret)

    // 恢复干净日志后再次刷新应回到 clean
    await writeFile(mainLogPath, `${validRecord}\n`, 'utf8')
    await settings.getByTestId('logging-refresh-diagnostics').click()
    await expect(settings.getByTestId('logging-audit-status')).toHaveAttribute(
      'data-status',
      'clean'
    )

    // 4. Windows 核查失败通知联验 + 应用重启后一致性验证
    await app.page.evaluate(async (taskId) => {
      const saved = await window.deepchat.invoke('analysis.checks.save', {
        taskId,
        schedule: {
          time: '08:30',
          timezone: 'Asia/Shanghai',
          enabled: true,
          notifyOnFailure: true
        }
      })
      if (!saved.ok) throw new Error(saved.error)
    }, createdTasks.taskA)

    await app.electronApp.evaluate(({ Notification }) => {
      const records: Array<{ title: string; body: string; shown: boolean }> = []
      ;(globalThis as Record<string, unknown>).__semapathNotificationAudit = records
      const originalShow = Notification.prototype.show
      Notification.prototype.show = function patchedShow(this: Electron.Notification) {
        records.push({
          title: this.title,
          body: this.body,
          shown: true
        })
        return originalShow.call(this)
      }
    })

    await writeFile(csvPath, csvOriginal.replace('360', '361'), 'utf8')
    const failedRun = await app.page.evaluate(async (taskId) => {
      const ran = await window.deepchat.invoke('analysis.checks.run', { taskId })
      if (!ran.ok) throw new Error(ran.error)
      return ran.data.runs[0]
    }, createdTasks.taskA)
    expect(failedRun.status).toBe('failed')

    await expect
      .poll(
        async () =>
          app.electronApp.evaluate(
            () =>
              ((globalThis as Record<string, unknown>).__semapathNotificationAudit as Array<{
                title: string
                body: string
                shown: boolean
              }>) ?? []
          ),
        { timeout: 10_000 }
      )
      .toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            shown: true,
            title: expect.stringContaining('SemaPath')
          })
        ])
      )

    // 5. 优雅关闭并重启应用：验证删除后的资料/记忆不再恢复，定时计划跨重启保留
    expect(await app.close()).toBe('graceful')
    app = await launchApp()
    await waitForAppReady(app.page)

    const restartedState = await app.page.evaluate(
      async ({ taskId, deletedMaterialId, deletedMemoryId }) => {
        const searchMaterial = await window.deepchat.invoke('analysis.materials.search', {
          taskId,
          query: '退货'
        })
        const task = await window.deepchat.invoke('analysis.tasks.get', { taskId })
        const checkStatus = await window.deepchat.invoke('analysis.checks.status', { taskId })
        const memoryAfterRestart = await window.deepchat.invoke('memory.search', {
          agentId: 'deepchat',
          query: '直营门店 退货',
          scopeContext: { projectId: 'workspace-alpha' }
        })
        if (!searchMaterial.ok || !task.ok || !checkStatus.ok) {
          throw new Error('Failed to read restarted state')
        }
        return {
          materialSearchMatches: searchMaterial.data.matches,
          stillHasDeletedMaterial:
            task.data.materials?.some((item) => item.id === deletedMaterialId) ?? false,
          schedule: checkStatus.data.schedule,
          memoryHasDeleted: memoryAfterRestart.results.some((item) => item.id === deletedMemoryId)
        }
      },
      {
        taskId: createdTasks.taskA,
        deletedMaterialId: mdMaterial.id,
        deletedMemoryId: memoryCheck.memoryIdA
      }
    )

    expect(restartedState.materialSearchMatches).toEqual([])
    expect(restartedState.stillHasDeletedMaterial).toBe(false)
    expect(restartedState.memoryHasDeleted).toBe(false)
    expect(restartedState.schedule).toMatchObject({
      time: '08:30',
      timezone: 'Asia/Shanghai',
      enabled: true,
      notifyOnFailure: true
    })
  } finally {
    await app.close()
  }
})
