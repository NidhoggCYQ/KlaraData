import { randomUUID } from 'node:crypto'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { expect, it } from 'vitest'
import { AnalysisMaterialStore, analysisMaterialPath } from '@/analysis/materialStore'

it('keeps a versioned task copy and rejects missing, changed and mislabelled files', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'semapath-material-test-'))
  const profile = path.join(base, 'profile')
  await mkdir(profile)
  const source = path.join(base, 'notes.md')
  const invalid = path.join(base, 'invalid.pdf')
  const task = randomUUID()
  const other = randomUUID()
  const original = '# 口径\n门店销售\n'
  try {
    const store = new AnalysisMaterialStore(profile)
    await writeFile(source, original)
    const prepared = await store.prepare(source)
    await store.store(task, prepared)
    await writeFile(source, '# 口径\n已经改动\n')
    expect((await store.preview(task, prepared.material)).text).toBe(original)
    await expect(store.read(other, prepared.material)).rejects.toThrow('MATERIAL_MISSING')
    const retained = analysisMaterialPath(profile, task, prepared.material.id)
    expect(await readFile(retained, 'utf8')).toBe(original)
    await writeFile(retained, original.replace('门店', '网店'))
    await expect(store.read(task, prepared.material)).rejects.toThrow('MATERIAL_CHANGED')
    await writeFile(invalid, 'This is not a PDF.')
    await expect(store.prepare(invalid)).rejects.toThrow('MATERIAL_FORMAT')
    await store.discard(task, prepared.material.id)
    await expect(store.read(task, prepared.material)).rejects.toThrow('MATERIAL_MISSING')
  } finally {
    if (/^semapath-material-test-[A-Za-z0-9]+$/.test(path.relative(tmpdir(), base)))
      await rm(base, { recursive: true, force: true })
  }
})

it('searches task materials within task scope and drops hits immediately after removal or tampering', async () => {
  const base = await mkdtemp(path.join(tmpdir(), 'semapath-material-search-'))
  const profile = path.join(base, 'profile')
  await mkdir(profile)
  const mdSource = path.join(base, '华东口径说明.md')
  const txtSource = path.join(base, '促销活动记录.txt')
  const pdfSource = path.join(base, '上期门店汇总.pdf')
  const taskA = randomUUID()
  const taskB = randomUUID()
  const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF\n', 'ascii')
  try {
    const store = new AnalysisMaterialStore(profile)
    await writeFile(mdSource, '# 华东口径\n门店实收销售额按剔除退货口径统计。\n', 'utf8')
    await writeFile(txtSource, '华南门店国庆促销方案，含会员满减活动。\n', 'utf8')
    await writeFile(pdfSource, pdfBytes)

    const mdEntry = await store.prepare(mdSource)
    const txtEntry = await store.prepare(txtSource)
    const pdfEntry = await store.prepare(pdfSource)
    await store.store(taskA, mdEntry)
    await store.store(taskA, txtEntry)
    await store.store(taskA, pdfEntry)

    const taskAMaterials = [mdEntry.material, txtEntry.material, pdfEntry.material]

    // 1. 多词 AND 跨文件名与正文命中，并准确区分 PDF 未命中计数
    const combined = await store.search(taskA, taskAMaterials, '华东 退货')
    expect(combined.searchedCount).toBe(3)
    expect(combined.skippedPdfCount).toBe(1)
    expect(combined.skippedUnreadableCount).toBe(0)
    expect(combined.matches).toHaveLength(1)
    expect(combined.matches[0]).toMatchObject({
      material: mdEntry.material,
      matchedIn: 'both',
      matchCount: 3
    })
    expect(combined.matches[0].snippet).toContain('剔除退货口径')

    // 2. PDF 支持按文件名检索，但不伪造正文摘要
    const byPdfName = await store.search(taskA, taskAMaterials, '门店')
    expect(byPdfName.matches.map((item) => item.material.id)).toContain(pdfEntry.material.id)
    const pdfMatch = byPdfName.matches.find((item) => item.material.id === pdfEntry.material.id)!
    expect(pdfMatch.matchedIn).toBe('name')
    expect(pdfMatch.snippet).toBeNull()

    // 3. 跨任务隔离：taskB 即使持有元数据也不能读取 taskA 托管副本
    const crossTask = await store.search(taskB, taskAMaterials, '退货')
    expect(crossTask.matches).toEqual([])
    expect(crossTask.skippedUnreadableCount).toBe(3)

    // 4. 删除资料后，列表与托管副本同步移除，检索立即不再命中
    await store.discard(taskA, mdEntry.material.id)
    const afterRemove = await store.search(
      taskA,
      taskAMaterials.filter((item) => item.id !== mdEntry.material.id),
      '退货'
    )
    expect(afterRemove.matches).toEqual([])
    expect(afterRemove.searchedCount).toBe(2)

    // 5. 托管文件被篡改时计入 skippedUnreadableCount，不返回假命中
    const txtStoredPath = analysisMaterialPath(profile, taskA, txtEntry.material.id)
    await writeFile(txtStoredPath, '华南门店国庆促销方案，含会员满减活动！\n', 'utf8')
    const afterTamper = await store.search(taskA, [txtEntry.material], '促销')
    expect(afterTamper.matches).toEqual([])
    expect(afterTamper.skippedUnreadableCount).toBe(1)
  } finally {
    if (/^semapath-material-search-[A-Za-z0-9]+$/.test(path.relative(tmpdir(), base)))
      await rm(base, { recursive: true, force: true })
  }
})
