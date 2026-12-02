import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

const repo = path.resolve(__dirname, '../..');
let app: ElectronApplication;
let page: Page;
let work: string;

test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'texpane-e2e-'));
  const folder = path.join(work, 'My Résumé');
  fs.mkdirSync(folder);
  fs.copyFileSync(path.join(repo, 'src/main/templates/classic.tex'), path.join(folder, 'resume.tex'));
  // TEXPANE_EXE=dist/win-unpacked/TexPane.exe runs the same checks against a packaged build.
  const exe = process.env.TEXPANE_EXE;
  app = await electron.launch({
    ...(exe ? { executablePath: path.resolve(repo, exe), args: [] } : { args: [repo] }),
    cwd: repo,
    env: {
      ...process.env,
      TEXPANE_OPEN: folder,
      TEXPANE_DATA_DIR: path.join(work, 'data'),
      TEXPANE_USER_DATA: path.join(work, 'userdata'),
    },
  });
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1500, height: 900 });
});

test.afterAll(async () => {
  await app?.close();
  fs.rmSync(work, { recursive: true, force: true });
});

test('opens the folder and shows the compiled resume', async () => {
  await expect(page.getByText('resume.tex').first()).toBeVisible();
  await expect(page.getByText(/\b1 page\b/).first()).toBeVisible();
  await expect(page.locator('canvas').first()).toBeVisible();
});

test('shows which assistants are installed', async () => {
  await expect(page.getByText('Claude').first()).toBeVisible();
  await expect(page.getByText('Codex').first()).toBeVisible();
});

test('screenshot', async () => {
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(repo, 'test-results/app.png') });
});

test('reports a compile error on the line that has it', async () => {
  const editor = page.locator('.cm-content');
  await editor.click();
  await page.keyboard.press('Control+Home');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('End');
  await page.keyboard.press('Enter');
  await page.keyboard.type('\\badcommand');
  await expect(page.getByText(/Undefined control sequence/).first()).toBeVisible();
});
