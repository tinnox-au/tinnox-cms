import { z } from 'zod';

/** Lower case only: `<input type="color">` always gives lower case. */
export const ColourSchema = z.string().regex(/^#[0-9a-f]{6}$/, 'expected a colour like #ffffff');
export type Colour = z.infer<typeof ColourSchema>;
