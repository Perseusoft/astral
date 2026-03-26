import { Component, JSX, Show, splitProps, createUniqueId } from 'solid-js';

export interface InputProps extends JSX.InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

/**
 * Text input primitive with optional label and error state.
 * Uses Tailwind classes. Works in both light and dark mode.
 */
export const Input: Component<InputProps> = (props) => {
  const [local, rest] = splitProps(props, ['label', 'error', 'class', 'id']);

  const inputId = local.id ?? createUniqueId();

  const hasError = () => !!local.error;

  const inputClasses = () =>
    `block w-full rounded-md border px-3 py-2 text-sm shadow-sm transition-colors placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50 dark:bg-gray-800 dark:text-gray-100 dark:placeholder:text-gray-500 ${
      hasError()
        ? 'border-red-500 text-red-900 focus:border-red-500 focus:ring-red-500 dark:border-red-400 dark:text-red-300'
        : 'border-gray-300 text-gray-900 focus:border-indigo-500 focus:ring-indigo-500 dark:border-gray-600'
    } ${local.class ?? ''}`;

  return (
    <div class="flex flex-col gap-1.5">
      <Show when={local.label}>
        <label
          for={inputId}
          class="text-sm font-medium text-gray-700 dark:text-gray-300"
        >
          {local.label}
        </label>
      </Show>

      <input
        id={inputId}
        class={inputClasses()}
        aria-invalid={hasError()}
        aria-describedby={hasError() ? `${inputId}-error` : undefined}
        {...rest}
      />

      <Show when={hasError()}>
        <p
          id={`${inputId}-error`}
          class="text-xs text-red-600 dark:text-red-400"
          role="alert"
        >
          {local.error}
        </p>
      </Show>
    </div>
  );
};
