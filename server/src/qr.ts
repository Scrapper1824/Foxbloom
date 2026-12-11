import type { FastifyInstance } from 'fastify';
import QRCode from 'qrcode';

/** Longest text (in UTF-8 bytes) a code is made for; QR itself tops out near 2,900 bytes. */
export const MAX_QR_TEXT = 2000;

/** Turns the given text into a QR code image. It only encodes: nothing is fetched or opened. */
export async function qrRoutes(app: FastifyInstance) {
  app.post<{ Body: { text?: unknown } }>('/api/qr', async (req, reply) => {
    const text = req.body?.text;
    if (typeof text !== 'string' || !text || Buffer.byteLength(text, 'utf8') > MAX_QR_TEXT) return reply.code(400).send({ error: 'Bad request' });
    try {
      return { qr: await QRCode.toDataURL(text, { margin: 1, width: 360 }) };
    } catch {
      return reply.code(400).send({ error: 'That text is too long for a QR code.' }); // still over what a code holds
    }
  });
}
