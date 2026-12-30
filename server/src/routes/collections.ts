import type { FastifyInstance } from 'fastify';
import { createCollection, deleteCollection, getCollection, listCollections, updateCollection, type CollectionPatch } from '../core/collections.js';

/** The Library's Collections. Reading is for everyone; the rest is admin-only (not listed in security.ts). */
export async function collectionRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { hidden?: string } }>('/api/collections', async (req) => listCollections(req.user!, { hidden: req.query.hidden === 'true' }));

  app.get<{ Params: { id: string } }>('/api/collections/:id', async (req, reply) => getCollection(Number(req.params.id), req.user!) ?? reply.code(404).send({ error: 'Not found' }));

  app.post<{ Body: CollectionPatch | undefined }>('/api/collections', async (req) => ({ id: createCollection(req.body ?? {}, req.user!) }));

  app.patch<{ Params: { id: string }; Body: CollectionPatch | undefined }>('/api/collections/:id', async (req) => {
    updateCollection(Number(req.params.id), req.body ?? {}, req.user!);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>('/api/collections/:id', async (req) => {
    deleteCollection(Number(req.params.id), req.user!);
    return { ok: true };
  });
}
