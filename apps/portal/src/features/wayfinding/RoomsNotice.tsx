import type { RoomLine } from '../../lib/wayfinding.ts';
import { Banner } from '../../ui/index.ts';

/** Rooms named one by one; the rest are counted. */
const ROOMS_SAID = 10;

/** The rooms visitors still see as they were, though their place is hidden or renamed (T24). */
export function RoomsNotice({
  rooms,
  testId,
}: {
  readonly rooms: readonly RoomLine[];
  readonly testId: string;
}) {
  if (rooms.length === 0) return null;
  return (
    <Banner tone="warn" title="Rooms that do not follow their places">
      <ul data-testid={testId}>
        {rooms.slice(0, ROOMS_SAID).map(({ key, message }) => (
          <li key={key}>{message}</li>
        ))}
        {rooms.length > ROOMS_SAID && <li>And {String(rooms.length - ROOMS_SAID)} more.</li>}
      </ul>
      <p>To change a room, change it in the map file and import the map again.</p>
    </Banner>
  );
}
