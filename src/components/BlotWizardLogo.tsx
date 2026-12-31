import React, { useId } from 'react';

export interface BlotWizardLogoProps {
  size?: number;
  variant?: 'mark' | 'squircle';
  theme?: 'light' | 'dark';
  className?: string;
}

const LEFT_HALF_POLY = 'M0 0 L44.34 0 L25.64 64 L0 64 Z';
const RIGHT_HALF_POLY = 'M44.34 0 L64 0 L64 64 L25.64 64 Z';
const HAT_CONE = 'M11.0 50.8 L38.5 20.0 L48.0 50.8 Z';
const FLUOR_STAR =
  'M40.10,10.70 L41.27,14.43 L45.00,15.60 L41.27,16.77 L40.10,20.50 L38.93,16.77 L35.20,15.60 L38.93,14.43 Z';

export const BlotWizardLogo: React.FC<BlotWizardLogoProps> = ({
  size = 30,
  variant = 'mark',
  theme = 'light',
  className = '',
}) => {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');

  const isSquircle = variant === 'squircle';
  // Squircle uses the crisp Light Lab Split palette so it pops in both light & dark modals/tabs.
  const useDarkPalette = !isSquircle && theme === 'dark';

  const coneLeftFill = useDarkPalette ? '#2b374b' : '#15181e';
  const coneRightFill = '#ffffff';
  const brimLeftFill = useDarkPalette ? '#334155' : '#1e2430';
  const brimRightFill = '#eef2f6';
  const leftRimStroke = useDarkPalette ? '#e2e8f0' : '#18202c';
  const rightRimStroke = useDarkPalette ? '#cbd5e1' : '#18202c';
  const lightHatRim = '#cbd5e1';
  const axisColor = '#1d6fd8';
  const redFill = '#f43f5e';
  const greenFill = '#34d399';
  const abHeavy = useDarkPalette ? '#e2e8f0' : '#18202c';
  const abLight = useDarkPalette ? '#60a5fa' : '#1d6fd8';
  const mwTickColor = useDarkPalette ? '#cbd5e1' : '#18202c';
  const sparkColor = useDarkPalette ? '#fbbf24' : '#f59e0b';
  const sparkStroke = useDarkPalette ? '#101522' : '#ffffff';

  const coreHat = (
    <>
      {/* Horizontal flat oval brim (split along tilted median) */}
      <g clipPath={`url(#${uid}_brim)`}>
        <path d={LEFT_HALF_POLY} fill={brimLeftFill} />
        <path d={RIGHT_HALF_POLY} fill={brimRightFill} />
      </g>
      <ellipse
        cx="29.5"
        cy="52.0"
        rx="23.5"
        ry="4.2"
        fill="none"
        stroke={leftRimStroke}
        strokeWidth="2.0"
        clipPath={`url(#${uid}_lh)`}
      />
      <ellipse
        cx="29.5"
        cy="52.0"
        rx="23.5"
        ry="4.2"
        fill="none"
        stroke={rightRimStroke}
        strokeWidth="2.0"
        clipPath={`url(#${uid}_rh)`}
      />

      {/* Skewed AstroWizard cone (all internals clipped flush to cone outline) */}
      <g clipPath={`url(#${uid}_cone)`}>
        <path d={LEFT_HALF_POLY} fill={coneLeftFill} />
        <path d={RIGHT_HALF_POLY} fill={coneRightFill} />

        {/* Left Half: Pure raw 2-lane fluorescence bands (no strip lines) */}
        <rect x="24.1" y="35.0" width="3.8" height="4.0" rx="1.3" fill={redFill} />
        <rect x="28.7" y="35.0" width="3.8" height="4.0" rx="1.3" fill={redFill} opacity="0.42" />
        <rect x="21.3" y="43.4" width="3.8" height="4.0" rx="1.3" fill={greenFill} opacity="0.96" />
        <rect x="25.9" y="43.4" width="3.8" height="4.0" rx="1.3" fill={greenFill} opacity="0.96" />

        {/* Right Half: Two B&W cropped blot strips clipped flush at axis & steep right hat edge */}
        <g clipPath={`url(#${uid}_rh)`}>
          <rect x="29.0" y="33.3" width="23.0" height="7.4" fill="#ffffff" />
          <line x1="29.0" y1="33.3" x2="52.0" y2="33.3" stroke="#18202c" strokeWidth="1.4" />
          <line x1="29.0" y1="40.7" x2="52.0" y2="40.7" stroke="#18202c" strokeWidth="1.4" />
          <rect x="34.4" y="35.0" width="3.8" height="4.0" rx="1.2" fill="#18202c" />
          <rect x="39.0" y="35.0" width="3.8" height="4.0" rx="1.2" fill="#18202c" opacity="0.38" />

          <rect x="27.0" y="41.7" width="25.0" height="7.4" fill="#ffffff" />
          <line x1="27.0" y1="41.7" x2="52.0" y2="41.7" stroke="#18202c" strokeWidth="1.4" />
          <line x1="27.0" y1="49.1" x2="52.0" y2="49.1" stroke="#18202c" strokeWidth="1.4" />
          <rect x="32.1" y="43.4" width="3.8" height="4.0" rx="1.2" fill="#18202c" opacity="0.95" />
          <rect x="36.7" y="43.4" width="3.8" height="4.0" rx="1.2" fill="#18202c" opacity="0.95" />
        </g>
      </g>

      {/* Cone outer strokes */}
      <path d="M29.5 50.8 L11.0 50.8 L38.5 20.0" fill="none" stroke={leftRimStroke} strokeWidth="2.1" strokeLinejoin="round" />
      <path d="M38.5 20.0 L48.0 50.8 L29.5 50.8" fill="none" stroke={rightRimStroke} strokeWidth="2.1" strokeLinejoin="round" />

      {/* Crisp light rim line separating cone from dark brim on left half */}
      <line x1="12.0" y1="50.8" x2="29.5" y2="50.8" stroke={lightHatRim} strokeWidth="1.35" opacity="0.9" />

      {/* Clean, unbroken tilted cobalt separator line (no ruler ticks) */}
      <line x1="38.5" y1="20.0" x2="28.1" y2="55.6" stroke={axisColor} strokeWidth="2.0" strokeLinecap="round" />

      {/* Subtle numberless MW marker ticks beside right-side B&W blot strips */}
      <g stroke={mwTickColor} strokeWidth="1.4" strokeLinecap="round">
        <line x1="43.3" y1="35.4" x2="46.2" y2="35.4" />
        <line x1="44.3" y1="38.8" x2="47.2" y2="38.8" />
        <line x1="45.8" y1="43.8" x2="48.7" y2="43.8" />
        <line x1="46.9" y1="47.2" x2="49.8" y2="47.2" />
      </g>

      {/* Large Y-shaped IgG antibody with amber-gold fluorophore on the heavy-chain Fc stem */}
      <g strokeLinecap="round" strokeLinejoin="round" fill="none">
        <line x1="38.5" y1="20.4" x2="41.4" y2="10.4" stroke={abHeavy} strokeWidth="2.6" />
        <line x1="41.4" y1="10.4" x2="35.1" y2="4.4" stroke={abHeavy} strokeWidth="2.4" />
        <line x1="41.4" y1="10.4" x2="48.8" y2="6.4" stroke={abHeavy} strokeWidth="2.4" />
        <line x1="37.2" y1="9.6" x2="33.3" y2="6.6" stroke={abLight} strokeWidth="1.6" />
        <line x1="44.2" y1="11.1" x2="48.8" y2="8.8" stroke={abLight} strokeWidth="1.6" />
      </g>
      <path d={FLUOR_STAR} fill={sparkColor} stroke={sparkStroke} strokeWidth="0.65" />
    </>
  );

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 64 64"
      width={size}
      height={size}
      shapeRendering="geometricPrecision"
      className={`block ${className}`}
      aria-hidden="true"
    >
      <defs>
        {isSquircle && (
          <clipPath id={`${uid}_sq`}>
            <rect x="2" y="2" width="60" height="60" rx="14" />
          </clipPath>
        )}
        <clipPath id={`${uid}_cone`}>
          <path d={HAT_CONE} />
        </clipPath>
        <clipPath id={`${uid}_brim`}>
          <ellipse cx="29.5" cy="52.0" rx="23.5" ry="4.2" />
        </clipPath>
        <clipPath id={`${uid}_lh`}>
          <path d={LEFT_HALF_POLY} />
        </clipPath>
        <clipPath id={`${uid}_rh`}>
          <path d={RIGHT_HALF_POLY} />
        </clipPath>
      </defs>

      {isSquircle ? (
        <>
          <g clipPath={`url(#${uid}_sq)`}>
            <path d={LEFT_HALF_POLY} fill="#dce3ee" />
            <path d={RIGHT_HALF_POLY} fill="#ffffff" />
            <line x1="44.34" y1="0" x2="25.64" y2="64" stroke="#1d6fd8" strokeWidth="1.6" />
            <g transform="translate(3.4 3.2) scale(0.90)">{coreHat}</g>
          </g>
          <rect x="2" y="2" width="60" height="60" rx="14" fill="none" stroke="rgba(24,32,44,0.18)" strokeWidth="1" />
        </>
      ) : (
        <g transform="translate(1.0 0.8) scale(0.96)">{coreHat}</g>
      )}
    </svg>
  );
};
