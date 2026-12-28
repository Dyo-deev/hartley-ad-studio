import { useId, type ReactNode } from 'react';

export interface IconProps {
  size?: number;
  className?: string;
}

function Svg({
  size = 20,
  className,
  children,
  strokeWidth = 1.8,
}: IconProps & { children: ReactNode; strokeWidth?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      {children}
    </svg>
  );
}

export function LogoMark({ size = 40, className }: IconProps) {
  const id = useId();
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" className={className}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop stopColor="#FFA56A" />
          <stop offset="1" stopColor="#FF6529" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="15" fill={`url(#${id})`} />
      <path d="M19.5 14.8c0-1.1 1.2-1.8 2.1-1.2l12.6 8.2c.9.6.9 1.8 0 2.4l-12.6 8.2c-.9.6-2.1-.1-2.1-1.2V14.8Z" fill="#231007" />
      <circle cx="13.5" cy="12.5" r="2.4" fill="#FFF7EC" fillOpacity="0.92" />
    </svg>
  );
}

export const IconBag = (p: IconProps) => (
  <Svg {...p}>
    <path d="M6 8h12l1 12H5L6 8Z" />
    <path d="M9 8V6.5a3 3 0 0 1 6 0V8" />
  </Svg>
);

export const IconUser = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="8" r="3.6" />
    <path d="M5 20c.6-3.6 3.3-5.4 7-5.4s6.4 1.8 7 5.4" />
  </Svg>
);

export const IconScript = (p: IconProps) => (
  <Svg {...p}>
    <path d="M7 3.5h7l4 4V20a.5.5 0 0 1-.5.5h-10A.5.5 0 0 1 7 20V4a.5.5 0 0 1 .5-.5Z" />
    <path d="M14 3.5V8h4.5M10 12h5M10 15.5h5" />
  </Svg>
);

export const IconWand = (p: IconProps) => (
  <Svg {...p}>
    <path d="m5 19 10.5-10.5M13.5 6.5l4 4" />
    <path d="M18.5 3.5v3M17 5h3M6.5 4.5v2.5M5.25 5.75h2.5M19 13.5v2.5M17.75 14.75h2.5" />
  </Svg>
);

export const IconScissors = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="6.5" cy="7" r="2.5" />
    <circle cx="6.5" cy="17" r="2.5" />
    <path d="M8.7 8.4 19.5 17M8.7 15.6 19.5 7" />
  </Svg>
);

export const IconShield = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 3.5 19 6v5.4c0 4.3-2.8 7.4-7 9.1-4.2-1.7-7-4.8-7-9.1V6l7-2.5Z" />
    <path d="m9 12 2.2 2.2L15.4 10" />
  </Svg>
);

export const IconHistory = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4L4.5 8.8" />
    <path d="M4.5 4.8v4h4M12 8v4.4l2.8 1.7" />
  </Svg>
);

export const IconPlus = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M5 12h14" />
  </Svg>
);

export const IconUpload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 15V4.5M7.5 9 12 4.5 16.5 9" />
    <path d="M5 14.5v3.2c0 1 .8 1.8 1.8 1.8h10.4c1 0 1.8-.8 1.8-1.8v-3.2" />
  </Svg>
);

export const IconX = (p: IconProps) => (
  <Svg {...p}>
    <path d="m6 6 12 12M18 6 6 18" />
  </Svg>
);

export const IconCheck = (p: IconProps) => (
  <Svg {...p} strokeWidth={2.2}>
    <path d="m5 12.5 4.4 4.4L19 7" />
  </Svg>
);

export const IconTrash = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 7h15M9.5 7V4.8h5V7M7 7l.8 12.2h8.4L17 7M10.2 10.5v5.5M13.8 10.5v5.5" />
  </Svg>
);

export const IconCopy = (p: IconProps) => (
  <Svg {...p}>
    <rect x="8.5" y="8.5" width="11" height="11.5" rx="2" />
    <path d="M15.5 8.5V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2.5" />
  </Svg>
);

export const IconArrowLeft = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19 12H5M11 6l-6 6 6 6" />
  </Svg>
);

export const IconArrowRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="M5 12h14M13 6l6 6-6 6" />
  </Svg>
);

export const IconArrowUp = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>
);

export const IconArrowDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 5v14M6 13l6 6 6-6" />
  </Svg>
);

export const IconPlay = ({ size = 20, className }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M8 5.6c0-.8.9-1.3 1.6-.9l9.3 6.4c.6.4.6 1.4 0 1.8l-9.3 6.4c-.7.4-1.6-.1-1.6-.9V5.6Z" />
  </svg>
);

export const IconPause = ({ size = 20, className }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <rect x="6.5" y="5" width="4" height="14" rx="1.2" />
    <rect x="13.5" y="5" width="4" height="14" rx="1.2" />
  </svg>
);

export const IconRestart = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4.5 12a7.5 7.5 0 1 0 2.3-5.4L4.5 8.8" />
    <path d="M4.5 4.8v4h4" />
  </Svg>
);

export const IconMusic = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 18V6.5l10-2v11" />
    <ellipse cx="6.5" cy="18" rx="2.5" ry="2.2" />
    <ellipse cx="16.5" cy="15.5" rx="2.5" ry="2.2" />
  </Svg>
);

export const IconLock = (p: IconProps) => (
  <Svg {...p}>
    <rect x="5" y="10.5" width="14" height="10" rx="2.2" />
    <path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5M12 14.5v2.5" />
  </Svg>
);

export const IconAlert = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 4.2 21 19.5H3L12 4.2Z" />
    <path d="M12 10v4.2M12 17.1v.1" />
  </Svg>
);

export const IconExternal = (p: IconProps) => (
  <Svg {...p}>
    <path d="M13.5 5H19v5.5M19 5l-8 8" />
    <path d="M10 6.5H6.8A1.8 1.8 0 0 0 5 8.3v8.9A1.8 1.8 0 0 0 6.8 19h8.9a1.8 1.8 0 0 0 1.8-1.8V14" />
  </Svg>
);

export const IconRefresh = (p: IconProps) => (
  <Svg {...p}>
    <path d="M19.5 8.5A8 8 0 0 0 5.3 7L4 8.8M4.5 15.5A8 8 0 0 0 18.7 17l1.3-1.8" />
    <path d="M4 4.8v4h4M20 19.2v-4h-4" />
  </Svg>
);

export const IconSparkle = ({ size = 20, className }: IconProps) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" className={className}>
    <path d="M11 3.2c.2-.6 1-.6 1.2 0l1.6 4.7c.1.2.2.4.5.5l4.6 1.6c.6.2.6 1 0 1.2l-4.6 1.6c-.3.1-.4.2-.5.5l-1.6 4.7c-.2.6-1 .6-1.2 0l-1.6-4.7a.8.8 0 0 0-.5-.5l-4.6-1.6c-.6-.2-.6-1 0-1.2l4.6-1.6c.3-.1.4-.2.5-.5L11 3.2Z" />
    <path d="M18.6 15.4c.1-.3.5-.3.6 0l.6 1.7c0 .1.1.2.2.2l1.7.6c.3.1.3.5 0 .6l-1.7.6c-.1 0-.2.1-.2.2l-.6 1.7c-.1.3-.5.3-.6 0l-.6-1.7a.4.4 0 0 0-.2-.2l-1.7-.6c-.3-.1-.3-.5 0-.6l1.7-.6c.1 0 .2-.1.2-.2l.6-1.7Z" />
  </svg>
);

export const IconFilm = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="5.5" width="17" height="13" rx="2.4" />
    <path d="M8 5.5v13M16 5.5v13M3.5 9.5h4.5M3.5 14.5h4.5M16 9.5h4.5M16 14.5h4.5" />
  </Svg>
);

export const IconCamera = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 8.5h3l1.4-2h7.2L17 8.5h3a.5.5 0 0 1 .5.5v9a1.5 1.5 0 0 1-1.5 1.5H5A1.5 1.5 0 0 1 3.5 18V9a.5.5 0 0 1 .5-.5Z" />
    <circle cx="12" cy="13.5" r="3.3" />
  </Svg>
);

export const IconInfo = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 11v5M12 7.8v.1" />
  </Svg>
);

export const IconClock = (p: IconProps) => (
  <Svg {...p}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 1.8" />
  </Svg>
);

export const IconVolume = (p: IconProps) => (
  <Svg {...p}>
    <path d="M4 9.5h3l4-3.5v12l-4-3.5H4v-5Z" />
    <path d="M14.5 9a4.2 4.2 0 0 1 0 6M17.2 6.5a7.7 7.7 0 0 1 0 11" />
  </Svg>
);

export const IconImage = (p: IconProps) => (
  <Svg {...p}>
    <rect x="3.5" y="4.5" width="17" height="15" rx="2.4" />
    <circle cx="8.5" cy="9.5" r="1.5" />
    <path d="m5 17 4.7-4.7 3.3 3.2 2.4-2.2 3.6 3.7" />
  </Svg>
);

export const IconDownload = (p: IconProps) => (
  <Svg {...p}>
    <path d="M12 4.5v10M7.8 10.5 12 14.7l4.2-4.2M5 19.5h14" />
  </Svg>
);

export const IconExpand = (p: IconProps) => (
  <Svg {...p}>
    <path d="M9 4.5H4.5V9M15 4.5h4.5V9M9 19.5H4.5V15M15 19.5h4.5V15" />
  </Svg>
);

export const IconChevronDown = (p: IconProps) => (
  <Svg {...p}>
    <path d="m6 9 6 6 6-6" />
  </Svg>
);

export const IconChevronRight = (p: IconProps) => (
  <Svg {...p}>
    <path d="m9 6 6 6-6 6" />
  </Svg>
);

export const IconFolder = (p: IconProps) => (
  <Svg {...p}>
    <path d="M3.5 7.2c0-1 .8-1.7 1.7-1.7h4l2 2.2h7.6c1 0 1.7.8 1.7 1.7v7.4c0 1-.8 1.7-1.7 1.7H5.2c-1 0-1.7-.7-1.7-1.7V7.2Z" />
  </Svg>
);
