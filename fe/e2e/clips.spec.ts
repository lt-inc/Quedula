import { expect, test, type Page } from '@playwright/test';

test.use({ locale: 'ru-RU' });

async function openClips(page: Page, ai = false) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  await page.route('**/api/**', route => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === 'POST') calls.push({ path, body: req.postDataJSON() });
    if (path === '/api/auth/me') return route.fulfill({ json: { id: 'tester', email: 'demo@example.org', email_verified: true } });
    if (path === '/api/videos') return route.fulfill({ json: [
      { id: 'v1', title: 'Source', duration_sec: 90 },
      { id: 'v2', title: 'Short', duration_sec: 4 },
      { id: 'v3', title: 'Long', duration_sec: 3601 },
    ] });
    if (path === '/api/editor/capabilities') return route.fulfill({ json: { clip_ai: ai } });
    if (path === '/api/editor/clips') return route.fulfill({ json: [
      { start: 5, end: 35, signal: 'audio' },
      { start: 42, end: 72, signal: 'motion' },
    ] });
    if (path === '/api/editor/jobs') return route.fulfill({ json: { id: 'job', status: 'done', output_video_id: 'output' } });
    return route.fulfill({ status: 204 });
  });
  await page.goto('/clips');
  await expect(page.getByRole('combobox')).toHaveValue('v1');
  return calls;
}

test('manual cuts use the playhead, validate bounds and export fill without analysis', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const calls = await openClips(page);
  await page.getByRole('button', { name: 'Вручную' }).click();
  const start = page.getByLabel('Начало, с');
  const end = page.getByLabel('Конец, с');
  const save = page.getByRole('button', { name: 'Создать клип' });
  await expect(page.locator('video')).toHaveCSS('object-fit', 'contain');
  await page.getByRole('slider').press('End');
  await page.getByRole('button', { name: 'Конец здесь' }).click();
  await expect(end).toHaveValue('90');
  await expect(start).toHaveValue('60');
  await page.getByRole('slider').press('ArrowLeft');
  await page.getByRole('button', { name: 'Начало здесь' }).click();
  await expect(start).toHaveValue('89');
  await start.fill('29');
  await expect(save).toBeDisabled();
  await start.fill('30');
  await end.fill('');
  await expect(save).toBeDisabled();
  await end.fill('91');
  await expect(save).toBeDisabled();
  await end.fill('90');
  await page.getByRole('button', { name: 'Заполнить' }).click();
  await expect(page.locator('video')).toHaveCSS('object-fit', 'cover');
  expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await save.click();
  await expect(page.getByRole('link', { name: 'Запланировать' })).toHaveAttribute('href', '/schedule?video=output');
  expect(calls).toEqual([{ path: '/api/editor/jobs', body: {
    video_id: 'v1', title: 'Clip 00:30 – 01:30',
    spec: { framing: 'fill', trim: { start: 30, end: 90 }, clip_frame: expect.stringMatching(/^iVBOR/) },
  } }]);
  await page.getByRole('combobox').selectOption('v2');
  await expect(end).toHaveValue('4');
  await page.getByRole('combobox').selectOption('v3');
  await expect(save).not.toBeVisible();
  await expect(page.locator('main').getByRole('alert')).toContainText('60 минут');
});

test('local subtitle search keeps cues private, including on export and switch to AI', async ({ page }) => {
  const calls = await openClips(page, true);
  await page.getByRole('button', { name: 'По субтитрам' }).click();
  const input = page.locator('input[accept=".srt,.vtt"]');
  const text = '1\n00:00:02,410 --> 00:00:05,100\nПочему это работает?\n\n2\n00:00:05,200 --> 00:00:13,010\nПотому что всё готово.';
  const find = page.getByRole('button', { name: 'Найти моменты' });
  await input.setInputFiles({ name: 'empty.srt', mimeType: 'text/plain', buffer: Buffer.from('not timed') });
  await find.click();
  await expect(page.locator('main').getByRole('alert')).toContainText('SRT');
  await input.setInputFiles({ name: 'private.srt', mimeType: 'text/plain', buffer: Buffer.from(text) });
  await find.click();
  await expect(page.getByText('Почему это работает? Потому что всё готово.')).toBeVisible();
  await expect(page.getByLabel('Заголовок на видео')).toHaveValue('');
  await page.getByRole('button', { name: 'Создать клип' }).click();
  await expect(page.getByRole('status')).toContainText('Клип готов');
  expect(calls).toEqual([{ path: '/api/editor/jobs', body: {
    video_id: 'v1', title: 'Clip 00:02 – 00:14',
    spec: { framing: 'fit', trim: { start: 2, end: 14 }, clip_frame: expect.stringMatching(/^iVBOR/) },
  } }]);
  await page.getByRole('button', { name: 'Субтитры с ИИ' }).click();
  await expect(input).toHaveValue('');
  await expect(page.getByRole('button', { name: 'Отправить субтитры' })).toBeDisabled();
});

test('auto preserves edits and titles when comparing different highlights', async ({ page }) => {
  const calls = await openClips(page);
  await expect(page.getByRole('button', { name: 'Субтитры с ИИ' })).not.toBeVisible();
  await page.getByRole('button', { name: 'Найти моменты' }).click();
  const headline = page.getByLabel('Заголовок на видео');
  await headline.fill('My first clip');
  await page.getByLabel('Начало, с').fill('6');
  await page.getByRole('button', { name: /Смена кадров/ }).click();
  await expect(headline).toHaveValue('');
  await page.getByRole('button', { name: /Акцент в звуке/ }).click();
  await expect(headline).toHaveValue('My first clip');
  await expect(page.getByLabel('Начало, с')).toHaveValue('6');
  expect(calls).toEqual([{ path: '/api/editor/clips', body: { video_id: 'v1', length: 30 } }]);
});
