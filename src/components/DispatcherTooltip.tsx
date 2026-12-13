import React, { useState, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { ExtendedDispatcher } from '../appTypes';
import '../styles/tooltip.css';

interface Props {
  dispatcher?: ExtendedDispatcher;
  children: React.ReactNode;
  effectiveShift?: string;
  status?: 'error' | 'warning' | 'info';
  statusReason?: string;
  hidden?: boolean;
}

const DispatcherTooltip: React.FC<Props> = ({
  dispatcher,
  children,
  effectiveShift,
  status,
  statusReason,
  hidden,
}) => {
  const [isVisible, setIsVisible] = useState(false);
  const [placement, setPlacement] = useState<{ x: number; y: number; below: boolean }>({
    x: 0,
    y: 0,
    below: false,
  });
  const containerRef = useRef<HTMLDivElement>(null);

  const showForElement = useCallback((el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    const tooltipWidth = 260;
    const margin = 12;
    const rawX = rect.left + rect.width / 2;
    const clampedX = Math.max(
      tooltipWidth / 2 + margin,
      Math.min(window.innerWidth - tooltipWidth / 2 - margin, rawX)
    );
    const openBelow = rect.top < 150;
    setPlacement({
      x: clampedX,
      y: openBelow ? rect.bottom + 8 : rect.top - 8,
      below: openBelow,
    });
    setIsVisible(true);
  }, []);

  const handleMouseEnter = (e: React.MouseEvent<HTMLDivElement>) => {
    showForElement(e.currentTarget);
  };

  const handleMouseLeave = () => {
    setIsVisible(false);
  };

  const handleFocus = (e: React.FocusEvent<HTMLDivElement>) => {
    showForElement(e.currentTarget);
  };

  const handleBlur = (e: React.FocusEvent<HTMLDivElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setIsVisible(false);
    }
  };

  const formatList = (items: string[] | undefined, fallback = 'Any') => {
    if (!items || items.length === 0) return fallback;
    return items.join(', ');
  };

  return (
    <div
      ref={containerRef}
      className="dispatcher-tooltip-container"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {children}
      {dispatcher && !hidden && isVisible &&
        createPortal(
          <div
            className={`dispatcher-tooltip${placement.below ? ' below' : ''}`}
            role="tooltip"
            style={{
              position: 'fixed',
              left: placement.x,
              top: placement.y,
              transform: placement.below ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
              zIndex: 1200,
            }}
          >
            {statusReason && (
              <div className={`tooltip-status ${status || ''}`}>
                {statusReason}
              </div>
            )}
            <div className="tooltip-header">
              <strong>{dispatcher.name || dispatcher.id}</strong>
              {dispatcher.name && dispatcher.id && (
                <span className="tooltip-id">{dispatcher.id}</span>
              )}
            </div>
            <div className="tooltip-content">
              <div className="tooltip-row">
                <span className="tooltip-label">Work days</span>
                <span className="tooltip-value">{formatList(dispatcher.workDays, 'All days')}</span>
              </div>
              {(effectiveShift || dispatcher.shift) && (
                <div className="tooltip-row">
                  <span className="tooltip-label">Shift</span>
                  <span className="tooltip-value">{effectiveShift || dispatcher.shift}</span>
                </div>
              )}
              <div className="tooltip-row">
                <span className="tooltip-label">Channels</span>
                <span className="tooltip-value">{formatList(dispatcher.preferredChannels)}</span>
              </div>
              <div className="tooltip-row">
                <span className="tooltip-label">Times</span>
                <span className="tooltip-value">{formatList(dispatcher.preferredTimeBlocks)}</span>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

export default DispatcherTooltip;
