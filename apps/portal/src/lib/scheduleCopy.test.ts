import { ABSOLUTE, ScheduleInputSchema } from '@tinnox/contracts';
import { describe, expect, it } from 'vitest';
import { ID } from './mediaLibrary.test-support.ts';
import { scheduleCopy, type ScheduleOriginal } from './scheduleCopy.ts';

const WEEK: ScheduleOriginal = {
  name: 'Library week',
  description: 'Main entrance',
  defaultPlaylist: { id: ID(1), name: 'Welcome' },
  events: [
    {
      playlist: null,
      layout: { id: ID(2), name: 'Late opening' },
      days: [false, false, false, false, true, false, false],
      start: '22:00',
      end: '02:00',
      startDate: '2024-06-01',
      endDate: '2024-06-28',
    },
    {
      playlist: { id: ID(3), name: 'Story time' },
      layout: null,
      days: [true, false, true, false, false, false, true],
      start: '09:15',
      end: '10:30',
      startDate: null,
      endDate: null,
    },
  ],
};

describe('the copy of a schedule', () => {
  it('keeps the default and the events in order, including an ended overnight layout and a playlist', () => {
    const copy = scheduleCopy(WEEK);
    expect(copy).toStrictEqual({
      name: 'Copy of Library week',
      description: 'Main entrance',
      defaultPlaylistId: ID(1),
      events: [
        {
          playlistId: null,
          layoutId: ID(2),
          days: [false, false, false, false, true, false, false],
          start: '22:00',
          end: '02:00',
          startDate: '2024-06-01',
          endDate: '2024-06-28',
        },
        {
          playlistId: ID(3),
          layoutId: null,
          days: [true, false, true, false, false, false, true],
          start: '09:15',
          end: '10:30',
          startDate: null,
          endDate: null,
        },
      ],
    });
    expect(ScheduleInputSchema.parse(copy)).toEqual(copy);
  });

  it.each([null, ''])(
    'keeps the default playlist with no events and an empty description (%j)',
    (description) => {
      const copy = scheduleCopy({ ...WEEK, description, events: [] });
      expect(copy.description).toBe(description);
      expect(ScheduleInputSchema.parse(copy)).toStrictEqual({
        name: 'Copy of Library week',
        description: null,
        defaultPlaylistId: ID(1),
        events: [],
      });
    },
  );

  it('fits the prefix without cutting a character when the original name is at the limit', () => {
    const before = 'x'.repeat(ABSOLUTE.maxNameLength - 9);
    const name = `${before}📚1234567`;
    expect(name).toHaveLength(ABSOLUTE.maxNameLength);
    const copy = scheduleCopy({ ...WEEK, name });
    expect(copy.name).toBe(`Copy of ${before}`);
    expect(ScheduleInputSchema.parse(copy)).toEqual(copy);
  });
});
