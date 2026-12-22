import React from 'react';

interface CircularGaugeProps {
  value: number;
  max: number;
  label: string;
  unit?: string;
  displayValue?: string;
  statusText: string;
  accentColor: string;
  trackColor?: string;
  subtitle?: string;
  size?: number;
}

export const CircularGauge: React.FC<CircularGaugeProps> = ({
  value,
  max,
  label,
  unit = '',
  displayValue,
  statusText,
  accentColor,
  trackColor = '#1E222A',
  subtitle,
  size = 152,
}) => {
  const strokeWidth = 10;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clampedRatio = Math.min(1, Math.max(0, value / Math.max(1, max)));
  const dashOffset = circumference * (1 - clampedRatio);
  const shownText = displayValue ?? String(value);

  return (
    <div className="flex flex-col items-center">
      <div className="relative flex items-center justify-center" style={{ width: size, height: size }}>
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="-rotate-90"
          role="img"
          aria-label={`${label}: ${shownText}${displayValue ? '' : unit} (${statusText})`}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={trackColor}
            strokeWidth={strokeWidth}
          />
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={accentColor}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={dashOffset}
            style={{ transition: 'stroke-dashoffset 450ms cubic-bezier(0.16, 1, 0.3, 1)' }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-3">
          <span className="font-mono text-3xl font-semibold tracking-tight text-[#F2F4F7] tabular-nums leading-none">
            {shownText}
            {!displayValue && unit && (
              <span className="text-base font-normal text-[#94A3B8] ml-0.5">{unit}</span>
            )}
          </span>
          <span
            className="mt-1.5 text-xs font-medium tracking-wide"
            style={{ color: accentColor }}
          >
            {statusText}
          </span>
        </div>
      </div>
      <div className="mt-3 text-center">
        <p className="text-sm font-semibold text-[#F2F4F7]">{label}</p>
        {subtitle && <p className="text-xs text-[#94A3B8] mt-0.5 tabular-nums">{subtitle}</p>}
      </div>
    </div>
  );
};
