import React from 'react';

interface GearTrackLogoProps {
  size?: number;
  spinning?: boolean;
  className?: string;
  title?: string;
}

export function GearTrackLogo({
  size = 32,
  spinning = false,
  className = '',
  title = 'GEAR TRACK',
}: GearTrackLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label={title}
    >
      {/* Outer dark navy-slate location pin silhouette */}
      <path
        d="M32 3C18.745 3 8 13.745 8 27c0 15.8 18.2 31.1 22.4 34.4a2.6 2.6 0 0 0 3.2 0C37.8 58.1 56 42.8 56 27 56 13.745 45.255 3 32 3Z"
        fill="#161c2d"
      />

      {/* Four emerald-teal QR-scanner corner brackets inside the pin head */}
      <path
        d="M17 18v-4.5c0-.83.67-1.5 1.5-1.5H23M41 12h4.5c.83 0 1.5.67 1.5 1.5V18M17 34v4.5c0 .83.67 1.5 1.5 1.5H23M47 34v4.5c0 .83-.67 1.5-1.5 1.5H41"
        stroke="#10b981"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />

      {/* Crisp white 8-tooth mechanical gear centered at (32, 26) */}
      <path
        className={spinning ? 'gear-track-logo-gear' : undefined}
        d="M29.7 13.5h4.6l.85 3.1a9.8 9.8 0 0 1 2.25.93l2.8-1.6 3.25 3.25-1.6 2.8c.38.71.7 1.47.93 2.25l3.1.85v4.6l-3.1.85a9.8 9.8 0 0 1-.93 2.25l1.6 2.8-3.25 3.25-2.8-1.6a9.8 9.8 0 0 1-2.25.93l-.85 3.1h-4.6l-.85-3.1a9.8 9.8 0 0 1-2.25-.93l-2.8 1.6-3.25-3.25 1.6-2.8a9.8 9.8 0 0 1-.93-2.25l-3.1-.85v-4.6l3.1-.85c.23-.78.55-1.54.93-2.25l-1.6-2.8 3.25-3.25 2.8 1.6c.71-.38 1.47-.7 2.25-.93l.85-3.1Z"
        fill="#ffffff"
      />

      {/* Center cutout */}
      <circle cx="32" cy="26" r="7.5" fill="#161c2d" />

      {/* Emerald-teal wrench inside gear cutout */}
      <path
        d="M35.2 21.4a3.4 3.4 0 0 0-4.3 3.9l-3.5 3.5a1.25 1.25 0 0 0 1.77 1.77l3.5-3.5a3.4 3.4 0 0 0 3.9-4.3l-1.6 1.6-1.37-.37-.37-1.37 1.97-1.23Z"
        fill="#10b981"
      />
    </svg>
  );
}
