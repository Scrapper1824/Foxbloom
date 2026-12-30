import { act } from 'preact/test-utils';
import { render } from 'preact';
import { App, type Screen } from '../app';
import { forgetAdminPin } from '../adminPin';
import { focusElement } from '../focus';
import { setPin } from '../pin';
import { saveState, type Profile } from '../profiles';
import { routeFetch, settle } from '../testing';
import { Session } from '../session';
import type { Settings } from '../types';

/** Shared by the settings tests: an admin profile with PIN 1234, a full settings object, and helpers to mount a screen and press things. */
export const adminProfile: Profile = setPin({ userId: 1, username: 'ann', token: 'tok1', pin: null, failedPins: 0, lockedUntil: 0 }, '1234');

export const settingsFixture = (over: Partial<Settings> = {}): Settings => ({
  tmdbApiKey: '********',
  omdbApiKey: '',
  prowlarrUrl: 'http://localhost:9696',
  prowlarrApiKey: '********',
  qbitUrl: 'http://localhost:8080',
  qbitUsername: 'admin',
  qbitPassword: '********',
  qbitCategory: 'foxbloom',
  moviesRoots: ['D:\\Media\\Movies'],
  showsRoots: ['D:\\Media\\Shows'],
  animeRoots: ['D:\\Media\\Anime'],
  minFreeSpaceGb: 20,
  libraryScanHours: 6,
  autoCollections: true,
  preferredResolution: '1080p',
  allow4k: false,
  minSeeders: 3,
  maxMovieSizeGb: 15,
  maxEpisodeSizeGb: 4,
  monitorIntervalMinutes: 30,
  researchIntervalHours: 12,
  defaultAnimeAudio: 'sub',
  simklClientId: '',
  simklClientSecret: '',
  anilistClientId: '',
  ffmpegPath: '',
  hwAccel: 'auto',
  remoteMaxBitrateMbps: 8,
  maxTranscodes: 2,
  introDetection: true,
  trickplay: true,
  autoCheckUpdates: true,
  ...over,
});

export function settingsHost() {
  let host: HTMLElement;
  const api = {
    setup() {
      localStorage.clear();
      forgetAdminPin();
      host = document.createElement('div');
      document.body.appendChild(host);
    },
    teardown() {
      act(() => {
        render(null, host);
      });
      host.remove();
    },
    get host() {
      return host;
    },
    async mount(initial: (session: Session) => Screen, routes: Record<string, unknown>, profile: Profile = adminProfile) {
      saveState({ servers: { publicUrl: 'https://pub.test', localUrls: [] }, profiles: [profile] });
      const net = routeFetch(routes);
      const session = new Session(profile, net.fetchFn);
      await act(async () => {
        render(<App initial={initial(session)} />, host);
      });
      await settle();
      return { net, session };
    },
    byKey: (k: string) => host.querySelector('[data-key="' + k + '"]') as HTMLElement,
    async press(el: HTMLElement) {
      await act(async () => {
        focusElement(el, host);
        el.click();
      });
      await settle();
    },
    async pressKey(keyCode: number) {
      await act(async () => {
        window.dispatchEvent(new KeyboardEvent('keydown', { keyCode }));
      });
      await settle();
    },
    async digits(pin: string) {
      for (const d of pin.split('')) {
        await act(async () => {
          (Array.prototype.slice.call(host.querySelectorAll('.pin-key')) as HTMLElement[]).filter((b) => b.textContent === d)[0].click();
        });
      }
      await settle();
    },
    /** Types on the on-screen keyboard (keys are found by their text; ' ' is Space). */
    async type(text: string) {
      for (const c of text.split('')) {
        await act(async () => {
          (Array.prototype.slice.call(host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === (c === ' ' ? 'Space' : c))[0].click();
        });
      }
    },
    focused: () => host.querySelector('.focused') as HTMLElement | null,
    texts: (sel: string) => (Array.prototype.slice.call(host.querySelectorAll(sel)) as HTMLElement[]).map((e) => e.textContent),
    writes: (net: { requests: { method: string; path: string }[] }) => net.requests.filter((r) => r.method !== 'GET').map((r) => r.method + ' ' + r.path),
  };
  return api;
}

export const KEY = { left: 37, up: 38, right: 39, down: 40, back: 10009 };
