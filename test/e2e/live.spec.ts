// Runs real assistant turns through the installed Claude Code and Codex CLIs.
// Costs a little usage, so it only runs with TEXPANE_LIVE=1:
//   npm run build && set TEXPANE_LIVE=1 && npx playwright test live
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _electron as electron, expect, test, type ElectronApplication, type Page } from '@playwright/test';

test.skip(!process.env.TEXPANE_LIVE, 'set TEXPANE_LIVE=1 to run real assistant turns');
test.describe.configure({ mode: 'serial', timeout: 300_000 });

const repo = path.resolve(__dirname, '../..');
let app: ElectronApplication;
let page: Page;
let work: string;
let resume: string;

const QUESTION = 'What name is at the top of this resume? Answer with the name only.';

async function waitForReply(): Promise<string> {
  await expect(page.locator('.working')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.working')).toHaveCount(0, { timeout: 240_000 });
  return (await page.locator('.msg-assistant').last().innerText()).trim();
}

async function ask(provider: 'Claude' | 'Codex', mode: 'Edit' | 'Ask', message: string): Promise<string> {
  await page.locator('.chat-head .tab', { hasText: provider }).click();
  await page.locator('.chat-sub .seg button', { hasText: mode }).click();
  await page.locator('.composer textarea').fill(message);
  await page.locator('.composer textarea').press('Enter');
  return waitForReply();
}

test.beforeAll(async () => {
  work = fs.mkdtempSync(path.join(os.tmpdir(), 'texpane-live-'));
  const folder = path.join(work, 'resume');
  fs.mkdirSync(folder);
  resume = path.join(folder, 'resume.tex');
  fs.copyFileSync(path.join(repo, 'src/main/templates/classic.tex'), resume);
  const userData = path.join(work, 'userdata');
  fs.mkdirSync(userData);
  // A small model keeps the run cheap.
  fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({ models: { claude: 'haiku', codex: '' } }));
  app = await electron.launch({
    args: [repo],
    cwd: repo,
    env: { ...process.env, TEXPANE_OPEN: folder, TEXPANE_DATA_DIR: path.join(work, 'data'), TEXPANE_USER_DATA: userData },
  });
  page = await app.firstWindow();
  await page.setViewportSize({ width: 1500, height: 900 });
  await expect(page.getByText(/\b1 page\b/).first()).toBeVisible({ timeout: 60_000 });
});

test.afterAll(async () => {
  await app?.close();
  fs.rmSync(work, { recursive: true, force: true });
});

test('Claude answers in Ask mode', async () => {
  expect(await ask('Claude', 'Ask', QUESTION)).toContain('Alex Morgan');
});

test('Codex answers in Ask mode', async () => {
  expect(await ask('Codex', 'Ask', QUESTION)).toContain('Alex Morgan');
});

test('Claude fixes a compile error in Edit mode and Undo restores it', async () => {
  const original = fs.readFileSync(resume, 'utf8');
  fs.writeFileSync(resume, original.replace('\\begin{document}', '\\begin{document}\n\\badcommandxyz'));
  await expect(page.getByText(/Undefined control sequence/).first()).toBeVisible({ timeout: 60_000 });

  await page.locator('.chat-head .tab', { hasText: 'Claude' }).click();
  await page.locator('.chat-sub .seg button', { hasText: 'Edit' }).click();
  await page.locator('.chips .chip', { hasText: 'Fix errors' }).click();
  await waitForReply();

  expect(fs.readFileSync(resume, 'utf8')).not.toContain('\\badcommandxyz');
  await expect(page.locator('.changed').last()).toContainText('resume.tex');
  await expect(page.getByText(/\b1 page\b/).first()).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(repo, 'docs/screenshot.png') });

  await page.locator('.changed').last().getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => fs.readFileSync(resume, 'utf8'), { timeout: 15_000 }).toContain('\\badcommandxyz');
});
