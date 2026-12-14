import { test, expect } from '@playwright/test';

test.use({ locale:'ru-RU' });

test('demo schedules locally and resets on mobile', async ({page}) => {
  await page.setViewportSize({width:375,height:844});
  const writes:string[] = [];
  await page.route('**/api/**', route => {
    if (route.request().method() !== 'GET') writes.push(route.request().url());
    return route.fulfill({ json:null });
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme','midnight');
  const demo = page.locator('.q-demo');
  await demo.getByRole('button',{name:'Дом у фьорда'}).click();
  await demo.getByRole('combobox').selectOption('1');
  await demo.getByRole('button',{name:'20:00'}).click();
  await demo.getByRole('button',{name:'+ В план'}).click();
  await expect(demo.getByRole('status')).toContainText('Дом у фьорда · YouTube Shorts · 20:00');
  await demo.getByRole('button',{name:'+ В план'}).click();
  await demo.getByRole('button',{name:'+ В план'}).click();
  await demo.getByRole('button',{name:'Начать заново'}).click();
  await expect(demo.locator('.q-slots img')).toHaveCount(0);
  expect(writes).toEqual([]);
});

test('API access resumes after the ltID dashboard redirect',async ({page})=>{
  let signedIn=false;
  await page.route('**/api/**',route=>{
    const path=new URL(route.request().url()).pathname;
    if(path==='/api/auth/me')return route.fulfill({json:signedIn?{id:'sample',email:'demo@example.org',email_verified:true}:null});
    if(path==='/api/auth/methods')return route.fulfill({json:{ltid:true}});
    return route.fulfill({status:503,json:{}});
  });
  await page.goto('/api-access');
  await expect(page).toHaveURL(/\/login$/);
  signedIn=true;
  await page.goto('/dashboard');
  await expect(page).toHaveURL(/\/api-access$/);
  await expect(page.getByRole('heading',{name:'Доступ к API'})).toBeVisible();
});
