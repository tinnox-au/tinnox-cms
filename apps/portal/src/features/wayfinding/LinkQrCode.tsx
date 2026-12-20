import { qrPath } from '@tinnox/app-render';
import { useMemo } from 'react';

/** The quiet zone a scanner needs around the code, in modules (the QR standard's four). */
const QUIET_ZONE = 4;

export interface LinkQrCodeProps {
  /** The whole address the code opens. Drawn here, in the browser: it is sent nowhere. */
  readonly address: string;
  /** Width and height on screen, in pixels; the print sheet sets its own in CSS. */
  readonly size?: number;
  readonly className?: string;
  readonly testId?: string;
}

/**
 * The QR code of a map link, drawn as SVG by the product's own QR drawing (`qrPath` of
 * @tinnox/app-render, the code the QR app on screens uses): no image is fetched and no request
 * is made. Dark modules on white with the quiet zone, whatever the portal's theme, so it scans
 * from a screen and on paper alike.
 */
export function LinkQrCode({ address, size = 192, className, testId }: LinkQrCodeProps) {
  const { size: modules, d } = useMemo(() => qrPath(address), [address]);
  const box = modules + QUIET_ZONE * 2;
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox={`${String(-QUIET_ZONE)} ${String(-QUIET_ZONE)} ${String(box)} ${String(box)}`}
      role="img"
      aria-label="QR code of the link's address"
      shapeRendering="crispEdges"
      data-testid={testId}
    >
      <rect x={-QUIET_ZONE} y={-QUIET_ZONE} width={box} height={box} fill="#ffffff" />
      <path d={d} fill="#000000" />
    </svg>
  );
}
