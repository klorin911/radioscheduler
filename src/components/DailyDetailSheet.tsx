import { timeSlots, isCellDisabled, type Day } from '../constants';
import type { DailyDetailDoc } from '../appStorage';
import { detailColumns } from '../utils/dailyDetail';
import type { DispatcherLookup } from '../utils/dispatcherLookup';
import type { Panels } from '../utils/weeks';
import DispatcherDropdown from './DispatcherDropdown';
import '../styles/daily-detail.css';

interface Props {
  day: Day;
  doc: DailyDetailDoc;
  lookup: DispatcherLookup;
  counts: Record<string, number>;
  onChange: (panels: Panels) => void;
  editSchedule: () => void;
}
const labels = { stabilizer: 'Stabilizer', relief: 'Daily relief', teletype: 'Teletype' };
export default function DailyDetailSheet({ day, doc, lookup, counts, onChange, editSchedule }: Props) {
  function update(key: keyof Panels, r: number, c: number, value: string) {
    const { stabilizer, relief, teletype } = doc;
    const rows = doc[key].rows.map((row, i) => (i === r ? row.map((v, j) => (j === c ? value : v)) : row));
    onChange({ stabilizer, relief, teletype, [key]: { ...doc[key], rows } });
  }
  return (
    <div className="daily-detail">
      <section>
        <div className="detail-heading">
          <h2>Radio assignments</h2>
          <button className="btn-secondary" onClick={editSchedule}>
            Edit in Schedule
          </button>
        </div>
        <div className="detail-scroll">
          <table className="radio-copy" aria-label="Scheduled assignments">
            <thead>
              <tr>
                {doc.grid.headers.map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {doc.grid.rows.map(([time, ...values], i) => (
                <tr key={time}>
                  <th scope="row">{time}</th>
                  {values.map((v, j) => (
                    <td
                      key={j}
                      className={isCellDisabled(day, timeSlots[i], detailColumns[j]) ? 'closed' : ''}
                    >
                      {v}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section>
        <div className="detail-panels">
          {(Object.keys(labels) as (keyof Panels)[]).map((key) => (
            <table key={key}>
              <caption>{labels[key]}</caption>
              <tbody>
                {doc[key].rows.map(([time, ...values], i) => (
                  <tr key={i}>
                    <th scope="row">{time.includes('-') ? time : time.padStart(4, '0')}</th>
                    {values.map((value, j) => (
                      <td key={j} className="panel-input">
                        <DispatcherDropdown
                          lookup={lookup}
                          counts={counts}
                          value={value}
                          label={`${labels[key]} ${time}${values.length > 1 ? ` · Slot ${j + 1}` : ''}`}
                          onChange={(v) => update(key, i, j + 1, v)}
                        />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        </div>
      </section>
      <details>
        <summary>Shift rosters</summary>
        {doc.rosters.rows.length ? (
          <div className="detail-scroll">
            <table>
              <thead>
                <tr>
                  {doc.rosters.headers.map((h) => (
                    <th key={h}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {doc.rosters.rows.map((row, i) => (
                  <tr key={i}>
                    {row.map((v, j) => (
                      <td key={j}>{v}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p>No assigned dispatchers for {day}.</p>
        )}
      </details>
    </div>
  );
}
