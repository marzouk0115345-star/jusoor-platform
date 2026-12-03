import React from 'react';
import { Link } from 'react-router-dom';
import { motion, useReducedMotion } from 'motion/react';
import { JUSOOR_TRANSITION } from './MotionPrimitives';

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

interface PageHeaderProps {
  title: string;
  subtitle?: string;
  kicker?: string;
  breadcrumbs?: BreadcrumbItem[];
  actions?: React.ReactNode;
}

export function PageHeader({
  title,
  subtitle,
  kicker,
  breadcrumbs,
  actions,
}: PageHeaderProps) {
  const reduced = useReducedMotion();

  return (
    <section className="jusoor-page-header">
      <div className="container-xxl py-4 py-lg-5 px-3 px-sm-4">
        {breadcrumbs && breadcrumbs.length > 0 && (
          <nav aria-label="Breadcrumb" className="mb-3">
            <ol className="flex flex-wrap items-center gap-2 text-sm text-[#64748B] m-0 p-0 list-none">
              {breadcrumbs.map((bc, idx) => (
                <React.Fragment key={`${bc.label}-${idx}`}>
                  {idx > 0 && (
                    <li aria-hidden="true" className="text-[#94A3B8]">
                      /
                    </li>
                  )}
                  <li>
                    {bc.to ? (
                      <Link
                        to={bc.to}
                        className="hover:text-[#102A43] transition-colors"
                      >
                        {bc.label}
                      </Link>
                    ) : (
                      <span className="text-[#172B4D] font-semibold">
                        {bc.label}
                      </span>
                    )}
                  </li>
                </React.Fragment>
              ))}
            </ol>
          </nav>
        )}

        <motion.div
          initial={reduced ? false : { opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          transition={JUSOOR_TRANSITION.standard}
          className="flex flex-col md:flex-row md:items-end justify-between gap-4"
        >
          <div className="space-y-2 max-w-3xl">
            {kicker && (
              <div className="text-sm font-semibold text-[#0F766E]">
                {kicker}
              </div>
            )}
            <h1
              className="jusoor-page-title m-0"
              style={{ textWrap: 'balance' }}
            >
              {title}
            </h1>
            {subtitle && (
              <p className="text-[15px] sm:text-base text-[#64748B] leading-relaxed m-0">
                {subtitle}
              </p>
            )}
          </div>
          {actions && (
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {actions}
            </div>
          )}
        </motion.div>
      </div>
    </section>
  );
}
