import { test, expect } from '@playwright/test'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'

test('shows the original logo and smartphone artwork on sign-in and the header in the bill preview', async ({ page }) => {
  await page.goto('/')
  const logo = page.getByRole('img',{ name: 'Original red crowned VM logo' })
  await expect(logo).toBeVisible()
  await expect(logo).toHaveAttribute('src','/logo/vm-logo.png')
  await expect(page.getByText('Vedha Mobiles',{ exact: true })).toBeVisible()
  const phones = page.getByRole('img',{ name: 'Two bronze smartphones on a dark display stand' })
  await expect(phones).toBeVisible()
  await expect(phones).toHaveJSProperty('naturalWidth',1536)
  await expect(page.getByRole('img',{ name: 'Original Vedha Mobile Service bill header' })).toHaveCount(0)
  await expect(page.getByRole('link',{ name: 'Preview bill header', includeHidden: true })).toHaveCount(0)
  const logoFile = await page.request.get('/logo/vm-logo.png')
  expect(createHash('sha256').update(await logoFile.body()).digest('hex')).toBe('962c42b2a8799da44640b22e63ba3ff69ed1e70b008668baab1ecf69684d87db')
  await page.goto('/bill-preview')
  const header = page.getByRole('img',{ name: 'Original Vedha Mobile Service bill header' })
  await expect(header).toBeVisible()
  await expect(header).toHaveAttribute('src','/logo/header-a5.png')
  const headerFile = await page.request.get('/logo/header-a5.png')
  expect(createHash('sha256').update(await headerFile.body()).digest('hex')).toBe('fe7e2ad116b09cd1a8879f8195dd0dba7fb48b50b9e324159a85a4d6f17a2d7f')
  expect(await header.evaluate((image: HTMLImageElement) => [image.naturalWidth,image.naturalHeight])).toEqual([1024,241])
  for (const size of ['58mm','80mm','A4','A5']) {
    await page.getByLabel('Paper size').selectOption(size)
    await expect(header).toHaveAttribute('src','/logo/header-a5.png')
    const print = (await page.pdf({ preferCSSPageSize: true })).toString('latin1')
    expect(print).toMatch(/\/Count 1\b/)
  }
  await page.emulateMedia({ media: 'print' })
  await expect(header).toBeVisible()
  await expect(page.getByRole('button',{ name: 'Print bill' })).toBeHidden()
  await expect(page.getByRole('link',{ name: 'Back to Vedha Mobiles' })).toBeHidden()
})

test('downloads a branded bill preview PDF', async ({ page }) => {
  await page.goto('/bill-preview')
  const download = page.waitForEvent('download')
  await page.getByRole('button',{ name: 'Download PDF' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('Vedha-PREVIEW.pdf')
  const contents = await readFile((await file.path())!, 'latin1')
  expect(contents).toMatch(/\/Subtype \/Image\s+\/Width 1024\s+\/Height 241/)
})

test('shows the login brand and the separate bill preview on mobile', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('.login-brand')).toHaveText('Vedha Mobiles')
  await expect(page.locator('.login-brand img')).toBeVisible()
  await expect(page.getByRole('img',{ name: 'Two bronze smartphones on a dark display stand' })).toBeVisible()
  await expect(page.getByRole('button',{ name: 'Sign in', exact: true })).toBeVisible()
  await expect(page.getByRole('link',{ name: 'Preview bill header', includeHidden: true })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
  await page.goto('/bill-preview')
  await page.getByLabel('Paper size').selectOption('58mm')
  await expect(page.locator('.invoice-thermal .bill-artwork')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390)
})

test('respects reduced motion and keeps password controls usable', async ({ page }) => {
  await page.goto('/')
  const artwork = page.locator('.login-visual-art')
  await expect(artwork).toHaveCSS('animation-name', 'login-art-reveal')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect(artwork).toHaveCSS('animation-name', 'none')

  const password = page.getByLabel('Password', { exact: true })
  await page.getByRole('button', { name: 'Show password' }).click()
  await expect(password).toHaveAttribute('type', 'text')
  await page.getByRole('button', { name: 'Hide password' }).click()
  await expect(password).toHaveAttribute('type', 'password')

  await page.getByRole('button', { name: 'Forgot password?' }).click()
  await expect(page.getByRole('heading', { name: 'Reset your password' })).toBeVisible()
  await expect(page.getByLabel('Email address')).toBeFocused()
  await page.getByRole('button', { name: 'Back to sign in' }).click()
  await expect(page.getByRole('heading', { name: 'Welcome back' })).toBeVisible()
})

