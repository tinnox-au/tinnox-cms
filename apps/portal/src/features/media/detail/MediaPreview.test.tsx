import { ROUTES, type MediaDto } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { media } from '../../../lib/mediaLibrary.test-support.ts';
import { MediaPreview } from './MediaPreview.tsx';

const BROCHURE = media(4, 'image', {
  kind: 'document',
  mimeType: 'application/pdf',
  name: 'Brochure',
  originalName: 'brochure.pdf',
  pageCount: 3,
});

// No media server answers here. Ignore its browser errors so only the events we send settle a try.
async function showPreview(file: MediaDto) {
  const screen = await render(
    <div
      onErrorCapture={(event) => {
        if (event.isTrusted) event.stopPropagation();
      }}
    >
      <MediaPreview media={file} name={file.name} />
    </div>,
  );
  const preview = screen.getByTestId('media-detail-preview');
  const content = () => preview.element().querySelector<HTMLElement>('img, video')!;
  const retry = screen.getByRole('button', { name: 'Try again' });
  return { screen, preview, content, retry };
}

describe('MediaPreview: focus after Try again', () => {
  it.each(['image', 'video'] as const)('names only the %s on an ordinary load', async (kind) => {
    const { screen, preview, content } = await showPreview(media(1, kind, { name: 'Welcome' }));
    content().dispatchEvent(new Event(kind === 'image' ? 'load' : 'loadedmetadata'));
    await expect.element(preview).toHaveAttribute('data-state', 'loaded');
    await expect.element(content()).toHaveAccessibleName('Preview of Welcome');
    expect(screen.getByRole('group', { name: 'Preview of Welcome' }).query()).toBeNull();
  });

  it.each(['image', 'video'] as const)(
    'keeps focus on the %s preview through a retry',
    async (kind) => {
      const { screen, preview, content, retry } = await showPreview(
        media(1, kind, { name: 'Welcome' }),
      );
      content().dispatchEvent(new Event('error'));
      await expect.element(retry).toBeVisible();
      await userEvent.tab();
      await expect.element(retry).toHaveFocus();
      await userEvent.type(retry, '{Enter}', { skipClick: true });
      expect(document.activeElement).toBe(preview.element());
      await expect.element(preview).toHaveAttribute('tabindex', '-1');
      expect(screen.getByRole('group', { name: 'Preview of Welcome' }).element()).toBe(
        preview.element(),
      );

      content().dispatchEvent(new Event(kind === 'image' ? 'load' : 'loadedmetadata'));
      await expect.element(preview).toHaveAttribute('data-state', 'loaded');
      await expect.element(content()).toBeVisible();
      await expect.element(content()).toHaveAccessibleName('Preview of Welcome');
      await expect.element(preview).toHaveFocus();

      content().dispatchEvent(new Event('error'));
      await retry.click();
      await expect.element(preview).toHaveFocus();
      content().dispatchEvent(new Event('error'));
      await expect.element(retry).toBeVisible();
      await expect.element(preview).toHaveFocus();
      await userEvent.tab();
      await expect.element(retry).toHaveFocus();
    },
  );

  it('leaves focus on the page button through load and failure until a retry', async () => {
    const { screen, preview, content, retry } = await showPreview(BROCHURE);
    await expect.element(preview).not.toHaveFocus();
    const page = screen.getByRole('button', { name: 'Page 2 of 3' });
    await page.click();
    await expect.element(page).toHaveFocus();
    content().dispatchEvent(new Event('load'));
    await expect.element(preview).toHaveAttribute('data-state', 'loaded');
    await expect.element(page).toHaveFocus();
    content().dispatchEvent(new Event('error'));
    await expect.element(retry).toBeVisible();
    await expect.element(page).toHaveFocus();
    await retry.click();
    expect(document.activeElement).toBe(preview.element());
    await expect.element(preview).toHaveAccessibleName('Page 2 of Brochure');
  });
});

describe('MediaPreview: a document (CMS-17)', () => {
  it('shows page 1, and every page in a strip that chooses the page shown', async () => {
    const screen = await render(<MediaPreview media={BROCHURE} name="Brochure" />);
    // No server answers in a component test, so the picture may fail to load; the box says
    // which page it asks for, and the image its address.
    const preview = screen.getByTestId('media-detail-preview');
    await expect.element(preview).toHaveAttribute('data-page', '1');
    expect(preview.element().querySelector('img')?.getAttribute('src') ?? null).toBeOneOf([
      ROUTES.mediaPage(BROCHURE.id, 1),
      null,
    ]);

    const strip = screen.getByRole('navigation', { name: 'Pages of Brochure' });
    expect(strip.getByTestId('media-detail-page').elements()).toHaveLength(3);
    expect(
      strip
        .getByTestId('media-detail-page')
        .elements()
        .map((b) => b.querySelector('img')?.getAttribute('src')),
    ).toEqual([1, 2, 3].map((n) => ROUTES.mediaPageThumbnail(BROCHURE.id, n)));
    await expect
      .element(strip.getByRole('button', { name: 'Page 1 of 3' }))
      .toHaveAttribute('aria-current', 'page');

    await strip.getByRole('button', { name: 'Page 3 of 3' }).click();
    await expect.element(preview).toHaveAttribute('data-page', '3');
    await expect
      .element(strip.getByRole('button', { name: 'Page 3 of 3' }))
      .toHaveAttribute('aria-current', 'page');
  });

  it('says a document being converted has no preview yet, and shows no strip', async () => {
    const screen = await render(
      <MediaPreview
        media={{ ...BROCHURE, status: 'processing', pageCount: null }}
        name="Brochure"
      />,
    );
    await expect.element(screen.getByText('Converting')).toBeVisible();
    await expect
      .element(screen.getByText('No preview until every page has been converted.'))
      .toBeVisible();
    await expect.element(screen.getByTestId('media-detail-pages')).not.toBeInTheDocument();
  });
});

describe('MediaPreview: a video', () => {
  it('says that screens play it without sound unless theirs is on', async () => {
    const screen = await render(<MediaPreview media={media(2, 'video')} name="Welcome film" />);
    await expect
      .element(
        screen.getByText(
          'Starts muted. A screen plays video without sound unless sound is on for that screen.',
        ),
      )
      .toBeVisible();
  });
});
