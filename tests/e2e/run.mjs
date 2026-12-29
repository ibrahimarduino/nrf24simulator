// Drives the built application like a user. Usage: npm run build:app && npm run test:e2e
import { _electron as electron } from 'playwright-core';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');
// The two groups share nothing, so they run side by side, each with its own profile.
const group = process.argv[2];
if (!group) {
  const codes = await Promise.all(['monitor', 'editor'].map((g) => new Promise((done) => {
    const c = spawn(process.execPath, [fileURLToPath(import.meta.url), g]);
    let out = ''; c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { out += d; });
    c.on('exit', (code) => { console.log(`[${g}]\n${out}`); done(code ?? 1); });
  })));
  process.exit(Math.max(...codes));
}
const dir = mkdtempSync(path.join(tmpdir(), 'nrf24-e2e-')), shots = path.join(root, 'test-results');
mkdirSync(shots, { recursive: true });
const problems = [];
const args = process.env.NRF24_E2E_EXE ? [] : [root];
async function launch() {
  const app = await electron.launch({ executablePath: process.env.NRF24_E2E_EXE, args, env: { ...process.env, NRF24_USER_DATA: path.join(dir, 'data') } });
  // Native dialogs would block the run; the unsaved-changes prompt is answered with "close".
  await app.evaluate(({ dialog }) => { dialog.showMessageBoxSync = () => 0; });
  const page = await app.firstWindow();
  page.setDefaultTimeout(10_000);
  page.on('console', (m) => { if (m.type() === 'error' || /Content Security Policy/i.test(m.text())) problems.push(m.text()); });
  page.on('pageerror', (e) => problems.push(e.message));
  await page.getByTestId('canvas').waitFor();
  return { app, page };
}
const deadline = setTimeout(() => { console.error('Timed out after 90 s'); app?.process().kill(); process.exit(1); }, 90_000);
let passed = 0;
const step = async (name, fn) => { try { await fn(); passed++; console.log(`  ok  ${name}`); } catch (e) { console.log(`FAIL  ${name}\n${e.message}`); await page?.screenshot({ path: path.join(shots, `failure-${group}.png`) }).catch(() => {}); throw e; } };
let app, page;
const closeModal = () => page.keyboard.press('Escape');
const tab = (id) => page.getByTestId(`panel-${id}`).click();
const saveTo = (file) => app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }); }, file);
const openFrom = (file) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [f] }); }, file);
const waitFile = async (f) => { for (let i = 0; i < 100; i++) { try { if (statSync(f).size) return; } catch { /* not yet */ } await page.waitForTimeout(100); } throw new Error(`No file: ${f}`); };
const discard = async () => { const c = page.getByTestId('confirm'); if (await c.isVisible().catch(() => false)) await c.click(); };
const loadScenario = async (id) => { await page.locator('header button').filter({ hasText: 'Scenarios' }).click(); await page.getByTestId(`scenario-${id}`).click(); await page.waitForTimeout(150); await discard(); await page.waitForTimeout(250); };

try {
  ({ app, page } = await launch());
  if (group === 'monitor') {
  await step('starts in English LTR with the demo project', async () => {
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'ltr');
    assert.equal(await page.locator('.net-node').count(), 9);
  });
  await step('renderer has no Node.js access', async () => assert.deepEqual(await page.evaluate(() => [typeof window.require, typeof window.process, typeof window.module]), ['undefined', 'undefined', 'undefined']));
  await step('simulation produces packets, script output and captures', async () => {
    await page.getByTestId('start').click();
    await page.waitForTimeout(4000);
    assert.ok((await page.getByTestId('packet-table').locator('tbody tr').count()) > 5);
    await page.screenshot({ path: path.join(shots, '1-demo.png') });
    await tab('serial'); assert.match(await page.getByTestId('serial').innerText(), /"up":/);
    await tab('analyzer'); assert.ok((await page.locator('section table tbody tr').count()) > 5);
    await tab('dashboard'); await page.waitForTimeout(300); await page.screenshot({ path: path.join(shots, '2-dashboard.png') });
  });
  await step('pause freezes time; step advances one packet', async () => {
    await page.getByTestId('pause').click(); await page.waitForTimeout(200);
    const a = await page.getByTestId('clock').innerText(); await page.waitForTimeout(400);
    assert.equal(await page.getByTestId('clock').innerText(), a);
    await page.getByTestId('step-packet').click(); await page.waitForTimeout(200);
    assert.notEqual(await page.getByTestId('clock').innerText(), a);
  });
  await step('packet details open', async () => { await tab('packets'); await page.getByTestId('packet-table').locator('tbody tr.row-btn').first().click(); assert.match(await page.getByTestId('packet-details').innerText(), /HEX/); await page.screenshot({ path: path.join(shots, '3-packet.png') }); });
  await step('exports packets as CSV', async () => { const f = path.join(dir, 'p.csv'); await saveTo(f); await page.getByRole('button', { name: 'Export CSV' }).click(); await waitFile(f); assert.match(readFileSync(f, 'utf8'), /packet_id,source/); });
  await step('scenario loads and runs fast without blocking the UI', async () => {
    await loadScenario('congestion'); await page.locator('header select').selectOption('10'); await page.getByTestId('start').click();
    const gap = await page.evaluate(() => new Promise((r) => { let last = performance.now(), worst = 0; const t0 = last; const f = (n) => { worst = Math.max(worst, n - last); last = n; if (n - t0 < 3000) requestAnimationFrame(f); else r(worst); }; requestAnimationFrame(f); }));
    console.log(`      longest frame gap ${Math.round(gap)} ms, status: ${await page.getByTestId('status').innerText()}, clock ${await page.getByTestId('clock').innerText()}`);
    assert.ok(gap < 400); await page.screenshot({ path: path.join(shots, '5-congestion.png') }); await page.getByTestId('stop').click();
  });
  await step('test bench reports and exports PDF', async () => {
    await page.locator('header button').filter({ hasText: 'Test bench' }).click(); await page.getByTestId('run-test').click(); await page.getByTestId('report').waitFor({ timeout: 40_000 });
    await page.screenshot({ path: path.join(shots, '6-bench.png') });
    const f = path.join(shots, 'report.pdf'); rmSync(f, { force: true }); await saveTo(f); await page.getByTestId('export-pdf').click(); await waitFile(f); assert.equal(readFileSync(f).subarray(0, 4).toString(), '%PDF'); await closeModal();
  });
  await step('Arabic and light theme', async () => {
    await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.locator('dialog select').first().selectOption('ar'); await page.locator('dialog select').nth(1).selectOption('light'); await closeModal();
    assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl'); await tab('dashboard'); await page.getByRole('button', { name: 'تكبير' }).click(); await page.waitForTimeout(500); await page.screenshot({ path: path.join(shots, '7-light-ar.png') });
  });
  } else {
  await step('new project, drag and drop, connect, send', async () => {
    await page.keyboard.press('Control+n'); await page.waitForTimeout(150); await discard();
    await page.waitForTimeout(300); assert.equal(await page.locator('.net-node').count(), 0);
    const box = await page.getByTestId('canvas').boundingBox();
    for (const [kind, x] of [['transmitter', 180], ['receiver', 520]]) await page.getByTestId(`lib-${kind}`).dragTo(page.getByTestId('canvas'), { targetPosition: { x, y: box.height / 2 } });
    assert.equal(await page.locator('.net-node').count(), 2);
    const from = await page.getByTestId('node-TX1').locator('xpath=..').locator('.react-flow__handle-right').boundingBox(), to = await page.getByTestId('node-RX2').locator('xpath=..').locator('.react-flow__handle-left').boundingBox();
    await page.mouse.move(from.x + 5, from.y + 5); await page.mouse.down(); await page.mouse.move(to.x - 40, to.y, { steps: 5 }); await page.mouse.move(to.x + 5, to.y + 5, { steps: 3 }); await page.mouse.up();
    assert.equal(await page.locator('.react-flow__edge:not([data-id^="reach:"])').count(), 1);
    await page.keyboard.press('F5'); await page.waitForTimeout(2500);
    assert.match(await page.getByTestId('packet-table').innerText(), /Acknowledged/);
  });
  await step('dragging a node moves it and undo restores it', async () => {
    const n = page.getByTestId('node-RX2'), a = await n.boundingBox();
    await page.mouse.move(a.x + 60, a.y + 15); await page.mouse.down(); await page.mouse.move(a.x + 60, a.y + 135, { steps: 8 }); await page.mouse.up();
    const b = await n.boundingBox(); assert.ok(b.y - a.y > 60);
    await page.keyboard.press('Control+z'); await page.waitForTimeout(150); assert.ok(Math.abs((await n.boundingBox()).y - a.y) < 2);
  });
  await step('double click opens settings; changing the channel breaks the link live', async () => {
    await page.getByTestId('node-RX2').dblclick({ position: { x: 60, y: 50 } });
    const ch = page.locator('dialog input[type=number]').nth(1);
    await ch.fill('200'); assert.ok(await page.getByTestId('apply').isDisabled());
    await ch.fill('90'); await page.screenshot({ path: path.join(shots, '4-settings.png') }); await page.getByTestId('apply').click();
    await page.waitForTimeout(2500); assert.match(await page.getByTestId('packet-table').innerText(), /Lost/);
    assert.match(await page.locator('.react-flow__edgelabel-renderer').innerText(), /Different channel/);
    await page.keyboard.press('Control+z');
  });
  await step('manual message is delivered', async () => {
    await page.getByTestId('node-TX1').click({ position: { x: 60, y: 50 } }); await page.getByTestId('send-message').click();
    await page.getByTestId('send').click(); await page.waitForTimeout(500);
    await tab('serial'); assert.match(await page.getByTestId('serial').innerText(), /"cmd":"on"/); await tab('packets');
  });
  await step('copy, paste, group and delete', async () => {
    await page.keyboard.press('Control+a'); await page.keyboard.press('Control+c'); await page.keyboard.press('Control+v'); await page.waitForTimeout(150);
    assert.equal(await page.locator('.net-node').count(), 4);
    await page.keyboard.press('Control+g'); await page.waitForTimeout(150); assert.equal(await page.locator('.react-flow__node-group-box').count(), 1);
    const nodes = page.locator('.net-node'), before = [await nodes.nth(2).boundingBox(), await nodes.nth(3).boundingBox()];
    await page.keyboard.press('Escape'); // nothing selected: the drag itself must bring the whole group
    await page.mouse.move(before[1].x + 60, before[1].y + 60); await page.mouse.down(); await page.mouse.move(before[1].x + 60, before[1].y + 120, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(150);
    const after = [await nodes.nth(2).boundingBox(), await nodes.nth(3).boundingBox()];
    assert.ok(after[1].y - before[1].y > 30); assert.ok(Math.abs((after[0].y - before[0].y) - (after[1].y - before[1].y)) < 2);
    await page.keyboard.press('Delete'); await page.waitForTimeout(150); assert.equal(await page.locator('.net-node').count(), 2);
  });
  await step('saves to SQLite and exports JSON', async () => {
    await page.keyboard.press('Control+s'); await page.locator('dialog input').first().fill('My network'); await page.getByTestId('save-confirm').click(); await page.waitForTimeout(400);
    assert.doesNotMatch(await page.locator('header').innerText(), /unsaved/);
    const f = path.join(dir, 'net.json'); await saveTo(f); await page.getByRole('button', { name: 'Export network (JSON)' }).click(); await waitFile(f);
    assert.equal(JSON.parse(readFileSync(f, 'utf8')).network.nodes.length, 2);
  });
  await step('refuses a damaged file and imports a valid one', async () => {
    const good = path.join(dir, 'net.json'), bad = path.join(dir, 'bad.json');
    const p = JSON.parse(readFileSync(good, 'utf8')); p.network.nodes[0].radio.channel = 999; writeFileSync(bad, JSON.stringify(p));
    const imp = page.getByRole('button', { name: 'Import network (JSON)' });
    await openFrom(bad); await imp.click(); await page.getByText('Could not import the file').waitFor(); assert.equal(await page.locator('.net-node').count(), 2);
    await openFrom(good); await imp.click(); await page.waitForTimeout(400); assert.match(await page.locator('header').innerText(), /unsaved/);
  });
  await step('writes and applies a node script', async () => {
    await page.getByTestId('node-TX1').dblclick({ position: { x: 60, y: 50 } }); await page.getByRole('tab', { name: 'Code' }).click(); await page.locator('dialog [role=switch]').first().click();
    await page.locator('.cm-content').click(); await page.keyboard.press('Control+a'); await page.keyboard.insertText('function setup(radio) { radio.openWritingPipe("RX2"); }\nfunction loop(radio) { radio.write("from-code"); delay(200); }');
    await page.screenshot({ path: path.join(shots, '8-code.png') }); await page.getByTestId('apply').click(); await page.getByTestId('start').click(); await page.waitForTimeout(1500);
    await tab('serial'); assert.match(await page.getByTestId('serial').innerText(), /P1.*from-code/);
  });
  await step('switches to Arabic', async () => { await page.getByRole('button', { name: 'Settings', exact: true }).click(); await page.locator('dialog select').first().selectOption('ar'); await closeModal(); assert.equal(await page.evaluate(() => document.documentElement.dir), 'rtl'); });
  await app.close();
  await step('reopens the last project and preferences after restart', async () => {
    ({ app, page } = await launch()); await page.waitForTimeout(400);
    assert.match(await page.locator('header').innerText(), /My network/); assert.equal(await page.locator('.net-node').count(), 2); assert.equal(await page.evaluate(() => document.documentElement.lang), 'ar');
  });
  }
  await step('no console errors or CSP violations', async () => assert.deepEqual(problems, []));
  console.log(`\n${passed} end-to-end steps passed`);
} catch (e) { console.error(e.message, problems); process.exitCode = 1; } finally { clearTimeout(deadline); await app?.close().catch(() => {}); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); }
