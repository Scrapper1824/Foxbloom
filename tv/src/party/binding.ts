import type { PartyMember, PartyPlayState, PartyTitle } from '../types';
import type { PartyStatus } from './connection';
import type { ClientCommand } from './protocol';
import type { Clock } from './sync';

/** What the player needs from a watch party (the party screen makes it from the live connection). */
export interface PartyBinding {
  id: string;
  /** Sends a command if the socket is open; false when it couldn't be sent. */
  send(cmd: ClientCommand): boolean;
  state: PartyPlayState;
  title: PartyTitle;
  members: PartyMember[];
  waitingFor: string[];
  clock: Clock;
  status: PartyStatus;
  /** Goes up by one on every socket (re)connect. */
  connection: number;
  isHost: boolean;
  /** The Invite panel is open over the player (the player leaves the keys alone). */
  inviting: boolean;
  /** The party was started from a playing video: play once this stream is first ready. */
  playOnReady: boolean;
  onInvite(): void;
  onLeave(): void;
  onEnd(): void;
}
