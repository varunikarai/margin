/**
 * The governing check's arithmetic, line by line as the engine wrote it. When animating, the
 * lines appear in order; the deciding line (the last that is not display only) is red when the verdict refuses approval.
 */
import "./verdict.css";

const STEP = 0.14;

export function Workings({ lines, refused, animate }: { lines: string[]; refused: boolean; animate: boolean }) {
  // The line that decides: the last one, unless the engine marked lines after it as display only.
  const decides = lines.map((l) => !l.includes("[display only")).lastIndexOf(true);
  const step = lines.length > 1 ? Math.min(STEP, 1.2 / lines.length) : 0;
  return (
    <ol className={animate ? "workings workings-animate" : "workings"}>
      {lines.map((l, i) => (
        <li
          key={i}
          className={refused && i === decides ? "refused" : undefined}
          style={animate ? { animationDelay: `${(0.6 + i * step).toFixed(2)}s` } : undefined}
        >
          {l}
        </li>
      ))}
    </ol>
  );
}
