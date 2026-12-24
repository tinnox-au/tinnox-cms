import { WAYFINDING_VERSIONS_PER_MAP_MAX } from '@tinnox/contracts';
import { Banner } from '../../ui/index.ts';

/** Versions left at which the page says how many there are. */
const FEW_LEFT = 10;

export const isFull = (used: number): boolean => used >= WAYFINDING_VERSIONS_PER_MAP_MAX;

/** What a member who changes places reads when the map has few versions left, or none. */
export function VersionLimitNotice({ used }: { readonly used: number }) {
  if (isFull(used)) {
    return (
      <Banner tone="warn" title="This map can take no more versions">
        <p data-testid="places-full">
          It has {String(used)} versions, the most a map may have, and every save adds one. Ask
          TINNOX to remove old ones.
        </p>
      </Banner>
    );
  }
  if (WAYFINDING_VERSIONS_PER_MAP_MAX - used > FEW_LEFT) return null;
  return (
    <Banner tone="info" title="Few versions are left">
      <p data-testid="places-few-left">
        Every save adds a version. This map has {String(used)} of the{' '}
        {String(WAYFINDING_VERSIONS_PER_MAP_MAX)} it may have, so make your changes together, then
        save once.
      </p>
    </Banner>
  );
}
