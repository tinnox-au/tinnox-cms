import type { RoomLine } from '../../lib/wayfinding.ts';
import { Banner } from '../../ui/index.ts';

/** Rooms named one by one where the rest may be counted. */
const ROOMS_SAID = 10;

/**
 * The rooms visitors still see as they were, though their place is hidden or renamed (T24). A
 * publish names `every` one: it is the last look before visitors see them, and no other line of
 * its dialog names a room this one leaves out. A list of changes names ten and counts the rest,
 * since the publish follows.
 */
export function RoomsNotice({
  rooms,
  every = false,
  testId,
}: {
  readonly rooms: readonly RoomLine[];
  readonly every?: boolean;
  readonly testId: string;
}) {
  if (rooms.length === 0) return null;
  const said = every ? rooms : rooms.slice(0, ROOMS_SAID);
  return (
    <Banner tone="warn" title="Rooms that do not follow their places">
      <ul data-testid={testId}>
        {said.map(({ key, message }) => (
          <li key={key}>{message}</li>
        ))}
        {rooms.length > said.length && <li>And {String(rooms.length - said.length)} more.</li>}
      </ul>
      <p>To change a room, change it in the map file and import the map again.</p>
    </Banner>
  );
}
