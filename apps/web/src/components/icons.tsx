import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function baseProps(size: number, props: IconProps) {
  const { size: _s, ...rest } = props;
  return {
    width: size,
    height: size,
    viewBox: "0 0 20 20",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.75,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    ...rest,
  };
}

/** Layered geometric architectural cortex + acoustic wave emblem */
export function CeceCortexMark({ size = 24, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      {...rest}
    >
      <rect
        x="2"
        y="2"
        width="24"
        height="24"
        rx="7"
        stroke="currentColor"
        strokeWidth="1.75"
      />
      <path
        d="M9.5 14C9.5 11.5147 11.5147 9.5 14 9.5C15.6 9.5 17 10.35 17.8 11.6"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <path
        d="M18.5 14C18.5 16.4853 16.4853 18.5 14 18.5C12.4 18.5 11 17.65 10.2 16.4"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
      />
      <circle cx="14" cy="14" r="1.8" fill="currentColor" />
    </svg>
  );
}

export function PhoneRingIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M5.4 3.5h2.5l1.2 3.1-1.6 1.3a9.2 9.2 0 0 0 4.6 4.6l1.3-1.6 3.1 1.2v2.5a1.5 1.5 0 0 1-1.6 1.5A12.5 12.5 0 0 1 3.9 5.1 1.5 1.5 0 0 1 5.4 3.5Z" />
      <path d="M12.5 3.8a4.2 4.2 0 0 1 3.7 3.7" />
      <path d="M12.5 6.8a1.6 1.6 0 0 1 1.2 1.2" />
    </svg>
  );
}

export function PhoneAnswerIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M5.4 3.5h2.5l1.2 3.1-1.6 1.3a9.2 9.2 0 0 0 4.6 4.6l1.3-1.6 3.1 1.2v2.5a1.5 1.5 0 0 1-1.6 1.5A12.5 12.5 0 0 1 3.9 5.1 1.5 1.5 0 0 1 5.4 3.5Z" />
    </svg>
  );
}

export function PhoneDeclineIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M3 11.4c4.1-3.3 9.9-3.3 14 0" />
      <path d="M3.2 11.6l1.6 2.1a1.2 1.2 0 0 0 1.5.3l1.8-.9" />
      <path d="M16.8 11.6l-1.6 2.1a1.2 1.2 0 0 1-1.5.3l-1.8-.9" />
    </svg>
  );
}

export function VoiceWaveIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M3.5 8.5v3" />
      <path d="M6.8 5.5v9" />
      <path d="M10 3.5v13" />
      <path d="M13.2 6.5v7" />
      <path d="M16.5 8.5v3" />
    </svg>
  );
}

export function EstateBuildingIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M3.5 17h13" />
      <path d="M5 17V5.5L10 3l5 2.5V17" />
      <path d="M8.5 8.5h.01M11.5 8.5h.01M8.5 11.5h.01M11.5 11.5h.01" />
      <path d="M9 17v-2.5h2V17" />
    </svg>
  );
}

export function WebhookPulseIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M2.5 10h3l2-5 3.2 10 2.3-5h4.5" />
    </svg>
  );
}

export function EdgeGpuIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <rect x="5.5" y="5.5" width="9" height="9" rx="2" />
      <path d="M8.5 2.5v3M11.5 2.5v3M8.5 14.5v3M11.5 14.5v3M2.5 8.5h3M2.5 11.5h3M14.5 8.5h3M14.5 11.5h3" />
    </svg>
  );
}

export function OpenAiSparkIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M10 2.5 11.9 8.1 17.5 10 11.9 11.9 10 17.5 8.1 11.9 2.5 10 8.1 8.1 10 2.5Z" />
    </svg>
  );
}

export function QuietMoonIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M15.8 12.2A6.2 6.2 0 0 1 7.8 4.2a6.4 6.4 0 1 0 8 8Z" />
    </svg>
  );
}

export function SunDaylightIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <circle cx="10" cy="10" r="3.2" />
      <path d="M10 2.5v1.6M10 15.9v1.6M2.5 10h1.6M15.9 10h1.6M4.7 4.7l1.1 1.1M14.2 14.2l1.1 1.1M15.3 4.7l-1.1 1.1M5.8 14.2l-1.1 1.1" />
    </svg>
  );
}

export function ReplayEventIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M4 10a6 6 0 1 0 1.6-4.1L4 7.5" />
      <path d="M4 4v3.5h3.5" />
    </svg>
  );
}

export function ShieldVerifiedIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M10 2.8 15.5 5v4.5c0 3.7-2.4 6.4-5.5 7.7-3.1-1.3-5.5-4-5.5-7.7V5L10 2.8Z" />
      <path d="m7.6 10.1 1.7 1.7 3.3-3.5" />
    </svg>
  );
}

export function CommandIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M7.5 7.5h5v5h-5z" />
      <path d="M7.5 7.5V5.8a1.8 1.8 0 1 0-1.8 1.7h1.8Z" />
      <path d="M12.5 7.5V5.8a1.8 1.8 0 1 1 1.8 1.7h-1.8Z" />
      <path d="M7.5 12.5v1.7a1.8 1.8 0 1 1-1.8-1.7h1.8Z" />
      <path d="M12.5 12.5v1.7a1.8 1.8 0 1 0 1.8-1.7h-1.8Z" />
    </svg>
  );
}

export function SlidersIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M3.5 6h13M3.5 10h13M3.5 14h13" />
      <circle cx="7.5" cy="6" r="1.4" fill="var(--surface)" />
      <circle cx="13" cy="10" r="1.4" fill="var(--surface)" />
      <circle cx="8.5" cy="14" r="1.4" fill="var(--surface)" />
    </svg>
  );
}

export function UsersTeamIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <circle cx="7.5" cy="7" r="2.4" />
      <path d="M3 15.8c.6-2.2 2.4-3.3 4.5-3.3s3.9 1.1 4.5 3.3" />
      <circle cx="13.8" cy="7.8" r="1.8" />
      <path d="M13.5 12.6c1.5.2 2.8 1.2 3.3 2.9" />
    </svg>
  );
}

export function LedgerIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <rect x="4" y="3" width="12" height="14" rx="2" />
      <path d="M7 7h6M7 10.2h6M7 13.4h3.8" />
    </svg>
  );
}

export function CheckIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="m4.5 10.3 3.5 3.5 7.5-7.6" />
    </svg>
  );
}

export function MicIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <rect x="7.5" y="3" width="5" height="9" rx="2.5" />
      <path d="M5 10.2a5 5 0 0 0 10 0" />
      <path d="M10 15.2v2.3" />
    </svg>
  );
}

export function VolumeOnIcon({ size = 17, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M3.5 8h3l4-3.5v11L6.5 12h-3V8Z" />
      <path d="M13.5 7.4a3.5 3.5 0 0 1 0 5.2" />
      <path d="M15.8 5.4a6.2 6.2 0 0 1 0 9.2" />
    </svg>
  );
}

export function VolumeMuteIcon({ size = 17, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M3.5 8h3l4-3.5v11L6.5 12h-3V8Z" />
      <path d="m13.5 8 4 4M17.5 8l-4 4" />
    </svg>
  );
}

export function CloseIcon({ size = 17, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="m5 5 10 10M15 5 5 15" />
    </svg>
  );
}

export function MobilePhoneIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <rect x="6" y="2.5" width="8" height="15" rx="2.2" />
      <path d="M9 5h2" />
    </svg>
  );
}

export function DesktopWindowIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <rect x="2.5" y="4" width="15" height="11.5" rx="2" />
      <path d="M2.5 7.5h15" />
    </svg>
  );
}

export function SplitDevicesIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <path d="M12.5 14.5H4.3A1.8 1.8 0 0 1 2.5 12.7V5.8A1.8 1.8 0 0 1 4.3 4h10.4a1.8 1.8 0 0 1 1.8 1.8V7" />
      <path d="M2.5 7.2h9" />
      <rect x="11.5" y="7" width="6" height="10.5" rx="1.6" />
    </svg>
  );
}
