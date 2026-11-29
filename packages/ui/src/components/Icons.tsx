import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement> & { size?: number };

function Icon({ size = 18, children, ...props }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      {children}
    </svg>
  );
}

export const FileIcon = (props: IconProps) => (
  <Icon {...props}><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><path d="M14 2v6h6" /></Icon>
);

export const DownloadIcon = (props: IconProps) => (
  <Icon {...props}><path d="M12 3v12" /><path d="m7 10 5 5 5-5" /><path d="M5 21h14" /></Icon>
);

export const TrashIcon = (props: IconProps) => (
  <Icon {...props}><path d="M4 7h16" /><path d="M9 7V4h6v3" /><path d="M6 7l1 14h10l1-14" /></Icon>
);

export const CloseIcon = (props: IconProps) => (
  <Icon {...props}><path d="M18 6 6 18" /><path d="m6 6 12 12" /></Icon>
);

export const CopyIcon = (props: IconProps) => (
  <Icon {...props}><rect x="9" y="9" width="12" height="12" rx="2" /><path d="M5 15V5a2 2 0 0 1 2-2h8" /></Icon>
);

export const MergeIcon = (props: IconProps) => (
  <Icon {...props}><path d="M8 3v6a4 4 0 0 0 4 4" /><path d="M16 21v-6a4 4 0 0 0-4-4" /><path d="M12 3v18" /></Icon>
);

export const SplitIcon = (props: IconProps) => (
  <Icon {...props}><path d="M12 3v6a4 4 0 0 1-4 4H4" /><path d="M12 21v-6a4 4 0 0 0 4-4h4" /><path d="M12 3v18" /></Icon>
);

export const SearchIcon = (props: IconProps) => (
  <Icon {...props}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></Icon>
);

export const PlayIcon = (props: IconProps) => (
  <Icon {...props}><path d="m8 5 11 7-11 7z" /></Icon>
);

export const StopIcon = (props: IconProps) => (
  <Icon {...props}><rect x="6" y="6" width="12" height="12" rx="1" /></Icon>
);

export const CheckIcon = (props: IconProps) => (
  <Icon {...props}><path d="m5 12 4 4L19 6" /></Icon>
);

export const AlertIcon = (props: IconProps) => (
  <Icon {...props}><path d="M12 3 2 21h20z" /><path d="M12 9v5" /><path d="M12 17.5v.5" /></Icon>
);

export const ChevronDownIcon = (props: IconProps) => (
  <Icon {...props}><path d="m6 9 6 6 6-6" /></Icon>
);
