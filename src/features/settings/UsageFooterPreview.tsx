/** A drawing of each usage-footer layout (Settings → Interface → Usage), so the choice is made by
 * eye like the project styles; `currentColor` strokes, 36×28 like `RailGroupPreview`. */

import type { UsageFooterStyle } from "../usage/usageFooterStyle";

function Line({ x, y, w, solid = false }: { x: number; y: number; w: number; solid?: boolean }) {
  return (
    <rect
      x={x}
      y={y}
      width={w}
      height="2"
      rx="1"
      fill="currentColor"
      opacity={solid ? undefined : 0.45}
    />
  );
}

function Pill({ x, y, w = 7, h = 4 }: { x: number; y: number; w?: number; h?: number }) {
  return (
    <rect
      x={x}
      y={y}
      width={w}
      height={h}
      rx={h / 2}
      fill="none"
      stroke="currentColor"
      opacity="0.7"
    />
  );
}

export function UsageFooterPreview({ style }: { style: UsageFooterStyle }): React.JSX.Element {
  return (
    <svg
      className="settings-menu__preview"
      width="36"
      height="28"
      viewBox="0 0 36 28"
      fill="none"
      aria-hidden="true"
    >
      {style === "summary" && (
        <>
          <path d="M2.5 3l2.5 2-2.5 2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          <Line x={8} y={4} w={9} solid />
          <Pill x={20.5} y={2.5} w={6} h={5} />
          <Pill x={28.5} y={2.5} w={6} h={5} />
          <path d="M2 11.5l2 2.5 2-2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" />
          <Line x={8} y={12} w={9} solid />
          <Pill x={20.5} y={10.5} w={6} h={5} />
          <Pill x={28.5} y={10.5} w={6} h={5} />
          <Line x={10} y={19} w={16} />
          <Line x={10} y={24} w={16} />
        </>
      )}
      {style === "stacked" && (
        <>
          <Line x={2} y={2} w={9} solid />
          <Line x={2} y={7} w={20} />
          <Pill x={27.5} y={6} />
          <Line x={2} y={12} w={20} />
          <Pill x={27.5} y={11} />
          <Line x={2} y={18} w={9} solid />
          <Line x={2} y={23} w={20} />
          <Pill x={27.5} y={22} />
        </>
      )}
      {style === "tabs" && (
        <>
          <rect x="2.5" y="2.5" width="31" height="7" rx="2" stroke="currentColor" opacity="0.6" />
          <rect x="4" y="4" width="14" height="4" rx="1.5" fill="currentColor" opacity="0.45" />
          <Line x={2} y={14} w={20} />
          <Pill x={27.5} y={13} />
          <Line x={2} y={20} w={20} />
          <Pill x={27.5} y={19} />
        </>
      )}
      {style === "bars" && (
        <>
          {[
            [2, 9],
            [12, 22],
            [22, 32],
          ].map(([y, fill]) => (
            <g key={y}>
              <Line x={2} y={y} w={14} />
              <rect x="2" y={y + 4} width="32" height="2" rx="1" fill="currentColor" opacity="0.2" />
              <rect x="2" y={y + 4} width={fill} height="2" rx="1" fill="currentColor" />
            </g>
          ))}
        </>
      )}
    </svg>
  );
}
