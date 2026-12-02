import { useRef } from 'react';

interface Props {
  /** Called continuously with the pixel movement since the drag started. */
  onDrag(delta: number): void;
  onEnd(): void;
  onStart(): void;
}

/** A thin vertical drag handle between two panes. */
export function Resizer({ onDrag, onEnd, onStart }: Props) {
  const startX = useRef(0);
  return (
    <div
      className="resizer"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        startX.current = e.clientX;
        onStart();
        document.body.classList.add('resizing');
      }}
      onPointerMove={(e) => {
        if (e.currentTarget.hasPointerCapture(e.pointerId)) onDrag(e.clientX - startX.current);
      }}
      onPointerUp={(e) => {
        e.currentTarget.releasePointerCapture(e.pointerId);
        document.body.classList.remove('resizing');
        onEnd();
      }}
    />
  );
}
