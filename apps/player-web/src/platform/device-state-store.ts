// The device player's StateStore: the supervisor's state file, through the state interface of the
// loopback origin (docs/linux-player-build-plan.md, sections 2.3 and 2.4; step 9). Each method is
// one call of STATE_ROUTES, the table the supervisor builds its routes from, so a path, a method
// or a body cannot differ between the two. Every answer is checked against the route's own
// schema before it is used; the supervisor applies each call whole through its one writer.
//
// What differs from IdbStateStore: a call can fail because the supervisor cannot be reached, and
// a call that timed out may still have been applied (the next read says which), as with a failed
// write the supervisor answered 500. Both reject with a LocalFault (`storage_error`), and the
// player's loops treat them as they treat a failed IndexedDB call.
import type { Manifest, PlayerError } from '@tinnox/contracts';
import {
  STATE_RESET_ROUTE,
  STATE_ROUTES,
  StateRouteErrorSchema,
  type StateRequest,
  type StateResponse,
  type StateRouteName,
} from '@tinnox/player-state/state-routes';
import type {
  ActiveVersion,
  ClockRecord,
  PairingRecord,
  RegistrationRecord,
  StagingRecord,
  StateStore,
} from '../core/types.ts';
import { LocalFault, type LocalTransport } from './local-transport.ts';

/** The error code of an answer that is not a 200, for the message; never its body otherwise. */
function codeOf(json: unknown): string {
  const parsed = StateRouteErrorSchema.safeParse(json);
  return parsed.success ? parsed.data.error : 'unknown';
}

export class DeviceStateStore implements StateStore {
  readonly #transport: LocalTransport;

  constructor(transport: LocalTransport) {
    this.#transport = transport;
  }

  async #call<K extends StateRouteName>(name: K, body: StateRequest<K>): Promise<StateResponse<K>> {
    const route = STATE_ROUTES[name];
    const what = `state ${name}`;
    const answer = await this.#transport.json(what, route.method, route.path, body);
    if (answer.status !== 200) {
      throw new LocalFault('status', `${what}: HTTP ${answer.status} ${codeOf(answer.json)}`, {
        status: answer.status,
      });
    }
    const parsed = route.response.safeParse(answer.json);
    if (!parsed.success) throw new LocalFault('shape', `${what}: unexpected answer`);
    // The answer matched this route's own schema, which is what StateResponse<K> is.
    return parsed.data as StateResponse<K>;
  }

  async getRegistration(): Promise<RegistrationRecord | null> {
    return (await this.#call('getRegistration', null)).registration;
  }

  async replaceRegistration(registration: RegistrationRecord): Promise<void> {
    await this.#call('replaceRegistration', { registration });
  }

  async markRevoked(at: string): Promise<void> {
    await this.#call('markRevoked', { at });
  }

  async getActive(): Promise<ActiveVersion | null> {
    return (await this.#call('getActive', null)).active;
  }

  async getStaging(): Promise<StagingRecord | null> {
    return (await this.#call('getStaging', null)).staging;
  }

  async putStaging(staging: StagingRecord): Promise<void> {
    await this.#call('putStaging', { staging });
  }

  async clearStaging(): Promise<void> {
    await this.#call('clearStaging', null);
  }

  async activate(registrationId: string, manifest: Manifest, at: string): Promise<boolean> {
    return (await this.#call('activate', { registrationId, manifest, at })).activated;
  }

  async nextHeartbeatSeq(nowMs: number): Promise<number> {
    return (await this.#call('nextHeartbeatSeq', { nowMs })).seq;
  }

  async getErrors(): Promise<PlayerError[]> {
    return (await this.#call('getErrors', null)).errors;
  }

  async putErrors(errors: readonly PlayerError[]): Promise<void> {
    await this.#call('putErrors', { errors: [...errors] });
  }

  async getPairing(): Promise<PairingRecord | null> {
    return (await this.#call('getPairing', null)).pairing;
  }

  async putPairing(pairing: PairingRecord): Promise<void> {
    await this.#call('putPairing', { pairing });
  }

  async clearPairing(): Promise<void> {
    await this.#call('clearPairing', null);
  }

  async getClock(): Promise<ClockRecord | null> {
    return (await this.#call('getClock', null)).clock;
  }

  async putClock(clock: ClockRecord): Promise<void> {
    await this.#call('putClock', { clock });
  }

  /**
   * The local reset (STATE_RESET_ROUTE): every record goes, the registration with its credential
   * included, so the next start pairs again.
   */
  async reset(): Promise<void> {
    const what = 'state reset';
    const answer = await this.#transport.json(
      what,
      STATE_RESET_ROUTE.method,
      STATE_RESET_ROUTE.path,
      null,
    );
    if (answer.status !== 200) {
      throw new LocalFault('status', `${what}: HTTP ${answer.status} ${codeOf(answer.json)}`, {
        status: answer.status,
      });
    }
  }
}
