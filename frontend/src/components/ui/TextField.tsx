import { forwardRef, useId } from "react";
import type { InputHTMLAttributes } from "react";
import clsx from "clsx";

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  error?: string;
}

export const TextField = forwardRef<HTMLInputElement, FieldProps>(
  ({ label, error, className, id, ...props }, ref) => {
    const generatedId = useId();
    const fieldId = id ?? props.name ?? generatedId;
    return (
      <div className="flex flex-col gap-1.5">
        <label htmlFor={fieldId} className="text-sm font-medium text-ink-900">
          {label}
        </label>
        <input
          ref={ref}
          id={fieldId}
          className={clsx(
            "rounded-control border px-4 min-h-[48px] text-base text-ink-900 placeholder:text-ink-600 bg-white",
            "transition-colors duration-150 focus:outline-none focus:ring-2 focus:ring-primary-500/30 focus:border-primary-500",
            error ? "border-ink-900" : "border-stone-200",
            className
          )}
          aria-invalid={!!error}
          aria-describedby={error ? `${fieldId}-error` : undefined}
          {...props}
        />
        {error && (
          <p id={`${fieldId}-error`} className="text-xs font-medium text-ink-900">
            Error: {error}
          </p>
        )}
      </div>
    );
  }
);
TextField.displayName = "TextField";
