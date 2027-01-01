import { PLANNED_REASON } from '../../lib/planned.ts';
import { Page } from '../../shell/Page.tsx';
import { EmptyState, type IconComponent } from '../../ui/index.ts';
import { AudioLines } from '../../ui/icons.ts';

/** The sections that are in the navigation but not built yet. */
export type PlannedSection = 'audio';

interface PlannedContent {
  /** The page's `h1`, as in docs/portal-v2/stage-a.md, section 1. */
  readonly title: string;
  readonly icon: IconComponent;
  /** One sentence: what the section will do. */
  readonly text: string;
}

const PLANNED: { readonly [K in PlannedSection]: PlannedContent } = {
  audio: {
    title: 'Audio',
    icon: AudioLines,
    text: 'Audio files will be uploaded and kept here, beside images and video.',
  },
};

/**
 * The page behind a navigation entry whose section is not built yet says what it will do.
 * It has no controls, so nothing here looks like it works.
 */
export function PlannedPage({ section }: { readonly section: PlannedSection }) {
  const content = PLANNED[section];
  return (
    <Page title={content.title}>
      <EmptyState icon={content.icon} title={PLANNED_REASON}>
        {content.text}
      </EmptyState>
    </Page>
  );
}
