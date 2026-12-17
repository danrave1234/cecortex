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
const workspaceGlyphs = {
  today: <path d="M2 14h16M5 17h10M5 14a5 5 0 0 1 10 0M10 2v3M3 5l2 2m12-2-2 2M1.5 10h1m15 0h1" />,
  boards: <><rect x="2" y="3" width="16" height="14" rx="2.5"/><path d="M6 7v6m4-6v3m4-3v5"/></>,
  calendar: <><rect x="2.5" y="4" width="15" height="13.5" rx="2.5"/><path d="M6 2v4m8-4v4M3 8.5h14M6 12h1m3 0h1"/></>,
  tasks: <path d="m2 5 1.5 1.5L6.5 3M10 5h8M2 11l1.5 1.5 3-3M10 11h8M10 16h6M3 16h2"/>,
  leads: <><circle cx="7.5" cy="6" r="3"/><path d="M2 17v-1a5.5 4 0 0 1 11 0v1M13 3.5a3 3 0 0 1 0 5.5m2 3a4 4 0 0 1 3 4v1"/></>,
  reports: <path d="M3 3v14h15M7 13v-3m4 3V4m4 9V7"/>,
  notes: <path d="M12 18H5a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v9l-5 5v-4a1 1 0 0 1 1-1h4M7 6h6M7 10h3"/>,
  connections: <path d="m8 6 2-2a4.25 4.25 0 0 1 6 6l-2 2M6 8l-2 2a4.25 4.25 0 0 0 6 6l2-2m-5-1 6-6"/>,
  usage: <path d="M3 16a8 8 0 1 1 14 0H3Zm7-4 4-5"/>,
  admin: <path d="m10 2 7 3v4q0 6-7 9-7-3-7-9V5l7-3Zm-3 8 2 2 4-4"/>,
  signout: <path d="M9 3H4a1 1 0 0 0-1 1v12a1 1 0 0 0 1 1h5m-1-7h10m-4-4 4 4-4 4"/>,
  menu: <>{[3,11].map(x=>[3,11].map(y=><rect key={x*20+y} x={x} y={y} width="6" height="6" rx="1.6"/>))}</>,
  voice: <path d="M2 9v2m4-6v10m4-13v16m4-12v8m4-5v2"/>,
};

export function WorkspaceIcon({ name, size = 18 }: { name: keyof typeof workspaceGlyphs; size?: number }) {
  return <svg {...baseProps(size, {})}>{workspaceGlyphs[name]}</svg>;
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

export function AccountIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...baseProps(size, props)}>
      <circle cx="10" cy="6.25" r="3.25" />
      <path d="M3.5 17c.3-3 2.7-5 6.5-5s6.2 2 6.5 5" />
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
