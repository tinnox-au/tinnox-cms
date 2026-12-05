// Preloaded only for the test of an updater that cannot start. The schedule's start throws, as a
// bug in the updater's own start would: the supervisor must log it and run on.
import { UpdateSchedule } from './update/schedule.ts';

UpdateSchedule.prototype.start = function start(this: UpdateSchedule): void {
  throw new RangeError('the schedule cannot start');
};
