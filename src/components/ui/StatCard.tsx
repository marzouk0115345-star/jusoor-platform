import { AnimatedNumber } from './MotionPrimitives';

interface StatCardProps {
  label: string;
  value: string | number;
  sublabel?: string;
  icon?: string;
  accent?: 'navy' | 'blue' | 'teal' | 'amber';
}

const ACCENT_ICON: Record<NonNullable<StatCardProps['accent']>, string> = {
  navy: 'bg-[#EEF4FA] text-[#102A43]',
  blue: 'bg-[#EAF4F8] text-[#247BA0]',
  teal: 'bg-[#E8F8F5] text-[#0F766E]',
  amber: 'bg-[#FEF3C7] text-[#B45309]',
};

export function StatCard({
  label,
  value,
  sublabel,
  icon,
  accent = 'navy',
}: StatCardProps) {
  const isLongValue = typeof value === 'string' && value.length > 10;

  return (
    <div className="jusoor-card jusoor-card-interactive p-4 sm:p-5 h-full flex items-start justify-between gap-3.5">
      <div className="space-y-1.5 min-w-0">
        <div className="text-sm font-semibold text-[#64748B] leading-snug">{label}</div>
        <div
          className={`font-mono-num font-bold text-[#102A43] ${
            isLongValue ? 'text-lg sm:text-xl leading-snug' : 'text-2xl sm:text-[26px] leading-tight'
          }`}
        >
          <AnimatedNumber value={value} />
        </div>
        {sublabel && (
          <div className="text-sm text-[#64748B] tabular-nums leading-snug">
            {sublabel}
          </div>
        )}
      </div>
      {icon && (
        <div
          className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-transform duration-200 ${ACCENT_ICON[accent]}`}
          aria-hidden="true"
        >
          <i className={`bi ${icon} text-xl`} />
        </div>
      )}
    </div>
  );
}
