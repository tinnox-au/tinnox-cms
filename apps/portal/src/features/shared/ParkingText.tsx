import type { ParkingWords } from '../../lib/guidance.ts';
import { Guidance } from './Guidance.tsx';

/**
 * A parked-screens notice's words for the signed-in role (lib/guidance.ts, parkingWords;
 * docs/licence-parked-screens-design.md sections 3.9 and 3.10): the fact for everyone, then, for a
 * holder of screen.pair (who may disconnect screens), what to do, and whom to ask for licences: an
 * action for a holder of member.manage and who can for the rest. A Viewer reads the fact alone.
 * Both are looks: disconnecting is a removal, which the licence never refuses.
 */
export function ParkingText({ words }: { readonly words: ParkingWords }) {
  return (
    <Guidance
      text={words.line}
      permission="screen.pair"
      use="look"
      action={
        <>
          {words.line.action} <Guidance text={words.ask} permission="member.manage" use="look" />
        </>
      }
    />
  );
}
