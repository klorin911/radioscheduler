# Radio Scheduler

[![License](https://img.shields.io/github/license/klorin911/radioscheduler)](LICENSE)

> **Radio Scheduler** is an Electron-based app for managing and automatically assigning radio dispatcher schedules, prioritizing seniority and personal preferences.

## Table of Contents

- [Features](#features)
- [Getting Started](#getting-started)
- [Configuration](#configuration)
- [Development](#development)
- [Production Build](#production-build)
- [Tech Stack](#tech-stack)
- [License](#license)
- [Contact](#contact)

## Features

- **Schedule:** Review open radio and UT slots, conflicts and preferences. Click a daily count to move to the next affected cell. Striped MT cells are not staffed. Weekly Relief is manual.
- **Assignments:** Search by ID or name. Recommendations use availability, preferences and current workload. Off-day choices are disabled. Assigning outside shift hours or over another assignment requires confirmation.
- **Daily sheet:** Edit Stabilizer, Relief and Teletype here. The radio grid and roster come from Schedule. The daily Relief panel and weekly Relief column are separate assignments. The Excel template has roster groups A, B, C, E and F.
- **Dispatchers:** Search, sort and filter the roster. Use Roster actions to import or export preferences and rotate work days. The roster is shared across weeks.
- **Export Excel:** Review the week totals, confirm the title and save a macro-enabled `.xlsm` workbook.

### Auto-scheduling

Auto-schedule aims for at least one radio block for every eligible dispatcher on each working shift before assigning extras. It starts in seniority order and can move an automatic pick to meet that minimum. It checks every available time on a higher-ranked channel before trying the next channel. Preferred times come second. Unlisted channels may still be used for coverage. Volunteers can receive multiple radio blocks. Opting out of extras keeps just the baseline assignment. Both halves of an F shift count as one working shift. Adjacent weeks are consulted without editing them.

Reruns replace automatic assignments and preserve valid manual edits. Select **Keep on rerun** in a generated cell to pin it. For an older week without assignment history, use **Rebuild week** to replace single-person radio and UT assignments, or **Auto-schedule week** to keep them as manual. Review conflicts and preference explanations before exporting. See [scheduling rules](src/solver/README.md).

### Dates, storage and undo

Weeks run Monday through Sunday. Each operational day starts at 0330 and ends at 0330 the next morning. The first two F-shift blocks belong to the previous night's shift. Click the date range to choose a week, or use Week history to reopen one.

On first launch, the existing undated schedule and additional daily assignments are copied into the current week. The original storage keys are left intact. Weeks are saved locally, not synced. Week history retains assignments, not historical copies of the roster or preferences. Export a workbook for a fixed record before changing the roster.

Schedule and Daily sheet share the current week's undo history. Switching weeks resets that history. Dispatcher edits have a separate undo history. Undo is limited to 50 changes and resets on reload.

### Keyboard shortcuts

- Arrow keys move between grid cells; type to search by ID or name.
- Enter opens the picker or assigns the highlighted result. Escape closes it without changes.
- Delete or Backspace clears a focused assignment.
- Ctrl/Cmd+Z undoes an edit. Ctrl/Cmd+S opens Excel export.

## Getting Started

### Installation

```bash
git clone https://github.com/klorin911/radioscheduler.git
cd radioscheduler
npm install
cp dispatchers.example.json dispatchers.json
# Edit dispatchers.json with your dispatcher data
```

## Configuration

- Dispatcher data: `dispatchers.json` (local, ignored by git)
- Template: `dispatchers.example.json`
- See [Data Structure](#data-structure) for details.

### Data Structure

Each dispatcher entry includes:
- `id`: Short identifier (e.g., "ASMI")
- `name`: Full name
- `badgeNumber`: Used for seniority calculations
- `shift`: Work shift assignment (A-F)
- `workDays`: Array of working days
- `preferredChannels`: Preferred radio channels
- `preferredTimeBlocks`: Preferred time slots
- `minimumRadioOnly`: Wants only minimum radio assignments
- `isTrainee`: Trainee status
- `traineeOf`: ID of trainer

## Development

```bash
npm run dev          # Run app in development mode
npm run build        # Build for production
npm run lint         # Lint code
npm test             # Check coverage, migration, scheduling and workbook output

# Platform-specific builds
npm run build:mac
npm run build:win
npm run build:linux
```

## Production Build

```bash
npm run build      # Build and package for distribution
npm run publish    # Publish to GitHub releases (requires GH_TOKEN)
```

## Tech Stack

- **Frontend:** React + TypeScript + Vite
- **Desktop:** Electron with auto-updater
- **Scheduling:** TypeScript scheduling rules
- **Exports:** Excel template with fflate, preferences CSV
- **Build:** electron-builder

## License

This project is licensed under the [MIT License](LICENSE).

## Contact

- File issues in [GitHub Issues](https://github.com/klorin911/radioscheduler/issues)
