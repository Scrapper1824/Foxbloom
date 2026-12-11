import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { failWith } from '../testing';
import { KEY, settingsFixture, settingsHost } from './fixtures';
import { settingsScreen } from './Settings';

const gpu = {
  testedAt: '2026-12-11T10:00:00Z',
  session: { name: 'console', id: 1, state: 'Active' },
  encoders: [
    { encoder: 'h264_amf', label: 'AMD (AMF)', works: true, error: null },
    { encoder: 'h264_nvenc', label: 'NVIDIA (NVENC)', works: false, error: 'No device' },
  ],
  using: 'h264_amf',
  usingLabel: 'AMD (AMF)',
  wasFallingBack: false,
  verdict: 'gpu' as const,
  advice: 'All good.',
};

describe('Settings: Playback', () => {
  const t = settingsHost();
  beforeEach(t.setup);
  afterEach(t.teardown);

  const open = async (over: Record<string, unknown> = {}) => {
    const m = await t.mount((s) => settingsScreen(s), {
      '/api/auth/status': { user: { role: 'admin' } },
      '/api/settings': settingsFixture(),
      '/api/system/folders': { moviesRoots: [], showsRoots: [], animeRoots: [] },
      'POST /api/settings/test/ffmpeg': { ok: true, message: 'FFmpeg 7.0 · converting with CPU (x264)' },
      ...over,
    });
    await t.press(t.byKey('sec:playback'));
    return m;
  };
  const row = (id: string) => t.byKey('f:' + id);
  const value = (id: string) => row(id).querySelector('.field-row-value')!.textContent;
  const writes = (net: { requests: { method: string; path: string }[] }) => t.writes(net).filter((w) => w.indexOf('/api/settings/test/') < 0);

  it('shows the groups and current values', async () => {
    await open();
    expect(t.texts('.playback .list-heading')).toEqual(['FFmpeg', 'Test graphics card', 'Streaming', 'Player extras']);
    expect(value('ffmpegPath')).toBe('Not set');
    expect(value('hwAccel')).toBe('Automatic (best available)');
    expect(value('remoteMaxBitrateMbps')).toBe('‹8›');
    expect(value('maxTranscodes')).toBe('‹2›');
    expect(row('introDetection').querySelector('.chip')!.textContent).toBe('On');
    expect(row('trickplay').querySelector('.chip')!.textContent).toBe('On');
  });

  it('the FFmpeg folder is typed, and has a Test button with its answer', async () => {
    const { net } = await open();
    await t.press(row('ffmpegPath'));
    await t.type('c:\\ffmpeg');
    await t.press((Array.prototype.slice.call(t.host.querySelectorAll('.key')) as HTMLElement[]).filter((b) => b.textContent === 'Save')[0]);
    expect(value('ffmpegPath')).toBe('c:\\ffmpeg');
    net.requests.length = 0;
    await t.press(t.byKey('test:ffmpeg'));
    expect(net.requests.map((r) => r.method + ' ' + r.path)).toEqual(['POST /api/settings/test/ffmpeg']);
    expect((net.requests[0].body as { ffmpegPath: string }).ffmpegPath).toBe('c:\\ffmpeg');
    expect(t.byKey('test:ffmpeg').parentElement!.querySelector('.test-result')!.textContent).toBe('✓ FFmpeg 7.0 · converting with CPU (x264)');
  });

  it('Convert with offers the website\'s options', async () => {
    await open();
    await t.press(row('hwAccel'));
    expect(t.texts('.choice-btn')).toEqual(['Automatic (best available)', 'AMD graphics (AMF)', 'NVIDIA graphics (NVENC)', 'Intel graphics (Quick Sync)', 'CPU only']);
    await t.press(t.host.querySelectorAll('.choice-btn')[2] as HTMLElement);
    expect(value('hwAccel')).toBe('NVIDIA graphics (NVENC)');
  });

  it('Test graphics card asks for the PIN, then shows the result lines', async () => {
    const { net } = await open({ 'POST /api/system/gpu-test': gpu });
    await t.press(t.byKey('gpu:test'));
    expect(t.host.textContent).toContain('PIN for ann');
    await t.digits('1234');
    expect(writes(net)).toEqual(['POST /api/system/gpu-test']);
    expect(t.host.querySelector('.gpu-verdict')!.textContent).toBe('✓ Graphics card works');
    expect(t.host.querySelector('.gpu-verdict')!.className).toContain('ok');
    expect(t.texts('.gpu-line')).toEqual(['All good.', 'Windows session: On the server’s own screen (console)', 'Videos convert with: AMD (AMF)', 'AMD (AMF): ✓ works', 'NVIDIA (NVENC): ✕ not available']);
  });

  it('a failing graphics card says so, with each encoder\'s reason', async () => {
    await open({ 'POST /api/system/gpu-test': { ...gpu, verdict: 'cpu-only', advice: 'Close Remote Desktop.', session: { name: 'rdp-tcp#1', id: 2, state: 'Disconnected' }, encoders: [{ encoder: 'h264_amf', label: 'AMD (AMF)', works: false, error: 'Device lost' }] } });
    await t.press(t.byKey('gpu:test'));
    await t.digits('1234');
    expect(t.host.querySelector('.gpu-verdict')!.textContent).toBe('✕ Graphics card isn’t usable');
    expect(t.host.querySelector('.gpu-verdict')!.className).toContain('bad');
    expect(t.texts('.gpu-line')).toContain('Windows session: Disconnected Remote Desktop session');
    expect(t.texts('.gpu-line')).toContain('AMD (AMF): ✕ Device lost');
  });

  it('a refused GPU test shows the server\'s message', async () => {
    await open({ 'POST /api/system/gpu-test': failWith(500, { error: 'FFmpeg not found' }) });
    await t.press(t.byKey('gpu:test'));
    await t.digits('1234');
    expect(t.host.querySelector('.playback .test-result.bad')!.textContent).toBe('FFmpeg not found');
  });

  it('the away-from-home limit and simultaneous conversions are numbers within the website\'s limits', async () => {
    await open();
    await t.press(row('maxTranscodes'));
    for (let i = 0; i < 12; i++) await t.pressKey(KEY.right);
    expect(value('maxTranscodes')).toBe('‹10›');
    await t.press(row('remoteMaxBitrateMbps'));
    for (let i = 0; i < 12; i++) await t.pressKey(KEY.left);
    expect(value('remoteMaxBitrateMbps')).toBe('‹1›');
  });

  it('intro detection and trickplay are toggles saved with the form', async () => {
    const { net } = await open({ 'PUT /api/settings': settingsFixture({ introDetection: false, trickplay: false }) });
    await t.press(row('introDetection'));
    await t.press(row('trickplay'));
    expect(row('introDetection').querySelector('.chip')!.textContent).toBe('Off');
    await t.press(t.byKey('savebar:save'));
    await t.digits('1234');
    const put = net.requests.filter((r) => r.method === 'PUT')[0];
    expect(put.body).toEqual(settingsFixture({ introDetection: false, trickplay: false }));
  });
});
