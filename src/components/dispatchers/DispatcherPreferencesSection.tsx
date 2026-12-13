import React from 'react';
import { isSlotInShift, validPreferredTimes } from '../../solver/utils/shiftUtils';
import { ExtendedDispatcher } from '../../appTypes';
import { selectableChannels, timeSlots } from '../../constants';

interface Props {
  dispatcher: ExtendedDispatcher;
  onUpdate: <K extends keyof ExtendedDispatcher>(field: K, value: ExtendedDispatcher[K]) => void;
  onMoveChannelUp: (index: number) => void;
  onMoveChannelDown: (index: number) => void;
  onAddChannel: (channel: string) => void;
  onRemoveChannel: (channel: string) => void;
  onToggleTimeBlock: (timeBlock: string) => void;
}

const DispatcherPreferencesSection: React.FC<Props> = ({
  dispatcher,
  onUpdate,
  onMoveChannelUp,
  onMoveChannelDown,
  onAddChannel,
  onRemoveChannel,
  onToggleTimeBlock,
}) => {
  const preferredChannels = (dispatcher.preferredChannels ?? []).filter((c) => c !== 'RELIEF');
  const availableChannels = selectableChannels.filter((c) => !preferredChannels.includes(c));
  const preferredTimeBlocks = dispatcher.preferredTimeBlocks ?? [];

  const valid = validPreferredTimes(dispatcher);
  const invalid = preferredTimeBlocks.filter((t) => !valid.some((v) => v === t));
  return (
    <div className="editor-section">
      <div className="editor-section-title">Preferences</div>

      <div className="pref-subsection">
        <div className="pref-subsection-label">Channel priority</div>
        {preferredChannels.length > 0 && <p className="editor-hint">Channels take priority over times.</p>}

        {preferredChannels.length > 0 && (
          <div className="channel-rank-list">
            {preferredChannels.map((channel, index) => (
              <div key={channel} className="channel-rank-item">
                <span className="rank-number">{index + 1}</span>
                <span className="channel-name">{channel}</span>
                <button
                  type="button"
                  className="rank-btn"
                  onClick={() => onMoveChannelUp(index)}
                  disabled={index === 0}
                  aria-label={`Move ${channel} up`}
                  title="Move up"
                >
                  ↑
                </button>
                <button
                  type="button"
                  className="rank-btn"
                  onClick={() => onMoveChannelDown(index)}
                  disabled={index === preferredChannels.length - 1}
                  aria-label={`Move ${channel} down`}
                  title="Move down"
                >
                  ↓
                </button>
                <button
                  type="button"
                  className="rank-btn remove"
                  onClick={() => onRemoveChannel(channel)}
                  aria-label={`Remove ${channel}`}
                  title="Remove"
                >
                  ×
                </button>
              </div>
            ))}
          </div>
        )}

        {availableChannels.length > 0 && (
          <div className="add-channel-row">
            <span className="add-label">Add:</span>
            {availableChannels.map((channel) => (
              <button
                key={channel}
                type="button"
                className="channel-add-btn"
                onClick={() => onAddChannel(channel)}
              >
                {channel}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="pref-subsection">
        <div className="pref-subsection-label">Preferred time blocks</div>
        {!preferredTimeBlocks.length && <p className="editor-hint">Any time on shift</p>}
        {invalid.length > 0 && (
          <p className="editor-hint" role="alert">
            Outside shift, ignored: {invalid.join(', ')}.{' '}
            <button
              className="btn-ghost"
              type="button"
              onClick={() => onUpdate('preferredTimeBlocks', valid)}
            >
              Remove
            </button>
          </p>
        )}
        <div className="time-block-grid" role="group" aria-label="Preferred time blocks">
          {timeSlots.map((block) => {
            const isSelected = preferredTimeBlocks.includes(block);
            return (
              <button
                key={block}
                type="button"
                className={`time-block-btn${isSelected ? ' selected' : ''}`}
                disabled={!isSelected && !isSlotInShift(dispatcher, block)}
                title={isSlotInShift(dispatcher, block) ? 'Within shift' : 'Outside shift'}
                aria-pressed={isSelected}
                onClick={() => onToggleTimeBlock(block)}
              >
                {block}
              </button>
            );
          })}
        </div>
      </div>

      <div className="pref-subsection pref-flags">
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={!dispatcher.minimumRadioOnly}
            onChange={(e) => onUpdate('minimumRadioOnly', !e.target.checked)}
          />
          <span>Volunteer for extra radio</span>
        </label>

        {dispatcher.minimumRadioOnly && <p className="editor-hint">One block per shift</p>}
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={dispatcher.wantsExtraUtility ?? false}
            onChange={(e) => onUpdate('wantsExtraUtility', e.target.checked)}
          />
          <span>Volunteer for extra UT</span>
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={dispatcher.excludeFromAutoSchedule ?? false}
            onChange={(e) => onUpdate('excludeFromAutoSchedule', e.target.checked)}
          />
          <span>Exclude from auto-schedule</span>
        </label>
      </div>
    </div>
  );
};

export default DispatcherPreferencesSection;
