import { Router } from 'express';
import swaggerUi from 'swagger-ui-express';
import { generateOpenApiDocument } from '@/openapi/document';

export const docsRouter = Router();

// Generated once at startup rather than per-request — the route
// registrations are static, so there's nothing to gain from regenerating
// the document on every hit to /docs or /openapi.json.
const document = generateOpenApiDocument();

docsRouter.get('/openapi.json', (_req, res) => {
  res.status(200).json(document);
});

docsRouter.use('/docs', swaggerUi.serve, swaggerUi.setup(document));
