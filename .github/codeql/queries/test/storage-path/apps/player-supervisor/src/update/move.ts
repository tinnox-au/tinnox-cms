import { rename } from 'node:fs/promises';
import { join } from 'node:path';

// Reported: a rename into a directory, under a name its caller took from an answer.
export const moveInto = (from: string, dir: string, name: string) => rename(from, join(dir, name));
