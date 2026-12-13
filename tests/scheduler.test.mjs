import assert from 'node:assert/strict';
import test from 'node:test';
import { runnerImport } from 'vite';

// Use the project's TS loader without starting Vite or Electron.
async function load(file) {
  return (await runnerImport(`./src/${file}.ts`, { configFile: false })).module;
}
const { reviewWeek, reviewDay, choices } = await load('utils/coverage');
const { buildDispatcherLookup } = await load('utils/dispatcherLookup');
const { readWeek, storeWeek, detailFor, monday, dateAt } = await load('utils/weeks');
const { createEmptySchedule } = await load('appStorage');
const { generateWeeklySchedule } = await load('solver/weekScheduler');
const lead = { id: 'AA1', name: 'Alex', shift: 'A', preferredChannels: ['SW'] };
const night = { id: 'FF2', name: 'Fran', shift: 'F', workDays: ['Sunday'] };
const trainee = {
  id: 'TT3',
  name: 'Terry',
  shift: 'B',
  workDays: ['Wednesday'],
  isTrainee: true,
  traineeOf: 'AA1',
  followTrainerSchedule: true,
};
const lookup = buildDispatcherLookup([lead, night, trainee]);
const time = '0330-0530';

test('counts active radio and UT separately and ignores optional relief and disabled MT', () => {
  const { reviews, totals } = reviewWeek(createEmptySchedule(), lookup);
  assert.equal(reviews.Monday.issues.open.length, 70);
  assert.equal(reviews.Saturday.issues.open.length, 66);
  assert.deepEqual(totals, { assigned: 0, open: 482, utility: 84, preference: 0, adjustment: 0, conflict: 0 });
});
test('only a matched channel turns a time miss into an informational adjustment', () => {
  const schedule = createEmptySchedule();
  const person = { ...lead, preferredTimeBlocks: ['0530-0730'] };
  const roster = buildDispatcherLookup([person]);
  const row = schedule.Monday[time];
  row.SW = lead.id;
  const { reviews, totals } = reviewWeek(schedule, roster);
  assert.equal(totals.adjustment, 1);
  assert.equal(totals.preference, 0);
  assert.match(reviews.Monday.cells.get(`${time}:SW`).reason, /0530-0730/);
  assert.equal(reviewWeek(schedule, buildDispatcherLookup([{ ...person, preferredChannels: [] }])).totals.preference, 1);
  row.CE = lead.id;
  assert.equal(reviewWeek(schedule, roster).totals.adjustment, 0);
  row.SW = '';
  assert.equal(reviewWeek(schedule, roster).totals.preference, 1);
  assert.equal(reviewWeek(schedule, roster).totals.adjustment, 0);
});
test('presents off days, overnight shifts and conflicts consistently in picker and grid', () => {
  const schedule = createEmptySchedule();
  const row = schedule.Monday[time];
  const slot = { day: 'Monday', time, column: 'SW', row };
  const options = choices(lookup, {}, slot);
  assert.equal(options[0].group, 0);
  assert.equal(options.find((o) => o.value === 'FF2').blocked, false);
  assert.equal(choices(lookup, {}, { ...slot, day: 'Tuesday' }).find((o) => o.value === 'FF2').blocked, true);
  row.SW = 'FF2';
  row.CE = 'Fran';
  assert.equal(reviewDay('Monday', schedule, lookup).issues.conflict.length, 2);
  row.CE = 'AA1';
  const review = reviewDay('Monday', schedule, lookup);
  assert.equal(review.issues.conflict.length, 0);
  assert.equal(review.issues.preference.length, 1);
  assert.match(choices(lookup, review.counts, slot).find((o) => o.value === 'AA1').hint, /already assigned/);
  assert.equal(choices(lookup, review.counts, slot).find((o) => o.value === 'FF2').group, 1);
});
test('flags out-of-shift, unknown and closed assignments without duplicating preferences', () => {
  const schedule = createEmptySchedule();
  schedule.Monday[time].SW = 'UNKNOWN';
  schedule.Monday[time].MT = 'AA1';
  schedule.Monday['2130-2330'].CE = 'AA1';
  const { issues } = reviewDay('Monday', schedule, lookup);
  assert.equal(issues.conflict.length, 3);
  assert.equal(issues.preference.length, 0);
});
test('keeps trainer pairs together in roster, schedule, and detail export', () => {
  const schedule = createEmptySchedule();
  schedule.Monday[time].SW = 'AA1/TT3';
  const { issues, counts } = reviewDay('Monday', schedule, lookup);
  assert.equal(issues.conflict.length, 0);
  assert.equal(counts.TT3, 1);
  const doc = detailFor({ schedule, panels: {} }, 'Monday', [lead, trainee]);
  assert.equal(doc.grid.rows[0][1], 'AA1/TT3');
  assert.deepEqual(
    doc.rosters.rows.map((r) => r[0]),
    ['Alex', 'Terry'],
  );
  const options = choices(lookup, counts, { time, day: 'Monday', column: 'UT', row: schedule.Monday[time] });
  assert.equal(
    options.some((o) => o.value.includes('/')),
    false,
  );
  assert.equal(options.find((o) => o.value === 'TT3').blocked, true);
});
test('imports the undated data once, keeps a backup, and isolates edits across weeks', () => {
  const schedule = createEmptySchedule();
  schedule.Monday[time].SW = 'AA1';
  const doc = detailFor({ schedule, panels: {} }, 'Monday', [lead]);
  doc.grid.rows[0][1] = 'STALE';
  doc.stabilizer.rows[0][1] = 'FF2';
  const data = new Map([
    ['schedule', JSON.stringify(schedule)],
    ['dailyDetail:Monday', JSON.stringify(doc)],
  ]);
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (key) => data.get(key) ?? null, setItem: (k, v) => data.set(k, v) },
  });
  const first = readWeek('2026-12-28');
  storeWeek(first);
  assert.equal(monday(dateAt(first.start, 6)), first.start);
  const next = readWeek(monday(dateAt(first.start, 7)));
  assert.equal(next.start, '2027-01-04');
  assert.equal(next.schedule.Monday[time].SW, '');
  assert.deepEqual(next.panels, {});
  storeWeek(next);
  assert.equal(readWeek().start, next.start);
  const restored = detailFor(readWeek(first.start), 'Monday', [lead]);
  assert.equal(restored.grid.rows[0][1], 'AA1');
  assert.equal(restored.stabilizer.rows[0][1], 'FF2');
  assert.equal(data.get('dailyDetail:Monday'), JSON.stringify(doc));
});
test('generating a schedule preserves the original for undo and keeps valid manual assignments', async () => {
  const current = createEmptySchedule();
  current.Monday[time].SW = 'AA1';
  const before = structuredClone(current);
  const result = await generateWeeklySchedule(current, [lead, night]);
  assert.deepEqual(current, before);
  assert.equal(result.Monday[time].SW, 'AA1');
  assert.ok(reviewWeek(result, lookup).totals.assigned > 1);
});

test('writes the grid, roster and additional assignments into the macro-enabled Excel template', async () => {
  const {
    module: { fillWorkbookTemplate },
  } = await runnerImport('./electron/workbook.ts', { configFile: false });
  const { unzipSync, strFromU8 } = await import('fflate');
  const schedule = createEmptySchedule();
  schedule.Monday[time].SW = 'AA1';
  const detail = detailFor({ schedule, panels: {} }, 'Monday', [lead]);
  detail.stabilizer.rows[0][1] = 'S1';
  detail.stabilizer.rows[0][2] = 'S2';
  detail.relief.rows[0][1] = 'R1';
  detail.teletype.rows[0][1] = 'T1';
  const file = fillWorkbookTemplate('electron/resources/Radio Week View Example.xlsm', {
    title: 'A & B',
    schedule,
    dailyDetails: { Monday: detail },
  });
  const out = unzipSync(file);
  assert.ok(out['xl/vbaProject.bin'].length > 0);
  function cell(sheet, ref, expected) {
    const xml = strFromU8(out[`xl/worksheets/sheet${sheet}.xml`]);
    const value = xml.match(new RegExp(`<c r="${ref}"[^>]*><is><t>(.*?)</t>`));
    assert.equal(value?.[1], expected, `${sheet}:${ref}`);
  }
  cell(1, 'D4', 'A &amp; B');
  cell(1, 'B6', 'AA1');
  cell(2, 'B2', 'AA1');
  cell(2, 'A15', 'Alex');
  cell(2, 'G19', 'S1');
  cell(2, 'H19', 'S2');
  cell(2, 'H30', 'R1');
  cell(2, 'H37', 'T1');
  const workbook = strFromU8(out['xl/workbook.xml']);
  assert.match(workbook, /<sheets><sheet name="2026"/);
  assert.match(workbook, /activeTab="0"/);
  assert.doesNotMatch(workbook, /Chart1/);
  assert.ok(!Object.keys(out).some(path => path.startsWith('xl/chart')));
  for (const sheet of [2, 6, 10, 14, 18, 22, 26]) {
    const xml = strFromU8(out[`xl/worksheets/sheet${sheet}.xml`]);
    assert.match(xml, /<mergeCell ref="G36:H36"/);
    assert.match(xml, /<c r="G29" s="(\d+)"[\s\S]*?<c r="G36" s="\1"/);
    cell(sheet, 'G36', 'TELETYPE');
    cell(sheet, 'G37', '0130-0330');
    cell(sheet, 'G38', '0330-0530');
    cell(sheet, 'G39', '0530-0730');
    assert.doesNotMatch(xml, /<c r="[GH]40"/);
  }
});
