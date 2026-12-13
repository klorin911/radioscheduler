import assert from 'node:assert/strict';
import test from 'node:test';
import { runnerImport } from 'vite';

async function load(file) {
  return (await runnerImport(`./src/${file}.ts`, { configFile: false })).module;
}
const { createEmptySchedule } = await load('appStorage');
const { generateWeeklySchedule } = await load('solver/weekScheduler');
const { days, timeSlots, selectableChannels } = await load('constants');
const { editCell, reschedule, storeWeek, weekEdges, readWeek, cellKey } = await load('utils/weeks');
const { reviewWeek, choices } = await load('utils/coverage');
const { buildDispatcherLookup } = await load('utils/dispatcherLookup');
const { parsePreferencesTable, buildImportPreview } = await load('utils/preferencesCsv');
const early = timeSlots[0],
  late = timeSlots[11];
const first = {
  id: 'A',
  name: 'First',
  workDays: ['Monday'],
  shift: 'A',
  preferredChannels: ['SW'],
  preferredTimeBlocks: [early],
  seniority: 1,
  minimumRadioOnly: true,
};
const night = { ...first, id: 'F', name: 'Night', shift: 'F', preferredTimeBlocks: [late] };
const emptyWeek = () => ({ start: '2026-12-28', schedule: createEmptySchedule(), panels: {}, automatic: {} });
function radio(schedule, id) {
  const result = [];
  for (const day of days)
    for (const t of timeSlots)
      for (const c of selectableChannels) if (schedule[day][t][c] === id) result.push([day, t, c]);
  return result;
}

test('seniority gets first pick, then ranked channel beats both a second choice and an unlisted channel at the requested time', async () => {
  for (const preferredChannels of [['SW', 'CE'], ['SW']]) {
    const junior = { ...first, id: 'B', name: 'Second', seniority: 2, preferredChannels };
    const roster = [junior, first];
    const week = await reschedule(emptyWeek(), roster, {});
    assert.equal(week.schedule.Monday[early].SW, 'A');
    const [[, time, column]] = radio(week.schedule, 'B');
    assert.equal(column, 'SW');
    assert.notEqual(time, early);
    const review = reviewWeek(week.schedule, buildDispatcherLookup(roster), week.automatic);
    assert.match(review.reviews.Monday.cells.get(`${time}:SW`).reason, /channels before/);
  }
});

test('extra radios prefer a listed channel at a different time; UT is reserved before extras', async () => {
  const person = { ...first, minimumRadioOnly: false, preferredTimeBlocks: [early, timeSlots[1]] };
  const locked = createEmptySchedule();
  locked.Monday[timeSlots[1]].SW = 'M';
  locked.Monday[timeSlots[4]].UT = 'A';
  const result = await generateWeeklySchedule(locked, [
    person,
    { ...first, id: 'M', excludeFromAutoSchedule: true },
  ]);
  const picks = radio(result, 'A');
  assert.ok(picks.some(([, t, c]) => t === timeSlots[2] && c === 'SW'));
  const alone = await generateWeeklySchedule(createEmptySchedule(), [person]);
  assert.equal(radio(alone, 'A').length, 4);
  assert.equal(timeSlots.filter((t) => alone.Monday[t].UT === 'A').length, 1);
});

test('one F radio per actual shift, including consecutive working nights and the first day off', async () => {
  const person = { ...night, workDays: ['Monday', 'Tuesday'], preferredTimeBlocks: [early, late] };
  const schedule = await generateWeeklySchedule(createEmptySchedule(), [person]);
  assert.deepEqual(radio(schedule, 'F'), [
    ['Tuesday', early, 'SW'],
    ['Wednesday', early, 'SW'],
  ]);
  assert.equal(reviewWeek(schedule, buildDispatcherLookup([person])).totals.conflict, 0);
  assert.equal(schedule.Monday[early].UT, '');
});

test('a manual F block on either sheet protects the whole shift; UT is not radio', async () => {
  for (const [day, t] of [
    ['Monday', late],
    ['Tuesday', early],
  ]) {
    const locked = createEmptySchedule();
    locked[day][t].CE = 'F';
    const schedule = await generateWeeklySchedule(locked, [night]);
    assert.deepEqual(radio(schedule, 'F'), [[day, t, 'CE']]);
  }
  const locked = createEmptySchedule();
  locked.Monday[late].UT = 'F';
  const result = await generateWeeklySchedule(locked, [night]);
  assert.equal(radio(result, 'F').length, 1);
  assert.equal(result.Monday[late].UT, 'F');
});

test('picker notes the one-block preference across 0330 without flagging a manual extra as a conflict', () => {
  const person = { ...night, workDays: ['Monday', 'Tuesday'] };
  const schedule = createEmptySchedule();
  const lookup = buildDispatcherLookup([person]);
  schedule.Monday[late].CE = 'F';
  const option = (time) =>
    choices(lookup, {}, { day: 'Tuesday', time, column: 'SW', row: schedule.Tuesday[time], schedule })[0];
  assert.match(option(early).hint, /Prefers one radio block/);
  assert.equal(option(early).group, 1);
  assert.notEqual(option(late).group, 2);
  schedule.Tuesday[early].SW = 'F';
  assert.equal(reviewWeek(schedule, lookup).totals.conflict, 0);
});

test('uses real adjacent weeks in both directions across New Year and remembers Sunday availability after rotation', async () => {
  const data = new Map();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => data.set(k, v) },
  });
  const sunday = { ...night, workDays: ['Sunday'] };
  const week = await reschedule(emptyWeek(), [sunday], {});
  storeWeek(week);
  const next = readWeek('2027-01-04');
  const edges = weekEdges(next.start);
  const second = await reschedule(next, [sunday], edges);
  assert.deepEqual(radio(second.schedule, 'F'), [['Sunday', late, 'SW']]);
  assert.equal(reviewWeek(second.schedule, buildDispatcherLookup([sunday], edges)).totals.conflict, 0);
  const outside = createEmptySchedule();
  outside.Monday[early].NE = 'F';
  storeWeek({ ...next, schedule: outside });
  const rerun = await reschedule(week, [sunday], weekEdges(week.start));
  assert.ok(!radio(rerun.schedule, 'F').some(([d]) => d === 'Sunday'));
  assert.equal(readWeek(next.start).schedule.Monday[early].NE, 'F');
  const rotated = { ...sunday, workDays: ['Wednesday'], minimumRadioOnly: false };
  const rotatedWeek = await reschedule(next, [rotated], edges);
  assert.ok(
    radio(rotatedWeek.schedule, 'F').some(([day, t]) => day === 'Monday' && timeSlots.indexOf(t) < 2),
  );
  assert.equal(reviewWeek(rotatedWeek.schedule, buildDispatcherLookup([rotated], edges)).totals.conflict, 0);
  const noSunday = await generateWeeklySchedule(createEmptySchedule(), [sunday], { previousSundayF: [] });
  assert.equal(radio(noSunday, 'F').length, 1);
  assert.ok(timeSlots.slice(0, 2).every((t) => noSunday.Monday[t].UT === ''));
});

test('rerun replaces generated slots after preference or exclusion changes, keeps pinned edits and is undo-safe', async () => {
  const week = await reschedule(emptyWeek(), [first], {});
  const before = structuredClone(week);
  const moved = await reschedule(week, [{ ...first, preferredChannels: ['NE'] }], {});
  assert.equal(moved.schedule.Monday[early].NE, 'A');
  const pinned = editCell(week, 'Monday', early, 'SW', 'A');
  assert.equal(pinned.automatic[cellKey('Monday', early, 'SW')], undefined);
  const excluded = await reschedule(pinned, [{ ...first, excludeFromAutoSchedule: true }], {});
  assert.deepEqual(radio(excluded.schedule, 'A'), [['Monday', early, 'SW']]);
  assert.equal(Object.keys(excluded.automatic).length, 0);
  assert.deepEqual(week, before);
  assert.deepEqual(await reschedule(week, [first], {}), week);
});

test('legacy schedules are protected unless explicitly rebuilt; Relief and training pairs survive', async () => {
  const week = emptyWeek();
  delete week.automatic;
  week.schedule.Monday[early].NE = 'A';
  week.schedule.Monday[timeSlots[1]].RELIEF = 'M';
  week.schedule.Monday[timeSlots[2]].CE = 'M/T';
  const roster = [
    first,
    { ...first, id: 'M', excludeFromAutoSchedule: true },
    { ...first, id: 'T', isTrainee: true, traineeOf: 'M' },
  ];
  const kept = await reschedule(week, roster, {});
  assert.equal(kept.schedule.Monday[early].NE, 'A');
  const rebuilt = await reschedule(week, roster, {}, true);
  assert.equal(rebuilt.schedule.Monday[early].SW, 'A');
  assert.equal(rebuilt.schedule.Monday[timeSlots[1]].RELIEF, 'M');
  assert.equal(rebuilt.schedule.Monday[timeSlots[2]].CE, 'M/T');
});

test('duplicate IDs cannot silently schedule one person and display another', async () => {
  const roster = [first, { ...first, name: 'Another', isTrainee: true }];
  assert.equal(buildDispatcherLookup(roster).byId.has('A'), false);
  await assert.rejects(generateWeeklySchedule(createEmptySchedule(), roster), /Duplicate dispatcher IDs: A/);
});

test('impossible times do not create false misses and CSV imports warn instead of replacing valid times', async () => {
  const person = { ...night, preferredTimeBlocks: [timeSlots[2]] };
  const schedule = await generateWeeklySchedule(createEmptySchedule(), [person]);
  assert.equal(reviewWeek(schedule, buildDispatcherLookup([person])).totals.preference, 0);
  const table = parsePreferencesTable(
    [
      ['ID', 'Preferred Time Blocks'],
      ['F', '0730-0930'],
    ],
    'test.csv',
  );
  const preview = buildImportPreview(table, [night], false);
  assert.equal(preview.warningCount, 1);
  assert.deepEqual(preview.matched[0].nextValues.preferredTimeBlocks, [late]);
});

test('sparse staffing never bypasses eligibility, minimums, or disabled MT to fill gaps', async () => {
  const roster = [
    { ...first, preferredChannels: ['MT'], wantsExtraUtility: true },
    { ...night, minimumRadioOnly: false, preferredChannels: ['MT'], wantsExtraUtility: true },
    { ...first, id: 'T', isTrainee: true },
    { ...first, id: 'X', excludeFromAutoSchedule: true },
  ];
  const current = createEmptySchedule();
  current.Tuesday[early].CE = 'A';
  current.Monday[early].MT = 'A';
  current.Monday[late].NE = 'T';
  const result = await generateWeeklySchedule(current, roster);
  const { totals } = reviewWeek(result, buildDispatcherLookup(roster));
  assert.ok(totals.open > 0);
  assert.equal(totals.conflict, 0);
  assert.equal(radio(result, 'A').length, 1);
  assert.equal(radio(result, 'A')[0][2], 'MT');
  assert.equal(radio(result, 'T').length + radio(result, 'X').length, 0);
  for (const day of days)
    for (const t of timeSlots) {
      const ids = Object.values(result[day][t]).filter(Boolean);
      assert.equal(new Set(ids).size, ids.length);
      for (const id of ids) {
        if (id === 'A') assert.ok(day === 'Monday' && timeSlots.indexOf(t) < 5);
        else {
          assert.equal(id, 'F');
          assert.ok(
            (day === 'Monday' && timeSlots.indexOf(t) >= 9) ||
              (day === 'Tuesday' && timeSlots.indexOf(t) < 2),
          );
        }
      }
    }
});

test('a channel preference can be satisfied on the other half of an overnight shift', async () => {
  const locked = createEmptySchedule();
  const manual = { ...night, id: 'M', name: 'Manual', excludeFromAutoSchedule: true };
  for (const time of timeSlots.slice(-3)) locked.Monday[time].SW = 'M';
  const result = await generateWeeklySchedule(locked, [night, manual]);
  const picks = radio(result, 'F');
  assert.equal(picks.length, 1);
  assert.equal(picks[0][0], 'Tuesday');
  assert.equal(picks[0][2], 'SW');
});

test('a flexible first pick moves so a constrained dispatcher gets radio before any extras', async () => {
  const shared = timeSlots[2];
  const flexible = { ...first, shift: 'B', preferredTimeBlocks: [shared], minimumRadioOnly: false };
  const constrained = { ...first, id: 'C', name: 'Constrained', seniority: 2, preferredTimeBlocks: [shared] };
  const locked = createEmptySchedule();
  for (const time of timeSlots.slice(0, 5)) if (time !== shared) locked.Monday[time].RELIEF = 'C';
  const manual = selectableChannels.slice(1).map((channel, i) => {
    const id = `M${i}`;
    locked.Monday[shared][channel] = id;
    return { ...first, id, name: id, excludeFromAutoSchedule: true };
  });
  const schedule = await generateWeeklySchedule(locked, [flexible, constrained, ...manual]);
  assert.deepEqual(radio(schedule, 'C'), [['Monday', shared, 'SW']]);
  assert.ok(radio(schedule, 'A').length > 1);
  for (const p of manual) assert.deepEqual(radio(schedule, p.id), radio(locked, p.id));
  assert.equal(schedule.Monday[early].RELIEF, 'C');
});

test('an F volunteer can take multiple radio blocks on both halves of one shift', async () => {
  const schedule = await generateWeeklySchedule(createEmptySchedule(), [
    { ...night, minimumRadioOnly: false },
  ]);
  const picks = radio(schedule, 'F');
  assert.equal(picks.length, 4);
  assert.ok(picks.some(([day]) => day === 'Monday'));
  assert.ok(picks.some(([day]) => day === 'Tuesday'));
});
