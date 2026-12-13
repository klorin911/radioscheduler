# Auto-scheduling rules

`generateWeeklySchedule(current, dispatchers, edges?)` takes a grid of manual assignments and returns a new grid. The app calls `reschedule` in `src/utils/weeks.ts` to remove previously generated cells first. `generateScheduleForDay` is a standalone radio-only preview without neighbouring sheets.

1. Validate dispatcher IDs. Normalize manual entries and remove invalid assignments (unknown participants, invalid pairs, disabled MT, off-day, outside shift, double-booking). Valid manual assignments, including ones for excluded dispatchers, are kept. No automatic Relief or daily panel assignments.
2. Build one window per working shift. Exclude trainees and manual-only dispatchers. An empty workday list means every day. Aim for at least one radio per eligible dispatcher per shift, in seniority order (lowest rank first). If no direct pick remains, try moving other automatic first picks to cover the shift without leaving anyone else short. Report any unmet minimums. A manual radio counts; UT and Relief do not.
3. Match up to one primary UT per eligible dispatcher using the remaining free times, with augmenting paths to improve coverage. This may be impossible if there are too few usable slots.
4. Fill extra radio in rounds by current shift load, breaking ties by seniority. Skip minimum-only dispatchers. Within a round try listed channels (or unrestricted choices) before unlisted extras. More than two blocks are possible when necessary. No fallback can bypass eligibility or minimum-only limits.
5. Fill leftover UT only with volunteers, fewest weekly UTs first, then by seniority.

## Channel order

For first and extra picks, try every eligible time on the first ranked channel before the second channel, and so on. Within a channel, prefer selected times. Prefer a break between radio blocks when otherwise equivalent, then use time order and balance coverage. Unlisted channels are a last resort, not prohibited. Preferences never override shift hours, workdays, disabled cells or existing assignments. The scheduler is sequential and does not globally rearrange earlier radio choices.

## Overnights

Each sheet runs 0330–0330. F blocks 2130–0330 on one sheet and 0330–0730 on the next form **one** shift. The window starting on the previous Sunday is distinct from the one starting at the end of this week. `weekEdges` reads adjacent saved sheets for radio counts in either generation order, without writing to them. The previous week's Sunday F availability, if saved when auto-scheduled, determines Monday morning eligibility after workday rotation. Without that snapshot the current roster's Sunday availability applies. All other roster settings are shared across weeks.

## Reruns

The week records generated IDs by day, time and column. Editing a cell or selecting **Keep on rerun** removes that marker. The picker notes when someone prefers just the baseline radio block. Additional manual blocks are not scheduling conflicts. Older weeks without markers default to preserving existing entries; **Rebuild week** explicitly replaces single-person radio and UT entries. Run `npm test` for regression cases.
