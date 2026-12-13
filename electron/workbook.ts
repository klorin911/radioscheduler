import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import fs from 'node:fs'
import {buildDailyDetailDoc,detailColumns} from '../src/utils/dailyDetail'
import { days as exportDays, timeSlots as exportTimeSlots, columns as exportColumns, type Column, type Day, type Schedule } from '../src/constants'
import type { DailyDetailDoc } from '../src/appStorage'

const workbookColumns: Record<Column, string> = {
  SW: 'B',
  CE: 'C',
  SE: 'D',
  NE: 'E',
  NW: 'F',
  MT: 'G',
  UT: 'H',
  RELIEF: 'I',
}
const dayStartRows: Record<Day, number> = {
  Monday: 6,
  Tuesday: 20,
  Wednesday: 34,
  Thursday: 48,
  Friday: 71,
  Saturday: 85,
  Sunday: 99,
}
const detailSheetPaths: Record<Day, string> = {
  Monday: 'xl/worksheets/sheet2.xml',
  Tuesday: 'xl/worksheets/sheet6.xml',
  Wednesday: 'xl/worksheets/sheet10.xml',
  Thursday: 'xl/worksheets/sheet14.xml',
  Friday: 'xl/worksheets/sheet18.xml',
  Saturday: 'xl/worksheets/sheet22.xml',
  Sunday: 'xl/worksheets/sheet26.xml',
}


export type WorkbookExportPayload = {
  title: string
  schedule: Schedule
  dailyDetails?: Partial<Record<Day, DailyDetailDoc>>
}

function escapeXmlText(value: string) {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function cellXml(ref: string, existingCell: string, value: string) {
  const styleMatch = existingCell.match(/\ss="[^"]*"/)
  const style = styleMatch ? styleMatch[0] : ''
  if (!value) return `<c r="${ref}"${style}/>`

  const preserveSpace = /^\s|\s$/.test(value) ? ' xml:space="preserve"' : ''
  return `<c r="${ref}"${style} t="inlineStr"><is><t${preserveSpace}>${escapeXmlText(value)}</t></is></c>`
}

function columnNumber(column: string) {
  return column.split('').reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0)
}

const CELL_PATTERN = /<c\b(?=[^>]*\br="([A-Z]+\d+)")[^>]*\/>|<c\b(?=[^>]*\br="([A-Z]+\d+)")[^>]*>[\s\S]*?<\/c>/g
const ROW_PATTERN = /<row\b(?=[^>]*\br="(\d+)")[^>]*>[\s\S]*?<\/row>/g

function applyCellUpdates(sheetXml: string, updates: Map<string, string>) {
  if (updates.size === 0) return sheetXml

  const handled = new Set<string>()
  let nextXml = sheetXml.replace(CELL_PATTERN, (match, ref1?: string, ref2?: string) => {
    const ref = ref1 || ref2
    if (!ref || !updates.has(ref)) return match
    handled.add(ref)
    return cellXml(ref, match, updates.get(ref) ?? '')
  })

  if (handled.size === updates.size) {
    return nextXml
  }

  // Group any cells that did not exist in the template by row so we insert them in a single pass
  const missingByRow = new Map<string, Array<{ ref: string; colNum: number; value: string }>>()
  updates.forEach((value, ref) => {
    if (handled.has(ref)) return
    const match = ref.match(/^([A-Z]+)(\d+)$/)
    if (!match) return
    const [, col, row] = match
    const entry = { ref, colNum: columnNumber(col), value }
    const list = missingByRow.get(row)
    if (list) list.push(entry)
    else missingByRow.set(row, [entry])
  })

  if (missingByRow.size === 0) {
    return nextXml
  }

  nextXml = nextXml.replace(ROW_PATTERN, (rowXml, rowNum: string) => {
    const missing = missingByRow.get(rowNum)
    if (!missing) return rowXml

    missing.sort((a, b) => a.colNum - b.colNum)
    const fallbackCell = rowXml.match(/<c\b[^>]*\/>|<c\b[^>]*>[\s\S]*?<\/c>/)?.[0] ?? '<c r="A1"/>'
    const existingCells = [...rowXml.matchAll(CELL_PATTERN)]

    let result = ''
    let cursor = 0
    let missingIdx = 0

    for (const existing of existingCells) {
      const existingRef = existing[1] || existing[2]
      const existingColMatch = existingRef.match(/^([A-Z]+)/)
      const existingColNum = existingColMatch ? columnNumber(existingColMatch[1]) : Number.POSITIVE_INFINITY
      const matchIndex = existing.index ?? 0

      let prefix = ''
      while (missingIdx < missing.length && missing[missingIdx].colNum < existingColNum) {
        const item = missing[missingIdx++]
        prefix += cellXml(item.ref, fallbackCell.replace(/\br="[^"]*"/, `r="${item.ref}"`), item.value)
      }

      if (prefix) {
        result += rowXml.slice(cursor, matchIndex) + prefix
        cursor = matchIndex
      }
    }

    if (missingIdx < missing.length) {
      const closeIdx = rowXml.lastIndexOf('</row>')
      if (closeIdx !== -1) {
        let suffix = ''
        while (missingIdx < missing.length) {
          const item = missing[missingIdx++]
          suffix += cellXml(item.ref, fallbackCell.replace(/\br="[^"]*"/, `r="${item.ref}"`), item.value)
        }
        result += rowXml.slice(cursor, closeIdx) + suffix + rowXml.slice(closeIdx)
        return result
      }
    }

    return result + rowXml.slice(cursor)
  })

  return nextXml
}

function queueRange(
  updates: Map<string, string>,
  startColumnCode: number,
  startRow: number,
  rowCount: number,
  columnCount: number,
  getValue: (rowIndex: number, columnIndex: number) => string
) {
  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const ref = `${String.fromCharCode(startColumnCode + columnIndex)}${startRow + rowIndex}`
      updates.set(ref, getValue(rowIndex, columnIndex) ?? '')
    }
  }
}

function fillDetailSheet(sheetXml: string, day: Day, detail: DailyDetailDoc) {
  const updates = new Map<string, string>()
  const gridHeaders = detail.grid?.headers?.length ? detail.grid.headers : [day, ...detailColumns]
  queueRange(updates, 65, 1, 1, 8, (_row, columnIndex) => gridHeaders[columnIndex] ?? '')
  queueRange(updates, 65, 2, 12, 8, (rowIndex, columnIndex) => {
    if (columnIndex === 0) return detail.grid?.rows?.[rowIndex]?.[0] ?? exportTimeSlots[rowIndex] ?? ''
    return detail.grid?.rows?.[rowIndex]?.[columnIndex] ?? ''
  })

  queueRange(updates, 65, 14, 1, 5, (_row, columnIndex) => detail.rosters?.headers?.[columnIndex] ?? '')
  queueRange(updates, 65, 15, 39, 5, (rowIndex, columnIndex) => (
    detail.rosters?.rows?.[rowIndex]?.[columnIndex] ?? ''
  ))

  updates.set('G18', detail.stabilizer?.headers?.[0] || 'STABILIZER')
  updates.set('H18', '')
  queueRange(updates, 70, 19, 10, 3, (rowIndex, columnIndex) => (
    detail.stabilizer?.rows?.[rowIndex]?.[columnIndex] ?? ''
  ))

  updates.set('G29', detail.relief?.headers?.[0] || 'RELIEF')
  updates.set('H29', '')
  queueRange(updates, 71, 30, 6, 2, (rowIndex, columnIndex) => (
    detail.relief?.rows?.[rowIndex]?.[columnIndex] ?? ''
  ))

  updates.set('G36', detail.teletype?.headers?.[0] || 'TELETYPE')
  updates.set('H36', '')
  queueRange(updates, 71, 37, 3, 2, (rowIndex, columnIndex) => (
    detail.teletype?.rows?.[rowIndex]?.[columnIndex] ?? ''
  ))

  return applyCellUpdates(sheetXml, updates)
}

export function fillWorkbookTemplate(templatePath: string, payload: WorkbookExportPayload) {
  const workbookBytes = fs.readFileSync(templatePath)
  const workbook = unzipSync(new Uint8Array(workbookBytes))
  const masterSheetPath = 'xl/worksheets/sheet1.xml'
  const masterSheet = workbook[masterSheetPath]
  if (!masterSheet) {
    throw new Error(`Template is missing ${masterSheetPath}`)
  }
  if (!workbook['xl/vbaProject.bin']) {
    throw new Error('Template is missing xl/vbaProject.bin')
  }

  const masterUpdates = new Map<string, string>()
  masterUpdates.set('D4', payload.title.trim())

  exportDays.forEach((day) => {
    const startRow = dayStartRows[day]
    exportTimeSlots.forEach((slot, slotIndex) => {
      const rowNumber = startRow + slotIndex
      exportColumns.forEach((column) => {
        const ref = `${workbookColumns[column]}${rowNumber}`
        masterUpdates.set(ref, payload.schedule?.[day]?.[slot]?.[column] ?? '')
      })
    })
  })

  workbook[masterSheetPath] = strToU8(applyCellUpdates(strFromU8(masterSheet), masterUpdates))

  exportDays.forEach((day) => {
    const sheetPath = detailSheetPaths[day]
    const detailSheet = workbook[sheetPath]
    if (!detailSheet) {
      throw new Error(`Template is missing ${sheetPath}`)
    }
    const detail = payload.dailyDetails?.[day] ?? buildDailyDetailDoc(day, payload.schedule, [])
    workbook[sheetPath] = strToU8(fillDetailSheet(strFromU8(detailSheet), day, detail))
  })

  return zipSync(workbook, { level: 6 })
}
