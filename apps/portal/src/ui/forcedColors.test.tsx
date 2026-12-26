/**
 * The kit in forced colours (Windows contrast themes), where the browser drops shadows and
 * replaces every fill and text colour that is not a system colour: a menu still has an edge, a
 * control that is off still looks off, and the chosen segment is told apart by more than weight.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { userEvent } from 'vitest/browser';
import { cleanup, render } from 'vitest-browser-react';
import { emulateForcedColors } from '../a11y.test-support.ts';
import {
  Button,
  Field,
  IconButton,
  Menu,
  MenuItem,
  Segmented,
  Stepper,
  type ButtonProps,
} from './index.ts';
import { Trash } from './icons.ts';
import '../styles/index.css';

const none = () => undefined;

beforeEach(async () => {
  await emulateForcedColors('active');
});

afterEach(async () => {
  await cleanup();
  await emulateForcedColors(null);
});

/** What the browser draws for a system colour now. */
function system(name: 'GrayText' | 'Highlight' | 'HighlightText'): string {
  const probe = document.createElement('i');
  probe.style.color = name;
  document.body.append(probe);
  const { color } = getComputedStyle(probe);
  probe.remove();
  return color;
}

/** The colours of the text and the icons in `element`. */
const inks = (element: Element) =>
  [element, ...element.querySelectorAll('*')].map((part) => getComputedStyle(part).color);

const all = (elements: string[], color: string) => elements.every((ink) => ink === color);

describe('forced colours', () => {
  it('a menu has an edge, and a disabled item is grey: its words, its hint and its icon', async () => {
    const screen = await render(
      <Menu trigger={(props) => <Button {...props}>Actions</Button>}>
        <MenuItem icon={Trash} disabled hint="No gap on either side">
          Fill width
        </MenuItem>
        <MenuItem icon={Trash} tone="danger" disabled>
          Remove zone
        </MenuItem>
        <MenuItem icon={Trash}>Fill height</MenuItem>
      </Menu>,
    );
    await userEvent.type(screen.getByRole('button', { name: 'Actions' }), '{Enter}');
    const menu = getComputedStyle(screen.getByRole('menu').element());
    expect([menu.borderStyle, menu.borderWidth]).toEqual(['solid', '1px']);
    for (const name of [/^Fill width/, /^Remove zone/]) {
      const item = screen.getByRole('menuitem', { name }).element();
      expect(all(inks(item), system('GrayText')), String(name)).toBe(true);
    }
    const enabled = screen.getByRole('menuitem', { name: 'Fill height' }).element();
    expect(inks(enabled)).not.toContain(system('GrayText'));
  });

  it.each<Pick<ButtonProps, 'variant'>>([
    { variant: 'primary' },
    { variant: 'secondary' },
    { variant: 'ghost' },
    { variant: 'danger' },
  ])('a disabled or soft-disabled button is grey: $variant', async ({ variant }) => {
    const screen = await render(
      <>
        <Button variant={variant} icon={Trash} disabled>
          Off
        </Button>
        <Button variant={variant} icon={Trash} aria-disabled>
          Held
        </Button>
        <Button variant={variant} icon={Trash}>
          On
        </Button>
        <IconButton icon={Trash} label="Icon off" disabled />
        <IconButton icon={Trash} label="Icon held" aria-disabled />
      </>,
    );
    for (const name of ['Off', 'Held', 'Icon off', 'Icon held']) {
      const button = screen.getByRole('button', { name, exact: true }).element();
      expect(all(inks(button), system('GrayText')), name).toBe(true);
    }
    const on = screen.getByRole('button', { name: 'On', exact: true }).element();
    expect(inks(on)).not.toContain(system('GrayText'));
  });

  it('a stepper button at its limit is grey, the other is not', async () => {
    const screen = await render(
      <Field label="Left">
        {(control) => (
          <Stepper {...control} value="0" onChange={none} min={0} max={100} stepLabel="left" />
        )}
      </Field>,
    );
    const button = (name: string) => inks(screen.getByRole('button', { name }).element());
    expect(all(button('Decrease left'), system('GrayText'))).toBe(true);
    expect(button('Increase left')).not.toContain(system('GrayText'));
    // The focus ring is a shadow, which these colours drop: an outline takes its place.
    const number = screen.getByRole('spinbutton', { name: 'Left' });
    const box = number.element().closest('.tx-stepper');
    if (box === null) throw new Error('the stepper has no box');
    expect(getComputedStyle(box).outlineStyle).toBe('none');
    await number.click();
    expect(getComputedStyle(box).outlineStyle).toBe('solid');

    await screen.rerender(
      <Stepper
        value="5"
        onChange={none}
        min={0}
        max={9}
        stepLabel="left"
        aria-label="Left"
        disabled
      />,
    );
    expect(all(button('Increase left'), system('GrayText'))).toBe(true);
    const input = screen.getByRole('spinbutton', { name: 'Left' }).element();
    expect(getComputedStyle(input).color).toBe(system('GrayText'));
  });

  it('the chosen segment is filled, and grey when the control is off', async () => {
    const segments = (disabled: boolean) => (
      <Segmented
        label="Zone edges in"
        options={[
          { value: 'percent', label: 'Per cent' },
          { value: 'pixels', label: 'Pixels' },
        ]}
        value="pixels"
        onChange={none}
        disabled={disabled}
      />
    );
    const screen = await render(segments(false));
    const option = (name: string) => {
      const label = screen.getByRole('radio', { name }).element().closest('label');
      if (label === null) throw new Error(`no option ${name}`);
      const { backgroundColor, color, outlineStyle } = getComputedStyle(label);
      return { backgroundColor, color, outlineStyle };
    };
    const chosen = { backgroundColor: system('Highlight'), color: system('HighlightText') };
    expect(option('Pixels')).toEqual({ ...chosen, outlineStyle: 'none' });
    expect(option('Per cent').backgroundColor).not.toBe(chosen.backgroundColor);
    // The kit's focus ring is a shadow, which is dropped: the chosen segment draws an outline.
    await userEvent.type(screen.getByRole('radio', { name: 'Pixels' }), '{Shift}');
    expect(option('Pixels').outlineStyle).toBe('solid');

    await screen.rerender(segments(true));
    expect(option('Pixels').backgroundColor).toBe(system('GrayText'));
    expect(option('Per cent').color).toBe(system('GrayText'));
  });
});
