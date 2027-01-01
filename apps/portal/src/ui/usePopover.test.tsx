import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { page, userEvent } from 'vitest/browser';
import { render } from 'vitest-browser-react';
import { Button, Dialog, Menu, MenuItem, Tooltip } from './index.ts';
import '../styles/index.css';

beforeEach(async () => {
  await page.viewport(800, 700);
});

const afterPlacement = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

/** As plain values: toEqual finds any two DOMRects equal. */
function boxOf(element: Element) {
  const { x, y, width, height } = element.getBoundingClientRect();
  return { x, y, width, height };
}

function menuPage({ above = 0, before = 24, below = 0, extra = false } = {}) {
  return (
    <>
      <div style={{ height: above }} />
      <div style={{ display: 'flex' }}>
        <div style={{ width: before }} />
        <Menu trigger={(props) => <Button {...props}>Actions</Button>}>
          <MenuItem>Rename</MenuItem>
          {extra && <MenuItem>Duplicate</MenuItem>}
          {extra && <MenuItem>Delete</MenuItem>}
        </Menu>
      </div>
      <div style={{ height: below }} />
    </>
  );
}

async function openMenu(view = menuPage()) {
  const screen = await render(view);
  const trigger = screen.getByRole('button', { name: 'Actions' });
  await trigger.click();
  const button = trigger.element();
  const wrapper = screen.getByRole('menu').element().parentElement!;
  // Let the press transition and the observer's first notification finish.
  await Promise.all(button.getAnimations().map((animation) => animation.finished));
  await afterPlacement();
  const expectBelow = () => {
    expect(wrapper.getBoundingClientRect().top).toBe(
      Math.round(button.getBoundingClientRect().bottom + 6),
    );
  };
  return { screen, button, wrapper, expectBelow };
}

it.each([0, 1400])(
  'follows its button when content above it comes and goes, with %i px of page below',
  async (below) => {
    const { screen, button, expectBelow } = await openMenu(menuPage({ below }));
    const root = document.documentElement;
    const top = button.getBoundingClientRect().top;
    expect(root.scrollHeight > root.clientHeight).toBe(below > 0);
    expectBelow();
    await screen.rerender(menuPage({ above: 80, below }));
    await afterPlacement();
    expect(root.scrollHeight > root.clientHeight).toBe(below > 0);
    expect(window.scrollY).toBe(0);
    expect(button.getBoundingClientRect().top).toBe(top + 80);
    expectBelow();
    await screen.rerender(menuPage({ below }));
    await afterPlacement();
    expect(window.scrollY).toBe(0);
    expect(button.getBoundingClientRect().top).toBe(top);
    expectBelow();
  },
);

it('follows the button sideways when the preceding item grows', async () => {
  const { screen, button, wrapper } = await openMenu();
  await screen.rerender(menuPage({ before: 104 }));
  await afterPlacement();
  expect(button.getBoundingClientRect().left).toBe(104);
  expect(wrapper.getBoundingClientRect().left).toBe(104);
});

it('follows changes to the width and height of a button whose top left stays put', async () => {
  const view = (width: number, height: number) => (
    <Menu
      placement="bottom-end"
      trigger={(props) => (
        <Button {...props} style={{ width, height }}>
          Actions
        </Button>
      )}
    >
      <MenuItem>Rename</MenuItem>
    </Menu>
  );
  const { screen, button, wrapper, expectBelow } = await openMenu(view(240, 40));
  await screen.rerender(view(280, 40));
  await afterPlacement();
  expect(wrapper.getBoundingClientRect().right).toBe(button.getBoundingClientRect().right);
  await screen.rerender(view(280, 60));
  await afterPlacement();
  expectBelow();
});

it('returns focus without scrolling back when content pushes the button off screen', async () => {
  const { screen, button } = await openMenu();
  await screen.rerender(menuPage({ above: 800 }));
  await afterPlacement();
  await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();
  expect(document.activeElement).toBe(button);
  expect(button.getAttribute('aria-expanded')).toBe('false');
  expect(window.scrollY).toBe(0);
});

it('flips above the button when it moves near the foot of the window', async () => {
  const { screen, button, wrapper } = await openMenu();
  expect(wrapper.dataset.side).toBe('bottom');
  await screen.rerender(menuPage({ above: 640 }));
  await afterPlacement();
  expect(wrapper.dataset.side).toBe('top');
  const box = wrapper.getBoundingClientRect();
  expect(box.top).toBeGreaterThanOrEqual(8);
  expect(box.bottom).toBe(button.getBoundingClientRect().top - 6);
  expect(box.bottom).toBeLessThan(window.innerHeight);
});

it('follows a keyboard-focused control and dismisses its tooltip when pushed out', async () => {
  const view = (above: number) => (
    <>
      <div style={{ height: above }} />
      <Tooltip content="Save changes">
        <Button>Save</Button>
      </Tooltip>
    </>
  );
  const screen = await render(view(80));
  await userEvent.tab();
  const button = screen.getByRole('button');
  await expect.element(button).toHaveFocus();
  const tooltip = screen.getByText('Save changes');
  await expect.element(tooltip).toBeVisible();
  await afterPlacement();
  await screen.rerender(view(160));
  await afterPlacement();
  expect(tooltip.element().getBoundingClientRect().bottom).toBe(
    button.element().getBoundingClientRect().top - 8,
  );
  await screen.rerender(view(800));
  await afterPlacement();
  await expect.element(tooltip).not.toBeInTheDocument();
  await expect.element(button).toHaveFocus();
  expect(window.scrollY).toBe(0);
});

it('follows a button as a growing dialog centres itself', async () => {
  const view = (below: number) => (
    <Dialog open title="Edit" onClose={() => undefined}>
      {menuPage({ below })}
    </Dialog>
  );
  const { screen, button, expectBelow } = await openMenu(view(0));
  const dialog = screen.getByRole('dialog').element();
  await Promise.all(dialog.getAnimations().map((animation) => animation.finished));
  await afterPlacement();
  const top = button.getBoundingClientRect().top;
  await screen.rerender(view(80));
  await afterPlacement();
  expect(button.getBoundingClientRect().top).toBe(top - 40);
  expectBelow();
});

it('flips a growing menu even when the button stays still', async () => {
  const { screen, button, wrapper } = await openMenu(menuPage({ above: 570 }));
  const box = boxOf(button);
  expect(wrapper.dataset.side).toBe('bottom');
  await screen.rerender(menuPage({ above: 570, extra: true }));
  await afterPlacement();
  expect(boxOf(button)).toEqual(box);
  expect(wrapper.dataset.side).toBe('top');
});

it('slides a menu inside a narrower window even when the button stays still', async () => {
  const { button, wrapper } = await openMenu(menuPage({ before: 360 }));
  const box = boxOf(button);
  expect(wrapper.getBoundingClientRect().left).toBe(box.x);
  await page.viewport(520, 700);
  await afterPlacement();
  expect(boxOf(button)).toEqual(box);
  expect(wrapper.getBoundingClientRect().right).toBe(document.documentElement.clientWidth - 8);
});

it('follows the button as the page scrolls', async () => {
  const { button, expectBelow } = await openMenu(menuPage({ above: 180, below: 1400 }));
  window.scrollBy(0, 80);
  await afterPlacement();
  expect(button.getBoundingClientRect().top).toBe(100);
  expectBelow();
});

it('leaves the wrapper style alone while nothing moves', async () => {
  const { wrapper } = await openMenu();
  const write = vi.spyOn(wrapper.style, 'setProperty');
  await afterPlacement();
  await afterPlacement();
  expect(write).not.toHaveBeenCalled();
});

it('closes when its button is scrolled out at the top of the window', async () => {
  const { screen, button } = await openMenu(menuPage({ above: 100, below: 1400 }));
  window.scrollBy(0, 200);
  await afterPlacement();
  await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();
  expect(button.getBoundingClientRect().bottom).toBeLessThan(0);
});

it('closes when its button is hidden', async () => {
  const { screen, button } = await openMenu();
  button.style.display = 'none';
  await afterPlacement();
  await expect.element(screen.getByRole('menu')).not.toBeInTheDocument();
});

it.each(['close', 'unmount'])('asks for no more frames after %s', async (action) => {
  const { screen } = await openMenu();
  const frames = vi.spyOn(window, 'requestAnimationFrame');
  onTestFinished(() => {
    frames.mockRestore();
  });
  if (action === 'close') await screen.getByRole('menuitem').click();
  else await screen.unmount();
  expect(screen.getByRole('menu').query()).toBeNull();
  frames.mockClear();
  await afterPlacement();
  // The two that afterPlacement waits for.
  expect(frames).toHaveBeenCalledTimes(2);
});
