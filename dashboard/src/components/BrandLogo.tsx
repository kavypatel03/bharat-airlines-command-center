import React, { useId } from 'react';

/**
 * Bharat Airlines Brand SVG Crest matching the official royal plum (#47143D) & champagne gold (#C9A24B) artwork:
 * Rising sunburst chakra + swept triple-wing plumes + climbing jetliner contrail + flowing "भारत" + flanked "AIRLINES".
 */
export const BrandLogo: React.FC<{ variant?: 'on-purple' | 'on-ivory'; compact?: boolean }> = ({
  variant = 'on-purple',
  compact = false,
}) => {
  const uid = useId().replace(/:/g, '');
  const onPurple = variant === 'on-purple';

  return (
    <svg
      viewBox="0 0 420 200"
      className={compact ? 'h-12 w-auto select-none' : 'h-20 w-auto select-none'}
      role="img"
      aria-label="Bharat Airlines — भारत AIRLINES"
    >
      <defs>
        <linearGradient id={`cmdChampGold-${uid}`} x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F6E2A8" />
          <stop offset="45%" stopColor="#DFBC6F" />
          <stop offset="80%" stopColor="#C9A24B" />
          <stop offset="100%" stopColor="#9E7627" />
        </linearGradient>
        <radialGradient id={`cmdPlum-${uid}`} cx="50%" cy="45%" r="70%">
          <stop offset="0%" stopColor="#531747" />
          <stop offset="65%" stopColor="#47143D" />
          <stop offset="100%" stopColor="#330B2B" />
        </radialGradient>
      </defs>

      {onPurple && (
        <rect
          x="1.5"
          y="1.5"
          width="417"
          height="197"
          rx="18"
          fill={`url(#cmdPlum-${uid})`}
          stroke={`url(#cmdChampGold-${uid})`}
          strokeOpacity="0.45"
          strokeWidth="1.5"
        />
      )}

      {/* Rising Radial Chakra above Shirorekha */}
      <g
        stroke={onPurple ? `url(#cmdChampGold-${uid})` : '#47143D'}
        fill="none"
        strokeLinecap="round"
      >
        <path d="M168 62 A34 34 0 0 1 234 52" strokeWidth="2.2" />
        <circle cx="201" cy="61" r="6.5" fill={onPurple ? `url(#cmdChampGold-${uid})` : '#C9A24B'} stroke="none" />
        <line x1="201" y1="61" x2="173" y2="57" strokeWidth="1.6" />
        <line x1="201" y1="61" x2="176" y2="47" strokeWidth="1.6" />
        <line x1="201" y1="61" x2="183" y2="38" strokeWidth="1.6" />
        <line x1="201" y1="61" x2="192" y2="31" strokeWidth="1.6" />
        <line x1="201" y1="61" x2="202" y2="29" strokeWidth="1.6" />
        <line x1="201" y1="61" x2="212" y2="31" strokeWidth="1.6" />
        <line x1="201" y1="61" x2="221" y2="37" strokeWidth="1.6" />
        <line x1="201" y1="61" x2="228" y2="45" strokeWidth="1.6" />
      </g>

      {/* Sweeping Wing Plumes & Climbing Jet Contrail */}
      <g fill={onPurple ? `url(#cmdChampGold-${uid})` : '#C9A24B'}>
        <path d="M148 63 L210 63 C244 63, 274 42, 304 16 C294 34, 275 49, 250 57 L206 64 Z" />
        <path d="M214 63 C246 61, 274 51, 294 35 C280 49, 260 59, 232 63 Z" />
        <path d="M220 65 C252 63, 278 57, 292 47 C276 58, 254 64, 224 66 Z" />
      </g>
      <path
        d="M210 64 C264 64, 314 54, 354 31"
        fill="none"
        stroke={onPurple ? `url(#cmdChampGold-${uid})` : '#C9A24B'}
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <g
        transform="translate(362, 24) rotate(-32) scale(0.95)"
        fill={onPurple ? `url(#cmdChampGold-${uid})` : '#47143D'}
      >
        <path d="M-12 0 L8 -2 L14 0 L8 2 Z" />
        <path d="M-2 -1 L-6 -12 L-1 -12 L4 -1 Z" />
        <path d="M-2 1 L-6 12 L-1 12 L4 1 Z" />
        <path d="M-9 -1 L-13 -5 L-10 -5 L-6 -1 Z" />
        <path d="M-9 1 L-13 5 L-10 5 L-6 1 Z" />
      </g>

      {/* Flowing Devanagari Calligraphy भारत */}
      <text
        x="200"
        y="138"
        textAnchor="middle"
        fontFamily="'Amita', 'Rozha One', 'Noto Serif Devanagari', serif"
        fontSize="84"
        fontWeight="700"
        fill={onPurple ? `url(#cmdChampGold-${uid})` : '#47143D'}
      >
        भारत
      </text>

      {/* Flanking Horizontal Lines + Wide-Spaced AIRLINES */}
      <line
        x1="76"
        y1="168"
        x2="128"
        y2="168"
        stroke={onPurple ? `url(#cmdChampGold-${uid})` : '#C9A24B'}
        strokeWidth="1.3"
        strokeOpacity="0.85"
      />
      <text
        x="210"
        y="173"
        textAnchor="middle"
        fontFamily="'Plus Jakarta Sans', sans-serif"
        fontSize="14"
        fontWeight="600"
        letterSpacing="8.5"
        fill={onPurple ? `url(#cmdChampGold-${uid})` : '#47143D'}
      >
        AIRLINES
      </text>
      <line
        x1="292"
        y1="168"
        x2="344"
        y2="168"
        stroke={onPurple ? `url(#cmdChampGold-${uid})` : '#C9A24B'}
        strokeWidth="1.3"
        strokeOpacity="0.85"
      />
    </svg>
  );
};
