import type { RoomLine } from '../../lib/wayfinding.ts';
import { Banner } from '../../ui/index.ts';

/** Rooms named one by one where the rest may be counted. */
const ROOMS_SAID = 10;

/**
 * A room follows its place (T24). First the rooms a save changes with their places, where a list
 * of changes gives any: under `${testId}-follow`. Then the rooms visitors still see as they were,
 * though their place is hidden or renamed. A publish names `every` one: it is the last look before
 * visitors see them, and no other line of its dialog names a room this one leaves out. A list of
 * changes names ten and counts the rest, since the publish follows.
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
  const follows = ({ does }: RoomLine) => does !== undefined && does !== 'left';
  const lines = (of: readonly RoomLine[], id: string) => {
    const said = every ? of : of.slice(0, ROOMS_SAID);
    return (
      <ul data-testid={id}>
        {said.map(({ key, message }) => (
          <li key={key}>{message}</li>
        ))}
        {of.length > said.length && <li>And {String(of.length - said.length)} more.</li>}
      </ul>
    );
  };
  const [following, left] = [rooms.filter(follows), rooms.filter((room) => !follows(room))];
  return (
    <>
      {following.length > 0 && (
        <Banner title="Rooms that follow their places">
          {lines(following, `${testId}-follow`)}
        </Banner>
      )}
      {left.length > 0 && (
        <Banner tone="warn" title="Rooms that do not follow their places">
          {lines(left, testId)}
          <p>
            To change a room, choose it under “Inspect rooms” where you edit the places. One that
            cannot be changed there is changed in the map file, which is then imported again.
          </p>
        </Banner>
      )}
    </>
  );
}
