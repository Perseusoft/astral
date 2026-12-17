import { type Component, type JSX, Show, createEffect, createSignal } from 'solid-js';

/**
 * A page's favicon, or `fallback` (the letter badge, the generic tile) when there is none or the image does
 * not decode. `src` is the `data:image/` URL Rust fetched (`browser:page-meta`): the page's own image URL is
 * never loaded here.
 */
export const Favicon: Component<{
  src: string | null | undefined;
  size: number;
  fallback: JSX.Element;
  radius?: string;
}> = (props) => {
  const [failed, setFailed] = createSignal(false);
  createEffect(() => {
    void props.src;
    setFailed(false);
  });
  return (
    <Show when={props.src && !failed()} fallback={props.fallback}>
      <img
        data-favicon
        src={props.src!}
        alt=""
        aria-hidden="true"
        draggable={false}
        width={props.size}
        height={props.size}
        onError={() => setFailed(true)}
        style={{
          width: `${props.size}px`, height: `${props.size}px`, 'flex-shrink': '0',
          'border-radius': props.radius ?? '3px', 'object-fit': 'contain', 'pointer-events': 'none',
        }}
      />
    </Show>
  );
};
