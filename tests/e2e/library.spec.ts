import { test, expect } from '@playwright/test';
import { pdfFixture } from '../fixture';

// UI-only mocked store. Real filesystem, native picker completion, binary
// roundtrip and corruption rejection are covered separately by native/Rust tests.
const mock = `
export const supported=true;
const initial={root:'/Users/test/iCloud Drive/Research',warnings:[],collections:[{id:'collection-1',revision:'c1',parents:[],updated:1,value:{name:'论文阅读',removed:false}}],items:[
{id:'item-1',revision:'v1',parents:[],updated:1,missing:false,size:12000,conflicts:0,value:{path:'论文.pdf',title:'学习与阅读',authors:'Ada',year:'2026',doi:'',tags:['研究'],collections:['collection-1'],notes:'一条可搜索的笔记',favorite:false,status:'unread',trashed:false,fileKey:'1:1'}},
{id:'item-2',revision:'v2',parents:[],updated:2,missing:false,size:22000,conflicts:0,value:{path:'Second.pdf',title:'A second document',authors:'Lin',year:'2025',doi:'',tags:['方法'],collections:[],notes:'',favorite:true,status:'done',trashed:false,fileKey:'1:2'}}]};
let data=JSON.parse(localStorage.getItem('library-test')||'null')||initial;
const clone=v=>JSON.parse(JSON.stringify(v)),persist=()=>localStorage.setItem('library-test',JSON.stringify(data));
export async function snapshot(scan){
  if (localStorage.getItem('icloud-pending')) return {...clone(data),pending:1,items:[{...clone(data.items[0]),cloudOnly:true}]};
  if (scan) localStorage.setItem('last-discovery',String(data.items.length));
  return clone(data)
}
export async function choose(){return true}
export async function save(id,revision,value){if(localStorage.getItem('library-save-failure'))throw Error('Disk unavailable');const r=data.items.find(i=>i.id===id);if(r.revision!==revision)throw Error('stale revision');r.parents=[r.revision];r.revision=crypto.randomUUID();r.updated=Date.now();r.value=clone(value);persist()}
export async function history(id){return [clone(data.items.find(i=>i.id===id))]}
export async function restore(){}
export async function collection(name,remove,parent=null){if(remove)data.collections.find(c=>c.id===remove).value.removed=true;else data.collections.push({id:crypto.randomUUID(),revision:'new',parents:[],updated:Date.now(),value:{name,removed:false,parent}});persist()}
export async function reveal(){}
export async function importPdf(){return {imported:0,duplicates:1}}
export async function importCurrent(){return {imported:0,duplicates:1}}
export async function importPackage(){return {imported:0,duplicates:2}}
export async function exportPackage(selected=[]){return '/Users/test/Exports/SmartReader-library-test'}
export async function relink(){return true}
export async function lookupMetadata(query){const calls=JSON.parse(localStorage.getItem('metadata-requests')||'[]');calls.push(query);localStorage.setItem('metadata-requests',JSON.stringify(calls));return[{title:query.title,authors:'Published Author',year:'2024',doi:'10.1234/published',source:'Crossref',url:'https://doi.org/10.1234/published',exact:true}]}
export async function open(id){const bytes=new Uint8Array(await (await fetch('/library-fixture.pdf')).arrayBuffer());return{key:'web:library-'+id,libraryId:id,name:id==='item-1'?'学习与阅读.pdf':'Second.pdf',size:bytes.length,read:async(start,end)=>bytes.slice(start,end),close(){}}}
`;
test.beforeEach(async ({ page }) => {
  await page.route('**/src/lib/library/store.ts*', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: mock }),
  );
  await page.route('**/library-fixture.pdf', (route) =>
    route.fulfill({ contentType: 'application/pdf', body: pdfFixture(2) }),
  );
  await page.goto('/');
  await expect(page.getByRole('region', { name: '文档库', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: '查看资料 学习与阅读', exact: true })).toBeVisible();
});

test('shows local documents while iCloud is pending, then discovers new items without losing selection', async ({
  page,
}) => {
  await page.evaluate(() => {
    localStorage.setItem('icloud-pending', '1');
    localStorage.removeItem('last-discovery');
  });
  await page.reload();
  await expect(page.locator('.sync-status')).toContainText('iCloud');
  await expect(page.getByRole('img', { name: '原件在 iCloud 中' })).toBeVisible();
  await expect(page.locator('.library-document')).toHaveCount(1);
  await page.locator('.library-document').click();
  await expect(page.getByLabel('文档作者', { exact: true })).toHaveValue('Ada');
  await expect(page.getByRole('button', { name: '导入', exact: true })).toBeDisabled();
  await page.evaluate(() => localStorage.removeItem('icloud-pending'));
  await expect(page.locator('.library-document')).toHaveCount(2);
  await expect(page.getByRole('img', { name: '原件在 iCloud 中' })).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('last-discovery'))).toBe('2');
  await expect(page.getByLabel('文档作者', { exact: true })).toHaveValue('Ada');
  await expect(page.getByRole('button', { name: '导入', exact: true })).toBeEnabled();
});

test('autosaves metadata before navigation, searches notes and preserves collections/tags across restart', async ({
  page,
}) => {
  await page.getByRole('button', { name: '查看资料 学习与阅读', exact: true }).click();
  await page.getByRole('textbox', { name: '文档标题', exact: true }).fill('我的研究资料');
  await page.getByRole('textbox', { name: '文档标签', exact: true }).fill('研究, 新标签, 研究');
  await page.getByRole('textbox', { name: '文档笔记', exact: true }).fill('需要保留的 Unicode 笔记 ✓');
  await page.getByRole('button', { name: '查看资料 A second document', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '未保存资料' })).toHaveCount(0);
  await page.reload();
  await page.getByRole('button', { name: '查看资料 我的研究资料', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '文档笔记', exact: true })).toHaveValue(
    '需要保留的 Unicode 笔记 ✓',
  );
  await expect(page.getByRole('textbox', { name: '文档标签', exact: true })).toHaveValue('研究, 新标签');
  await page.getByRole('textbox', { name: '搜索文档库' }).fill('Unicode');
  await expect(page.locator('.library-document')).toHaveCount(1);
  await page.getByRole('textbox', { name: '搜索文档库' }).fill('');
  await page.locator('.library-collections').getByRole('button', { name: '论文阅读 1', exact: true }).click();
  await expect(page.locator('.library-document')).toHaveCount(1);
  await page.getByRole('button', { name: '查看资料 我的研究资料', exact: true }).click();
  await page.screenshot({ path: test.info().outputPath('library-metadata.png') });
});

test('keeps trash reversible, supports bulk export, collection removal and original PDF reopen', async ({
  page,
}) => {
  await page.getByRole('button', { name: '查看资料 学习与阅读', exact: true }).click();
  await page.getByRole('button', { name: '移入库回收站', exact: true }).click();
  await page
    .getByRole('dialog', { name: '移入文档库回收站？' })
    .getByRole('button', { name: '确认', exact: true })
    .click();
  await expect(page.locator('.library-document')).toHaveCount(1);
  await page.locator('.library-nav-main').getByText('回收站', { exact: true }).click();
  await page.getByRole('button', { name: '查看资料 学习与阅读', exact: true }).click();
  await page.getByRole('button', { name: '从回收站恢复', exact: true }).click();
  await expect(page.locator('.library-document')).toHaveCount(0);
  await page.locator('.library-nav-main').getByText('全部文档', { exact: true }).click();
  await page.getByRole('checkbox', { name: '选择当前筛选的全部文档', exact: true }).check();
  await page.locator('.library-bulk').getByRole('button', { name: '导出所选…', exact: true }).click();
  await expect(page.locator('.library-feedback')).toContainText('已导出便携文档库');
  await page.getByRole('button', { name: '取消选择', exact: true }).click();
  await page.getByRole('button', { name: '移除文件夹 论文阅读', exact: true }).click();
  await page
    .getByRole('dialog', { name: '移除“论文阅读”？' })
    .getByRole('button', { name: '确认', exact: true })
    .click();
  await expect(page.locator('.library-document')).toHaveCount(2);
  await page.getByRole('button', { name: '查看资料 学习与阅读', exact: true }).click();
  await page.getByRole('button', { name: '打开阅读', exact: true }).click();
  await expect(page.locator('.library-page')).toBeHidden();
  await expect(page.locator('.textLayer').first()).toContainText('Quiet reading.');
});

test('autosaves on detail close and remains usable in narrow dark windows', async ({ page }) => {
  await page.setViewportSize({ width: 680, height: 760 });
  await page.evaluate(() => {
    document.documentElement.dataset.theme = 'dark';
  });
  await page.getByRole('button', { name: '查看资料 学习与阅读', exact: true }).click();
  await page.getByRole('textbox', { name: '文档标题', exact: true }).fill('自动保留');
  await page.getByRole('button', { name: '关闭文档资料', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '未保存资料' })).toHaveCount(0);
  await page.getByRole('button', { name: '查看资料 自动保留', exact: true }).click();
  await expect(page.getByRole('textbox', { name: '文档标题', exact: true })).toHaveValue('自动保留');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath('library-narrow-dark.png') });
});
test('recognizes local PDF metadata, requests consent and fills only absent bibliographic fields', async ({
  page,
}) => {
  await page.getByRole('button', { name: '查看资料 学习与阅读', exact: true }).click();
  await page.getByRole('button', { name: '仅本地', exact: true }).click();
  await expect(page.locator('.library-feedback').last()).toContainText('已识别 1 份');
  expect(await page.evaluate(() => localStorage.getItem('metadata-requests'))).toBeNull();
  await page.getByRole('button', { name: '检索元数据', exact: true }).click();
  const consent = page.getByRole('dialog', { name: '允许元数据检索', exact: true });
  await expect(consent).toBeVisible();
  await consent.getByRole('button', { name: '暂不联网', exact: true }).click();
  expect(await page.evaluate(() => localStorage.getItem('metadata-requests'))).toBeNull();
  await page.getByRole('button', { name: '检索元数据', exact: true }).click();
  await consent.getByRole('button', { name: '允许并继续', exact: true }).click();
  await expect(page.getByLabel('文档 DOI', { exact: true })).toHaveValue('10.1234/published');
  await expect(page.getByLabel('文档标题', { exact: true })).toHaveValue('学习与阅读');
  await expect(page.getByLabel('文档作者', { exact: true })).toHaveValue('Ada');
  await expect(page.getByLabel('文档年份', { exact: true })).toHaveValue('2026');
  const calls = await page.evaluate(() => JSON.parse(localStorage.getItem('metadata-requests')!));
  expect(calls).toHaveLength(1);
  expect(Object.keys(calls[0]).sort()).toEqual(['arxiv', 'doi', 'title']);
  expect(JSON.stringify(calls)).not.toContain('一条可搜索的笔记');
  await expect(page.getByRole('region', { name: '检索结果', exact: true })).toHaveCount(0);
  await expect(page.locator('.metadata-candidates article')).toHaveCount(1);
  await page.getByRole('button', { name: '采用此资料…', exact: true }).click();
  await expect(page.getByLabel('文档作者', { exact: true })).toHaveValue('Published Author');
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('library-test')!).items.find(
            (i: { id: string }) => i.id === 'item-1',
          ).value.authors,
      ),
    )
    .toBe('Published Author');
  await page.screenshot({ path: test.info().outputPath('metadata-retrieval.png') });
});
test('retains failed-save drafts and offers explicit recovery instead of silently navigating', async ({
  page,
}) => {
  await page.getByRole('button', { name: '查看资料 学习与阅读', exact: true }).click();
  await page.evaluate(() => localStorage.setItem('library-save-failure', '1'));
  await page.getByLabel('文档标题', { exact: true }).fill('不能丢失的草稿');
  await expect(page.getByRole('button', { name: '重试保存', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '查看资料 A second document', exact: true }).click();
  await expect(page.getByRole('dialog', { name: '未保存资料' })).toBeVisible();
  await page.getByRole('button', { name: '取消', exact: true }).click();
  await expect(page.getByLabel('文档标题', { exact: true })).toHaveValue('不能丢失的草稿');
  await page.evaluate(() => localStorage.removeItem('library-save-failure'));
  await page.getByRole('button', { name: '重试保存', exact: true }).click();
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          JSON.parse(localStorage.getItem('library-test')!).items.find(
            (i: { id: string }) => i.id === 'item-1',
          ).value.title,
      ),
    )
    .toBe('不能丢失的草稿');
});
test('Command-click extends and toggles the current selection', async ({ page }) => {
  const first = page.getByRole('button', { name: '查看资料 学习与阅读' });
  const other = page.getByRole('button', { name: '查看资料 A second document' });
  await first.click();
  await other.click({ modifiers: ['Meta'] });
  await expect(page.locator('.library-multiple li')).toHaveCount(2);
  await other.click({ modifiers: ['Meta'] });
  await expect(page.locator('tr.selected')).toHaveText(/学习与阅读/);
  await expect(page.getByLabel('文档作者', { exact: true })).toHaveValue('Ada');
});

test('supports Finder-like modifier selection, keyboard reading and retained library filters', async ({
  page,
}) => {
  await page.getByRole('button', { name: '查看资料 A second document', exact: true }).click();
  await page
    .getByRole('button', { name: '查看资料 学习与阅读', exact: true })
    .click({ modifiers: ['Shift'] });
  await expect(page.getByRole('complementary', { name: '批量文档操作' })).toBeVisible();
  await expect(page.locator('.library-bulk')).toContainText('已选 2 份');
  await page.screenshot({ path: test.info().outputPath('library-multiple-selection.png') });
  await page.getByRole('button', { name: '取消多选', exact: true }).click();
  await page.getByRole('textbox', { name: '搜索文档库' }).fill('学习');
  await page.getByRole('button', { name: '查看资料 学习与阅读', exact: true }).click();
  await page.keyboard.press('Enter');
  await expect(page.locator('.library-page')).toBeHidden();
  await expect(page.locator('.textLayer').first()).toContainText('Quiet reading.');
  await page.mouse.move(500, 3);
  await page.getByRole('button', { name: '文档库', exact: true }).click();
  await page.mouse.move(500, 400);
  await expect(page.getByRole('textbox', { name: '搜索文档库' })).toHaveValue('学习');
  await expect(page.locator('.library-document')).toHaveCount(1);
  await expect(page.getByLabel('文档作者', { exact: true })).toHaveValue('Ada');
  await page.locator('.library-content').click({ position: { x: 250, y: 450 } });
  await expect(page.locator('.workspace-chrome')).toHaveCSS('opacity', '1');
  await page.screenshot({ path: test.info().outputPath('library-workspace-light.png') });
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await expect(page.locator('html')).toHaveAttribute('data-window-active', 'false');
  expect(
    await page
      .locator('.library-page')
      .evaluate((el) => getComputedStyle(el).getPropertyValue('--workspace-selection').trim()),
  ).toBe('#77777d');
  await page.screenshot({ path: test.info().outputPath('library-inactive-selection.png') });
});

test('automatically recognizes scanned PDFs after one-time consent and remembers completed jobs', async ({
  page,
}) => {
  await page.getByRole('button', { name: '启用自动检索', exact: true }).click();
  await page
    .getByRole('dialog', { name: '允许元数据检索' })
    .getByRole('button', { name: '允许并继续', exact: true })
    .click();
  await expect(page.getByRole('status')).toContainText('已识别 2 份，补全 2 份资料', { timeout: 15000 });
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('metadata-requests')!))).toHaveLength(2);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('library-test')!));
  expect(stored.items.every((i: { value: { doi: string } }) => i.value.doi === '10.1234/published')).toBe(
    true,
  );
  expect(stored.items.find((i: { id: string }) => i.id === 'item-1').value.authors).toBe('Ada');
  await page.reload();
  await page.waitForTimeout(2300);
  expect(
    await page.evaluate(() => JSON.parse(localStorage.getItem('metadata-requests') || '[]').length),
  ).toBe(2);
  await page.evaluate(() => {
    const data = JSON.parse(localStorage.getItem('library-test')!);
    const i = structuredClone(data.items[0]);
    i.id = 'item-3';
    i.revision = 'new';
    i.value.path = 'Discovered.pdf';
    i.value.doi = '';
    i.value.title = 'New paper';
    data.items.push(i);
    localStorage.setItem('library-test', JSON.stringify(data));
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.getItem('metadata-requests') || '[]').length))
    .toBe(3);
});

test('creates application-only nested folders and files papers without moving their original paths', async ({
  page,
}) => {
  await page.getByRole('button', { name: '新建文件夹', exact: true }).click();
  await page.getByLabel('文件夹名称', { exact: true }).fill('研究计划');
  await page.getByRole('button', { name: '创建', exact: true }).click();
  const top = page.locator('.library-collections').getByRole('button', { name: '研究计划 0', exact: true });
  await top.click();
  await page.getByRole('button', { name: '新建文件夹', exact: true }).click();
  await page.getByLabel('文件夹名称', { exact: true }).fill('待读');
  await expect(page.getByLabel('上级文件夹', { exact: true })).not.toHaveValue('');
  await page.getByRole('button', { name: '创建', exact: true }).click();
  await page.locator('.library-nav-main').getByText('全部文档', { exact: true }).click();
  await page.getByLabel('选择 学习与阅读', { exact: true }).check();
  await page.getByLabel('添加到文件夹', { exact: true }).selectOption({ label: '　待读' });
  await expect
    .poll(() =>
      page.evaluate(() => {
        const data = JSON.parse(localStorage.getItem('library-test')!);
        const child = data.collections.find((c: { value: { name: string } }) => c.value.name === '待读');
        return data.items.find((i: { id: string }) => i.id === 'item-1').value.collections.includes(child.id);
      }),
    )
    .toBe(true);
  const data = await page.evaluate(() => JSON.parse(localStorage.getItem('library-test')!));
  expect(data.items.find((i: { id: string }) => i.id === 'item-1').value.path).toBe('论文.pdf');
  expect(
    data.collections.find((c: { value: { name: string } }) => c.value.name === '待读').value.parent,
  ).toBe(data.collections.find((c: { value: { name: string } }) => c.value.name === '研究计划').id);
  await page.screenshot({ path: test.info().outputPath('logical-folders.png') });
});
