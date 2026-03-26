import { Component, JSX, splitProps } from 'solid-js';

export type CardElevation = 'flat' | 'default' | 'elevated';
export type CardRadius = 'none' | 'small' | 'medium' | 'large';

export interface CardProps extends JSX.HTMLAttributes<HTMLDivElement> {
  elevation?: CardElevation;
  radius?: CardRadius;
  children: JSX.Element;
}

const elevationClasses: Record<CardElevation, string> = {
  flat: 'border border-gray-200 bg-white dark:border-gray-700 dark:bg-gray-800',
  default:
    'border border-gray-200 bg-white shadow-sm dark:border-gray-700 dark:bg-gray-800',
  elevated:
    'border border-gray-100 bg-white shadow-md dark:border-gray-700 dark:bg-gray-800',
};

const radiusClasses: Record<CardRadius, string> = {
  none: 'rounded-none',
  small: 'rounded',
  medium: 'rounded-lg',
  large: 'rounded-2xl',
};

/**
 * Card primitive with configurable elevation and border radius.
 * Uses Tailwind classes. Works in both light and dark mode.
 */
export const Card: Component<CardProps> = (props) => {
  const [local, rest] = splitProps(props, ['elevation', 'radius', 'children', 'class']);

  const elevation = () => local.elevation ?? 'default';
  const radius = () => local.radius ?? 'medium';

  return (
    <div
      class={`p-4 ${elevationClasses[elevation()]} ${radiusClasses[radius()]} ${local.class ?? ''}`}
      {...rest}
    >
      {local.children}
    </div>
  );
};
