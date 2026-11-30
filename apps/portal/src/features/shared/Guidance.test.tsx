import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from 'vitest-browser-react';
import type { Guided } from '../../lib/guidance.ts';
import { WithSession } from '../../session/session.test-support.tsx';
import { Guidance } from './Guidance.tsx';

const TEXT: Guided = {
  fact: 'Folders group files.',
  action: 'Create one with New folder.',
  otherwise: 'An editor creates them.',
};

afterEach(async () => {
  await cleanup();
});

describe('Guidance (SCR-18 to SCR-20)', () => {
  it('gives a role that holds the permission the fact and the action', async () => {
    const screen = await render(
      <WithSession role="editor">
        <p data-testid="words">
          <Guidance text={TEXT} permission="content.write" />
        </p>
      </WithSession>,
    );
    await expect
      .element(screen.getByTestId('words'))
      .toHaveTextContent('Folders group files. Create one with New folder.');
  });

  it('gives a role without it the fact and who can, never the action', async () => {
    const screen = await render(
      <WithSession role="viewer">
        <p data-testid="words">
          <Guidance text={TEXT} permission="content.write" />
        </p>
      </WithSession>,
    );
    await expect
      .element(screen.getByTestId('words'))
      .toHaveTextContent('Folders group files. An editor creates them.');
    await expect.element(screen.getByText(/New folder/)).not.toBeInTheDocument();
  });

  it('shows the action the page passes, in place of the sentence, to the role that can take it', async () => {
    const screen = await render(
      <>
        <WithSession role="editor">
          <p data-testid="editor">
            <Guidance
              text={TEXT}
              permission="content.write"
              action={<a href="/settings/tags">New folder</a>}
            />
          </p>
        </WithSession>
      </>,
    );
    await expect
      .element(screen.getByTestId('editor'))
      .toHaveTextContent('Folders group files. New folder');
    await expect.element(screen.getByRole('link', { name: 'New folder' })).toBeVisible();
    await expect.element(screen.getByText(/Create one with/)).not.toBeInTheDocument();
  });

  it('keeps the sentence for a role without the permission, even when the page passes an action', async () => {
    const screen = await render(
      <WithSession role="viewer">
        <p data-testid="viewer">
          <Guidance
            text={TEXT}
            permission="content.write"
            action={<a href="/settings/tags">New folder</a>}
          />
        </p>
      </WithSession>,
    );
    await expect
      .element(screen.getByTestId('viewer'))
      .toHaveTextContent('Folders group files. An editor creates them.');
    await expect.element(screen.getByRole('link')).not.toBeInTheDocument();
  });
});
