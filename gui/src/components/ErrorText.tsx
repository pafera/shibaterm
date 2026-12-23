import type { ReactNode } from 'react';

/**
 * A validation or backend-rejection message shown inline in a form.
 * `role="alert"` is what makes a screen reader announce it the moment it
 * appears, without the user having to find and re-read the field.
 *
 * `className` is the caller's own error styling — this only adds the role.
 */
export default function ErrorText({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className} role="alert">
      {children}
    </div>
  );
}
