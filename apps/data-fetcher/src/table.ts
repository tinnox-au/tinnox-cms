/**
 * The weather table file (docs/portal-v2/stage-c-outside-data-apps.md section 2.4): the one
 * thing the data fetcher hands to the API, and the only file it writes. Every write in this
 * workspace is here.
 *
 * The file is replaced whole: a new one is written beside it and renamed over it, so a reader
 * sees the old table or the new one, never half of either. Its mode is set by chmod, because the
 * reader is another user (the API's) and writeFile's mode is cut by the umask.
 *
 * A reading the contract refuses is never kept, so one odd answer cannot stop the table for
 * every place. A reading is dropped just under an hour after it was fetched: the provider's terms let current
 * conditions be kept no longer, here or anywhere after here (section 4.7).
 */
import { chmod, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  WEATHER_TABLE_FILE,
  WEATHER_TABLE_MAX_BYTES,
  WeatherReadingSchema,
  WeatherTableSchema,
  weatherReadingLifeMs,
  type WeatherReading,
  type WeatherTable,
} from '@tinnox/contracts';

/**
 * A reading is let go two minutes short of the hour: the table is written about once a minute
 * and read about once a minute, and what is on its way must not be older than the hour when it
 * arrives.
 */
const MARGIN_MS = 2 * 60 * 1000;
/** The data fetcher writes, everybody who mounts the folder reads. */
const FILE_MODE = 0o644;

export interface TableFile {
  /**
   * Keeps a reading, if the contract accepts it. One that it refuses is not kept, and costs only
   * its own place: a table that held it could never be written.
   */
  set(reading: WeatherReading): boolean;
  /** How many readings are held. */
  size(): number;
  /**
   * Writes the table as it should be read now. With a failed self-test it carries no reading,
   * and every reading held is forgotten: the network box is not proved (fetcher.ts).
   */
  write(nowMs: number, selfTest: 'ok' | 'failed'): Promise<void>;
}

export function createTableFile(dir: string): TableFile {
  const readings = new Map<string, WeatherReading>();
  const path = join(dir, WEATHER_TABLE_FILE);
  const temp = join(dir, `.${WEATHER_TABLE_FILE}.new`);
  return {
    set(reading) {
      const checked = WeatherReadingSchema.safeParse(reading);
      if (checked.success) readings.set(checked.data.place, checked.data);
      return checked.success;
    },
    size: () => readings.size,
    async write(nowMs, selfTest) {
      for (const [place, reading] of readings) {
        // Too old, or dated after now (the clock was set back): neither is a reading of now.
        // The contract's own age rule, less the margin for what is on its way.
        if (selfTest === 'failed' || weatherReadingLifeMs(reading, nowMs) <= MARGIN_MS) {
          readings.delete(place);
        }
      }
      const table: WeatherTable = {
        v: 1,
        writtenAt: new Date(nowMs).toISOString(),
        selfTest,
        readings: [...readings.values()],
      };
      // The data fetcher's own check of what it hands out: the reader checks again.
      const text = JSON.stringify(WeatherTableSchema.parse(table));
      if (Buffer.byteLength(text) > WEATHER_TABLE_MAX_BYTES) throw new Error('table too large');
      await writeFile(temp, text, { mode: FILE_MODE, flag: 'w' });
      await chmod(temp, FILE_MODE);
      await rename(temp, path);
    },
  };
}
