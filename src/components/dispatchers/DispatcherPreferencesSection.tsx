import React from 'react';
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

  return (
    <div className="editor-section">
      <div className="editor-section-title">Preferences</div>

      <div className="pref-subsection">
        <div className="pref-subsection-label">Channel priority</div>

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
        <div className="time-block-grid" role="group" aria-label="Preferred time blocks">
          {timeSlots.map((block) => {
            const isSelected = preferredTimeBlocks.includes(block);
            return (
              <button
                key={block}
                type="button"
                className={`time-block-btn${isSelected ? ' selected' : ''}`}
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
            checked={dispatcher.minimumRadioOnly ?? false}
            onChange={(e) => onUpdate('minimumRadioOnly', e.target.checked)}
          />
          <span>Minimum radio only</span>
        </label>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={dispatcher.wantsExtraUtility ?? false}
            onChange={(e) => onUpdate('wantsExtraUtility', e.target.checked)}
          />
          <span>Extra utility</span>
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
