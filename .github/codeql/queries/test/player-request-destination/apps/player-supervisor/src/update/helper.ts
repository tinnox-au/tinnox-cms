import { httpGet } from './http.ts';

// Reported: a destination its caller took from an answer.
export const fromAnswer = (host: string) => httpGet(new URL(host));
