import path from 'node:path'
import { test, expect } from '../fixtures/electronApp'
import { waitForAppReady } from '../helpers/wait'
import { openSettings, openSettingsTab } from '../helpers/settings'

test('replica launches with isolated identity and storage @smoke', async ({ app }, testInfo) => {
  await waitForAppReady(app.page)
  const identity = await app.electronApp.evaluate(({ app }) => ({
    name: app.getName(),
    userData: app.getPath('userData'),
    chromium: app.getPath('sessionData'),
    version: app.getVersion(),
    commandSearchPath: process.env.PATH,
    home: process.env.SEMAPATH_REPLICA_HOME
  }))
  expect(identity.name).toBe('KlaraData')
  expect(identity.version).toBe('0.1.0-beta.1')
  expect(identity.commandSearchPath?.split(path.delimiter)).toContain(
    path.join(app.userDataDir, 'bin')
  )
  expect(identity.userData).toBe(app.userDataDir)
  expect(identity.chromium).toBe(path.join(app.userDataDir, 'chromium'))
  expect(identity.home).toBe(path.join(app.userDataDir, 'replica-home'))
  await expect(app.page.getByTestId('app-main')).toBeVisible()
  await expect(app.page.getByTestId('analysis-workbench')).toBeVisible()
  await expect(app.page.getByTestId('window-sidebar')).toBeVisible()
  await app.page.screenshot({ path: testInfo.outputPath('replica-launch.png'), fullPage: true })
  expect(await app.close()).toBe('graceful')
})

test('keeps one task sidebar and restores the selected workbench view @smoke', async ({
  launchApp
}, testInfo) => {
  let app = await launchApp()
  const workbench = () => app.page.getByTestId('analysis-workbench')
  async function setWindowSize(width: number, height: number) {
    await app.electronApp.evaluate(
      ({ BrowserWindow }, target) => {
        const window = BrowserWindow.getAllWindows().find(
          (candidate) => candidate.webContents.getURL() === target.url
        )
        if (!window) throw new Error('Main workbench window is missing')
        window.setSize(target.width, target.height)
      },
      { url: app.page.url(), width, height }
    )
    await expect.poll(() => app.page.evaluate(() => innerWidth)).toBeLessThanOrEqual(width)
    await expect(workbench().getByTestId('app-settings-button')).toBeInViewport()
    await expect
      .poll(() =>
        workbench()
          .locator('main')
          .evaluate((panel) => panel.scrollWidth <= panel.clientWidth + 1)
      )
      .toBe(true)
  }

  await waitForAppReady(app.page)
  await expect(app.page.getByTestId('window-sidebar')).toHaveCount(1)
  await expect(workbench().getByTestId('window-sidebar')).toBeVisible()
  await expect(workbench().getByTestId('getting-started-page')).toBeVisible()
  await app.page.evaluate(() => window.deepchat.invoke('config.setTheme', { theme: 'light' }))
  await expect(app.page.locator('html')).toHaveClass(/\blight\b/)
  await setWindowSize(1440, 960)
  await app.page.screenshot({ path: testInfo.outputPath('workbench-guide-light-1440.png') })

  await workbench().getByTestId('guide-action-manual').click()
  await expect(workbench().getByTestId('analysis-mode-manual')).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect(workbench().getByTestId('analysis-add-files')).toBeVisible()
  const search = workbench().getByTestId('workspace-search')
  const selected = workbench()
    .getByTestId(/^workspace-task-/)
    .first()
  await expect(selected).toHaveAttribute('aria-current', 'page')
  const title = await selected.locator('span[title]').getAttribute('title')
  if (!title) throw new Error('Task title was not displayed')
  await search.fill('no-matching-workbench-task')
  await expect(workbench().getByTestId(/^workspace-task-/)).toHaveCount(0)
  await search.fill(title)
  await expect(selected).toBeVisible()
  await search.clear()

  const sidebarToggle = workbench().getByTestId('window-sidebar-toggle')
  await sidebarToggle.press('Enter')
  await expect(sidebarToggle).toHaveAttribute('aria-expanded', 'false')
  await expect(search).toBeHidden()
  await sidebarToggle.press('Enter')
  await expect(search).toBeVisible()

  const initialFontSize = await workbench().evaluate((element) =>
    parseFloat(getComputedStyle(element).fontSize)
  )
  const settings = await openSettings(app)
  await openSettingsTab(settings, 'settings-tab-appearance', 'settings-display')
  await settings.locator('[data-testid="theme-toggle"][data-theme-mode="dark"]').click()
  await expect(app.page.locator('html')).toHaveClass(/\bdark\b/)
  await settings.getByRole('button', { name: /^(大|Large)$/ }).click()
  await expect
    .poll(() => workbench().evaluate((element) => parseFloat(getComputedStyle(element).fontSize)))
    .toBeGreaterThan(initialFontSize)

  await setWindowSize(1280, 900)
  await app.page.screenshot({ path: testInfo.outputPath('workbench-dark-1280.png') })
  await setWindowSize(800, 640)
  await app.page.screenshot({ path: testInfo.outputPath('workbench-dark-800.png') })

  await openSettingsTab(settings, 'settings-tab-about', 'settings-about')
  await expect(
    settings.getByTestId('settings-about-page').getByRole('heading', {
      name: 'KlaraData'
    })
  ).toBeVisible()
  const appVersion = await app.electronApp.evaluate(({ app }) => app.getVersion())
  await expect(settings.getByTestId('replica-version')).toHaveText(`v${appVersion}`)

  await workbench().getByTestId('analysis-tab-files').click()
  await workbench().getByTestId('workbench-general-chat').click()
  await expect(app.page).toHaveURL(/#\/chat$/)
  await expect(app.page.getByTestId('window-sidebar')).toHaveCount(1)
  await app.page.getByTestId('sidebar-analysis-button').click()
  await expect(workbench().getByRole('heading', { name: title, exact: true })).toBeVisible()
  await expect(workbench().getByTestId('analysis-tab-files')).toHaveAttribute(
    'aria-pressed',
    'true'
  )

  await app.close()
  app = await launchApp()
  await waitForAppReady(app.page)
  await expect(app.page.locator('html')).toHaveClass(/\bdark\b/)
  await expect(workbench().getByRole('heading', { name: title, exact: true })).toBeVisible()
  await expect(workbench().getByTestId('analysis-tab-files')).toHaveAttribute(
    'aria-pressed',
    'true'
  )
  await expect
    .poll(() => workbench().evaluate((element) => parseFloat(getComputedStyle(element).fontSize)))
    .toBeGreaterThan(initialFontSize)
})
